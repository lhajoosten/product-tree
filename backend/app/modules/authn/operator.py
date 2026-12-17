"""Deployment-operator commands. Run from a trusted host with database access."""

import argparse
import asyncio
import sys
from datetime import timedelta
from email.message import EmailMessage
from subprocess import DEVNULL, CalledProcessError, TimeoutExpired, run
from uuid import UUID

from app.modules.authn.config import configured_browser_identity
from app.modules.authn.entities import (
    AttemptWindow,
    Ceremony,
    Grant,
    PasswordChallenge,
    PasswordReset,
    PendingAuthenticator,
    PendingEmail,
    RecoveryLink,
    RecoveryNotice,
    Session,
)
from app.modules.authn.mail import send_change_notice, send_password_notice
from app.modules.authn.proofs.grants import (
    bootstrap,
    deactivate,
    issue_recovery,
    mail_enabled,
    restore,
)
from app.modules.authn.secrets import IDLE_LIMIT, SESSION_LIMIT, now
from app.platform.config import settings
from app.platform.database import database_engine, session_factory, transaction
from app.platform.exceptions import AccessRejected
from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

_EMAIL = TypeAdapter(EmailStr)


def _mailbox(value: str) -> str:
    try:
        return _EMAIL.validate_python(value)
    except ValidationError:
        raise argparse.ArgumentTypeError("Enter a valid deliverable email address.") from None


def _parser(prog: str | None = None) -> argparse.ArgumentParser:
    """Create the command-line argument parser for the operator script.

    Returns:
        argparse.ArgumentParser: The configured argument parser.
    """
    parser = argparse.ArgumentParser(prog=prog, description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser(
        "bootstrap", help="Replace the first-owner link (or private code without mail)."
    )
    recovery = commands.add_parser("recover", help="Issue a token after out-of-band verification.")
    recovery.add_argument("account_id", type=UUID)
    recovery.add_argument("--verified-address", type=_mailbox, required=True)
    for action in ("deactivate", "restore"):
        command = commands.add_parser(action)
        command.add_argument("account_id", type=UUID)
    deliver = commands.add_parser("deliver-notices", help="Send queued recovery notifications.")
    deliver.add_argument("--from-address", type=_mailbox, required=True)
    deliver.add_argument("--sendmail", default="/usr/sbin/sendmail")
    commands.add_parser(
        "deliver-email-changes",
        help="Send queued address changes using the configured email backend.",
    )
    commands.add_parser("prune", help="Remove expired identity records.")
    return parser


def _send(executable: str, sender: str, recipient: str) -> None:
    """Send a recovery notification email via the specified MTA executable.

    Raises CalledProcessError if the sendmail command fails.
    Raises TimeoutExpired if the sendmail command times out.
    The `executable` parameter specifies the path to the sendmail binary.
    The `sender` parameter specifies the email sender address.
    The `recipient` parameter specifies the email recipient address.
    """
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = "Your Product Tree passkey was replaced"
    message.set_content(
        "A passkey replacement was completed for your Product Tree account. "
        "Previous sign-in methods, sessions and recovery codes were revoked. "
        "Contact your deployment operator "
        "immediately if you did not request this change."
    )
    run(
        [executable, "-t", "-oi"],
        input=message.as_bytes(),
        check=True,
        stdout=DEVNULL,
        stderr=DEVNULL,
        timeout=15,
    )


async def _deliver_notices(
    db: AsyncSession, executable: str | None = None, sender: str | None = None
) -> None:
    # Hold the notice lock until the transport accepts it. A failure remains retryable.
    for _ in range(100):
        async with transaction(db):
            notice = await db.scalar(
                select(RecoveryNotice)
                .where(
                    RecoveryNotice.delivered_at.is_(None),
                    or_(RecoveryNotice.email_changed, RecoveryNotice.password_changed).is_(
                        executable is None
                    ),
                )
                .order_by(RecoveryNotice.created_at, RecoveryNotice.id)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if notice is None:
                return
            if executable is not None and sender is not None:
                await asyncio.to_thread(_send, executable, sender, notice.recipient)
            elif notice.password_changed:
                await send_password_notice(notice.recipient)
            else:
                await send_change_notice(notice.recipient)
            notice.delivered_at = now()


async def _prune(db: AsyncSession) -> None:
    timestamp = now()
    for statement in (
        delete(Ceremony).where(Ceremony.expires_at <= timestamp),
        delete(PasswordReset).where(PasswordReset.expires_at <= timestamp),
        delete(RecoveryLink).where(RecoveryLink.expires_at <= timestamp),
        delete(PasswordChallenge).where(PasswordChallenge.expires_at <= timestamp),
        delete(PendingAuthenticator).where(PendingAuthenticator.expires_at <= timestamp),
        delete(PendingEmail).where(PendingEmail.expires_at <= timestamp),
        delete(Grant).where(Grant.expires_at <= timestamp),
        delete(AttemptWindow).where(AttemptWindow.window_start < timestamp - timedelta(days=1)),
        delete(Session).where(
            or_(
                Session.created_at <= timestamp - SESSION_LIMIT,
                Session.last_seen_at <= timestamp - IDLE_LIMIT,
            )
        ),
    ):
        async with transaction(db):
            await db.execute(statement)


async def _apply(db: AsyncSession, args: argparse.Namespace) -> str | None:
    """Apply the specified operator action using the provided database session.

    Raises AccessRejected if the action is not permitted.
    The `db` parameter is the database session.
    The `args` parameter contains the parsed command-line arguments.
    """
    if args.action == "deliver-notices":
        await _deliver_notices(db, args.sendmail, args.from_address)
        return None
    if args.action == "deliver-email-changes":
        await _deliver_notices(db)
        return None
    if args.action == "prune":
        await _prune(db)
        return None
    async with transaction(db):
        match args.action:
            case "bootstrap":
                browser = configured_browser_identity(settings)
                if browser and mail_enabled():
                    token = await bootstrap(db, link=True)
                    return f"{browser.origin}/enroll#setup={token}"
                return await bootstrap(db)
            case "recover":
                return await issue_recovery(db, args.account_id, args.verified_address)
            case "deactivate":
                await deactivate(db, args.account_id)
            case "restore":
                await restore(db, args.account_id)
    return None


async def _execute(args: argparse.Namespace) -> None:
    async with database_engine(settings) as engine, session_factory(engine)() as db:
        token = await _apply(db, args)
        if args.action in {"bootstrap", "recover"}:
            summary = (
                "First-account enrollment"
                if args.action == "bootstrap"
                else (f"Recovery for account {args.account_id}")
            )
            print(f"{summary} authorized by the deployment operator.", file=sys.stderr)
        if token is not None:
            print(token)


def main(argv: list[str] | None = None) -> None:
    """Run an operator command without logging bearer tokens to the server."""
    parser = _parser("python -m app identity" if argv is not None else None)
    args = parser.parse_args(argv)
    browser = configured_browser_identity(settings)
    if args.action in {"bootstrap", "recover"} and browser is None:
        parser.error("Configure AUTH_ORIGIN before issuing enrollment or recovery tokens.")
    try:
        asyncio.run(_execute(args))
    except AccessRejected as exc:
        parser.exit(1, f"Operator command rejected ({exc.definition.code}).\n")
    except OSError, CalledProcessError, TimeoutExpired:
        parser.exit(
            1, "The local mail transport rejected a notice. Check the transport and retry.\n"
        )


if __name__ == "__main__":
    main()

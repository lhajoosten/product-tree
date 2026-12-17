"""Profile emails generated from frontend/emails and shipped in the Python package."""

from html import escape
from pathlib import Path

from app.modules.authn.exceptions import EmailDeliveryFailed
from app.platform.mail import DeliveryError, send_email

_TEMPLATES = Path(__file__).with_name("templates")
_RECOVERY_TEXT = (_TEMPLATES / "recovery.txt").read_text(encoding="utf-8")
_RECOVERY_HTML = (_TEMPLATES / "recovery.html").read_text(encoding="utf-8")
_RESET_TEXT = (_TEMPLATES / "reset.txt").read_text(encoding="utf-8")
_RESET_HTML = (_TEMPLATES / "reset.html").read_text(encoding="utf-8")
_PASSWORD_TEXT = (_TEMPLATES / "password.txt").read_text(encoding="utf-8")
_PASSWORD_HTML = (_TEMPLATES / "password.html").read_text(encoding="utf-8")
_CODE = "{{verification_code}}"
_VERIFY_TEXT = (_TEMPLATES / "verify.txt").read_text(encoding="utf-8")
_VERIFY_HTML = (_TEMPLATES / "verify.html").read_text(encoding="utf-8")
_CHANGED_TEXT = (_TEMPLATES / "changed.txt").read_text(encoding="utf-8")
_CHANGED_HTML = (_TEMPLATES / "changed.html").read_text(encoding="utf-8")


async def _send(recipient: str, subject: str, body: str, html: str) -> None:
    try:
        await send_email(recipient, subject, body, html=html)
    except DeliveryError:
        raise EmailDeliveryFailed() from None


async def send_verification(recipient: str, code: str) -> None:
    """Insert the single-use proof only at delivery time."""
    displayed = f"{code[:4]} {code[4:]}"
    await _send(
        recipient,
        "Verify your Product Tree email",
        _VERIFY_TEXT.replace(_CODE, displayed),
        _VERIFY_HTML.replace(_CODE, escape(displayed)),
    )


async def send_change_notice(recipient: str) -> None:
    """Notify the old mailbox without disclosing the new one."""
    await _send(recipient, "Your Product Tree email changed", _CHANGED_TEXT, _CHANGED_HTML)


async def send_reset_link(recipient: str, link: str) -> None:
    """Insert only a server-generated URL based on the configured origin."""
    await _send(
        recipient,
        "Reset your Product Tree password",
        _RESET_TEXT.replace("{{reset_link}}", link),
        _RESET_HTML.replace("{{reset_link}}", escape(link)),
    )


async def send_password_notice(recipient: str) -> None:
    """Confirm a completed password reset without including credentials."""
    await _send(recipient, "Your Product Tree password changed", _PASSWORD_TEXT, _PASSWORD_HTML)


async def send_recovery_link(recipient: str, link: str) -> None:
    """Send only to the verified address on record."""
    await _send(
        recipient,
        "Recover your Product Tree account",
        _RECOVERY_TEXT.replace("{{recovery_link}}", link),
        _RECOVERY_HTML.replace("{{recovery_link}}", escape(link)),
    )


_INVITE_TEXT = (_TEMPLATES / "invite.txt").read_text(encoding="utf-8")
_INVITE_HTML = (_TEMPLATES / "invite.html").read_text(encoding="utf-8")


async def send_invitation(recipient: str, link: str) -> None:
    """Send the same private link template regardless of account existence."""
    await _send(
        recipient,
        "Your Product Tree workspace invitation",
        _INVITE_TEXT.replace("{{invitation_link}}", link),
        _INVITE_HTML.replace("{{invitation_link}}", escape(link)),
    )

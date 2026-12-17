"""Transactional email via authenticated SMTP with mandatory STARTTLS."""

import asyncio
import ssl
from email.message import EmailMessage
from smtplib import SMTP

from app.modules.identity.exceptions import EmailDeliveryFailed
from app.platform.config import settings


def _send(recipient: str, subject: str, body: str) -> None:
    host, sender = settings.smtp_host, settings.smtp_sender
    username, password = settings.smtp_username, settings.smtp_password
    if not host or not sender or not username or not password:
        raise EmailDeliveryFailed()
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)
    try:
        with SMTP(host, settings.smtp_port, timeout=5) as client:
            client.starttls(context=ssl.create_default_context())
            client.login(username, password.get_secret_value())
            client.send_message(message)
    except OSError, UnicodeError, ValueError:
        # SMTP errors may echo addresses or credentials. Never forward provider text.
        raise EmailDeliveryFailed() from None


async def send_verification(recipient: str, code: str) -> None:
    """Only the recipient sees the proof."""
    await asyncio.to_thread(
        _send,
        recipient,
        "Verify your Product Tree email",
        f"Paste this code in My profile within 15 minutes:\n\n{code}\n\n"
        "If you did not request this, ignore this message. Do not share the code.",
    )


async def send_change_notice(recipient: str) -> None:
    """Notify the old mailbox without disclosing the new one."""
    await asyncio.to_thread(
        _send,
        recipient,
        "Your Product Tree email changed",
        "Your Product Tree account has a new verified email address. "
        "Contact your deployment operator immediately if you did not make this change.",
    )

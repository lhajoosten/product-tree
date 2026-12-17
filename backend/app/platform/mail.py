"""Shared transactional email delivery. Callers own the message content."""

import asyncio
import ssl
from email.message import EmailMessage
from smtplib import SMTP

from app.platform.config import settings


class DeliveryError(Exception):
    """The selected transport could not accept the message."""


async def send_email(recipient: str, subject: str, body: str, *, html: str | None = None) -> None:
    """Deliver off the event loop without falling back to another transport."""
    if settings.email_backend == "console":
        await asyncio.to_thread(_console, recipient, subject, body)
    else:
        await asyncio.to_thread(_smtp, recipient, subject, body, html)


def _console(recipient: str, subject: str, body: str) -> None:
    # Bypass redirected stdout/stderr and the application's logging pipeline.
    try:
        with open("/dev/tty", "w", encoding="utf-8") as terminal:
            if not terminal.isatty():
                raise DeliveryError()
            terminal.write(
                f"\n--- Development email ---\nTo: {recipient}\nSubject: {subject}\n\n{body}\n-------------------------\n"
            )
    except OSError:
        raise DeliveryError() from None


def _smtp(recipient: str, subject: str, body: str, html: str | None) -> None:
    host, sender = settings.smtp_host, settings.smtp_sender
    username, password = settings.smtp_username, settings.smtp_password
    if not host or not sender or not username or not password:
        raise DeliveryError()
    message = EmailMessage()
    message["From"] = sender
    message["To"] = recipient
    message["Subject"] = subject
    message.set_content(body)
    if html is not None:
        message.add_alternative(html, subtype="html")
    try:
        with SMTP(host, settings.smtp_port, timeout=5) as client:
            client.starttls(context=ssl.create_default_context())
            client.login(username, password.get_secret_value())
            client.send_message(message)
    except OSError, UnicodeError, ValueError:
        # SMTP errors may echo addresses or credentials. Never forward provider text.
        raise DeliveryError() from None

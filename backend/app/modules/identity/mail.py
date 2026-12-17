"""Profile emails generated from frontend/emails and shipped in the Python package."""

from html import escape
from pathlib import Path

from app.modules.identity.exceptions import EmailDeliveryFailed
from app.platform.mail import DeliveryError, send_email

_TEMPLATES = Path(__file__).with_name("templates")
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

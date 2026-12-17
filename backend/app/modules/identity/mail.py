"""Account email content and identity-specific failure handling."""

from app.modules.identity.exceptions import EmailDeliveryFailed
from app.platform.mail import DeliveryError, send_email


async def _send(recipient: str, subject: str, body: str) -> None:
    try:
        await send_email(recipient, subject, body)
    except DeliveryError:
        raise EmailDeliveryFailed() from None


async def send_verification(recipient: str, code: str) -> None:
    """Send the proof using the configured transactional email backend."""
    await _send(
        recipient,
        "Verify your Product Tree email",
        f"Paste this code in My profile within 15 minutes:\n\n{code}\n\n"
        "If you did not request this, ignore this message. Do not share the code.",
    )


async def send_change_notice(recipient: str) -> None:
    """Notify the old mailbox without disclosing the new one."""
    await _send(
        recipient,
        "Your Product Tree email changed",
        "Your Product Tree account has a new verified email address. "
        "Contact your deployment operator immediately if you did not make this change.",
    )

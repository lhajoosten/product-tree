"""Invitation links belong only in the recipient's message."""

import asyncio
from unittest.mock import AsyncMock, patch

from app.modules.authn.mail import send_invitation


def test_private_invitation_link() -> None:
    """The HTML and text parts carry the same fragment and maximum lifetime."""
    link = "https://product.example.org/enroll#" + "x" * 43
    with patch("app.modules.authn.mail.send_email", new_callable=AsyncMock) as send:
        asyncio.run(send_invitation("member@example.org", link))
        assert send.await_args
        recipient, subject, body = send.await_args.args
        assert recipient == "member@example.org"
        assert link not in subject
        assert link in body
        assert "one hour" in body
        assert f'href="{link}"' in send.await_args.kwargs["html"]

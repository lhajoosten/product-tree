"""Private email changes must respect the browser session boundary."""

import asyncio
from smtplib import SMTPNotSupportedError
from unittest.mock import patch
from uuid import uuid4

import pytest
from app.main import app
from app.modules.identity.exceptions import EmailDeliveryFailed
from app.modules.identity.mail import send_verification
from app.platform.config import settings
from fastapi.testclient import TestClient
from pydantic import SecretStr

ORIGIN = "https://product.example.test"
PATH = "/api/accounts/me/email"


@pytest.mark.parametrize(
    ("suffix", "field", "value"),
    [("/request", "email", "private@example.org"), ("/confirm", "code", "a" * 43)],
)
def test_email_requires_trusted_origin(
    suffix: str, field: str, value: str, capsys: pytest.CaptureFixture[str]
) -> None:
    """Reject cross-origin requests without reflecting or logging private inputs."""
    with (
        patch.object(settings, "auth_origin", ORIGIN),
        patch("app.hooks.upgrade_database"),
        TestClient(app) as client,
    ):
        response = client.post(
            PATH + suffix,
            json={"expected_account_id": str(uuid4()), field: value},
            headers={"Origin": "https://other.example.test"},
        )
    assert response.status_code == 403
    assert response.json()["code"] == "request_origin_rejected"
    assert response.headers["Cache-Control"] == "no-store"
    assert value not in response.text + capsys.readouterr().out


def test_private_email_requires_session() -> None:
    """A signed-out browser cannot retrieve profile addresses."""
    with (
        patch.object(settings, "auth_origin", ORIGIN),
        patch("app.hooks.upgrade_database"),
        TestClient(app) as client,
    ):
        response = client.get(PATH)
    assert response.status_code == 401
    assert response.headers["Cache-Control"] == "no-store"


def test_smtp_requires_tls_and_redacts_provider_errors() -> None:
    """Never authenticate on plaintext connections or return a raw relay response."""
    with (
        patch.object(settings, "smtp_host", "mail.example.org"),
        patch.object(settings, "smtp_username", "user"),
        patch.object(settings, "smtp_password", SecretStr("private")),
        patch.object(settings, "smtp_sender", "from@example.org"),
        patch("app.modules.identity.mail.SMTP") as smtp,
    ):
        client = smtp.return_value.__enter__.return_value
        client.starttls.side_effect = SMTPNotSupportedError("private")
        with pytest.raises(EmailDeliveryFailed) as exc:
            asyncio.run(send_verification("me@example.org", "code"))
        client.login.assert_not_called()
        assert "private" not in str(exc.value)
        client.starttls.side_effect = None
        asyncio.run(send_verification("me@example.org", "code"))
        client.login.assert_called_once_with("user", "private")
        message = client.send_message.call_args.args[0]
        assert message["To"] == "me@example.org"
        assert "\ncode\n" in message.get_content()

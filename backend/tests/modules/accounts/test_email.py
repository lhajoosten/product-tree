"""Private email changes must respect the browser session boundary."""

import asyncio
from smtplib import SMTPNotSupportedError
from unittest.mock import patch
from uuid import uuid4

import pytest
from app.main import app
from app.modules.identity.exceptions import EmailDeliveryFailed
from app.modules.identity.mail import send_change_notice, send_verification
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
        patch.object(settings, "email_backend", "smtp"),
        patch.object(settings, "smtp_host", "mail.example.org"),
        patch.object(settings, "smtp_username", "user"),
        patch.object(settings, "smtp_password", SecretStr("private")),
        patch.object(settings, "smtp_sender", "from@example.org"),
        patch("app.platform.mail.SMTP") as smtp,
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
        assert message.get_content_type() == "multipart/alternative"
        plain, html = message.iter_parts()
        assert plain.get_content_type() == "text/plain"
        assert html.get_content_type() == "text/html"
        assert "\ncode\n" in plain.get_content()
        assert "code" in html.get_content()
        assert "{{verification_code}}" not in message.as_string()

        proof = "x<&" + "0" * 40
        asyncio.run(send_verification("me@example.org", proof))
        plain, html = client.send_message.call_args.args[0].iter_parts()
        assert plain.get_content().splitlines().count(proof) == 1
        assert html.get_content().count("x&lt;&amp;" + "0" * 40) == 1
        assert proof not in html.get_content()

        asyncio.run(send_change_notice("old@example.org"))
        notice = client.send_message.call_args.args[0]
        assert notice["To"] == "old@example.org"
        plain, html = notice.iter_parts()
        for part in (plain, html):
            content = part.get_content()
            assert "deployment operator" in content
            assert "me@example.org" not in content
            assert "{{verification_code}}" not in content


def test_console_mail_is_private(
    capsys: pytest.CaptureFixture[str], caplog: pytest.LogCaptureFixture
) -> None:
    """Both messages go only to the controlling terminal, without SMTP settings."""
    with (
        patch.object(settings, "email_backend", "console"),
        patch("app.platform.mail.SMTP") as smtp,
        patch("app.platform.mail.open") as opener,
    ):
        terminal = opener.return_value.__enter__.return_value
        terminal.isatty.return_value = True
        asyncio.run(send_verification("new@example.org", "secret-marker"))
        asyncio.run(send_change_notice("old@example.org"))
        smtp.assert_not_called()
        opener.assert_called_with("/dev/tty", "w", encoding="utf-8")
        verification, notice = terminal.write.call_args_list
        assert "new@example.org" in verification.args[0]
        assert "secret-marker" in verification.args[0]
        assert "15 minutes" in verification.args[0]
        assert "<html" not in verification.args[0]
        assert "{{verification_code}}" not in verification.args[0]
        assert "old@example.org" in notice.args[0]
        assert "new@example.org" not in notice.args[0]
        assert "secret-marker" not in notice.args[0]
    output = "".join(capsys.readouterr()) + caplog.text
    assert "secret-marker" not in output
    assert "@example.org" not in output


def test_console_requires_terminal(capsys: pytest.CaptureFixture[str]) -> None:
    """A detached worker must leave a notice retryable and never fall back to SMTP."""
    with (
        patch.object(settings, "email_backend", "console"),
        patch("app.platform.mail.SMTP") as smtp,
        patch("app.platform.mail.open", side_effect=OSError("no controlling terminal")),
        pytest.raises(EmailDeliveryFailed),
    ):
        asyncio.run(send_verification("new@example.org", "secret-marker"))
    smtp.assert_not_called()
    assert "secret-marker" not in "".join(capsys.readouterr())

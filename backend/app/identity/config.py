"""Validate the public origin used for WebAuthn and browser request checks."""

from dataclasses import dataclass
from urllib.parse import urlsplit

from app.platform.config import Settings


@dataclass(frozen=True)
class BrowserIdentity:
    """The exact browser origin and the matching relying party ID."""

    origin: str
    rp_id: str
    secure: bool


def _parse_origin(origin: str) -> tuple[str, str]:
    """Return the scheme and host of an exact origin without disclosing invalid input."""
    try:
        parsed = urlsplit(origin)
        host = parsed.hostname
        port = parsed.port
    except ValueError:
        # urllib can include the rejected origin or port in its exception text.
        raise ValueError("AUTH_ORIGIN must be a valid browser origin") from None
    if not host or origin != f"{parsed.scheme}://{parsed.netloc}" or parsed.username is not None:
        raise ValueError("AUTH_ORIGIN must be an exact browser origin")
    if port is not None and not 1 <= port <= 65535:
        raise ValueError("AUTH_ORIGIN has an invalid port")
    return parsed.scheme, host


def browser_identity(origin: str, rp_id: str | None, *, deployed: bool) -> BrowserIdentity:
    """Accept an exact HTTPS origin, with localhost HTTP for local development.

    Raises ValueError if the origin is not valid or does not meet the security requirements.
    The `origin` parameter specifies the full browser origin.
    The `rp_id` parameter specifies the relying party ID, which must match the host of the origin.
    The `deployed` parameter indicates whether the application is running in a deployed environment.
    """
    scheme, host = _parse_origin(origin)
    secure = scheme == "https"
    if not secure and (deployed or scheme != "http" or host != "localhost"):
        raise ValueError("AUTH_ORIGIN requires HTTPS outside localhost development")
    if rp_id is not None and rp_id != host:
        raise ValueError("AUTH_RP_ID must match the browser origin host")
    return BrowserIdentity(origin, host, secure)


def configured_browser_identity(config: Settings) -> BrowserIdentity | None:
    """Validate configured origins while allowing deployments to stage migrations before enrollment."""
    deployed = config.environment in ("staging", "production")
    if deployed and config.auth_origin is None:
        if config.auth_rp_id is not None:
            raise ValueError("AUTH_ORIGIN is required with AUTH_RP_ID")
        return None
    return browser_identity(
        config.auth_origin or "http://localhost:5173", config.auth_rp_id, deployed=deployed
    )

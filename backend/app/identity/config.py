"""Validate the public origin used for WebAuthn and browser request checks."""

from dataclasses import dataclass
from urllib.parse import urlsplit


@dataclass(frozen=True)
class BrowserIdentity:
    """The exact browser origin and the matching relying party ID."""

    origin: str
    rp_id: str
    secure: bool


def browser_identity(origin: str, rp_id: str | None, *, deployed: bool) -> BrowserIdentity:
    """Accept an exact HTTPS origin, with localhost HTTP for local development.

    Raises ValueError if the origin is not valid or does not meet the security requirements.
    The `origin` parameter specifies the full browser origin.
    The `rp_id` parameter specifies the relying party ID, which must match the host of the origin.
    The `deployed` parameter indicates whether the application is running in a deployed environment.
    """
    parsed = urlsplit(origin)
    host = parsed.hostname
    if not host or origin != f"{parsed.scheme}://{parsed.netloc}" or parsed.username is not None:
        raise ValueError("AUTH_ORIGIN must be an exact browser origin")
    if parsed.port is not None and not 1 <= parsed.port <= 65535:
        raise ValueError("AUTH_ORIGIN has an invalid port")
    secure = parsed.scheme == "https"
    if not secure and (deployed or parsed.scheme != "http" or host != "localhost"):
        raise ValueError("AUTH_ORIGIN requires HTTPS outside localhost development")
    if rp_id is not None and rp_id != host:
        raise ValueError("AUTH_RP_ID must match the browser origin host")
    return BrowserIdentity(origin, host, secure)

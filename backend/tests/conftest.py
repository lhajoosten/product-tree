"""Shared receiver for wire-level telemetry verification."""

from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest
from app.platform.config import settings
from pydantic import HttpUrl


@pytest.fixture
def collector(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, list[bytes]]]:
    """Accept protobuf batches on an ephemeral loopback port."""
    batches: dict[str, list[bytes]] = {}

    class Receiver(BaseHTTPRequestHandler):
        """Collect requests without decoding on the worker thread."""

        def do_POST(self) -> None:
            """Acknowledge every batch with an empty protobuf response."""
            body = self.rfile.read(int(self.headers["Content-Length"]))
            batches.setdefault(self.path, []).append(body)
            self.send_response(200)
            self.end_headers()

    with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            monkeypatch.setattr(
                settings, "telemetry_endpoint", HttpUrl(f"http://127.0.0.1:{server.server_port}")
            )
            yield batches
        finally:
            server.shutdown()
            thread.join()

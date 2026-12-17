"""Compare the local Grafana Tempo and OpenLIT stores after export."""

import base64
import subprocess
import time
from pathlib import Path

import httpx

_COMPOSE = Path(__file__).resolve().parents[2] / "compose.openlit.yaml"


def _openlit(trace_id: str) -> list[tuple[str, str]]:
    rows = subprocess.check_output(
        [
            "docker",
            "compose",
            "-f",
            str(_COMPOSE),
            "exec",
            "-T",
            "clickhouse",
            "sh",
            "-c",
            'exec clickhouse-client --password="$CLICKHOUSE_PASSWORD" "$@"',
            "clickhouse-client",
            f"--param_trace={trace_id}",
            "--query",
            "SELECT SpanId, SpanName FROM openlit.otel_traces WHERE TraceId={trace:String} FORMAT TSV",
        ],
        text=True,
        timeout=5,
    )
    return [(span_id, name) for span_id, name in (line.split("\t") for line in rows.splitlines())]


def verify_trace(trace_id: str, root: str = "agents-smoke") -> None:
    """Wait for ingestion, then require matching agent spans and a Grafana-only root."""
    url = f"http://127.0.0.1:3000/api/datasources/proxy/uid/tempo/api/traces/{trace_id}"
    with httpx.Client(trust_env=False, headers={"Accept": "application/json"}) as client:
        for _ in range(15):
            time.sleep(1)
            response = client.get(url)
            if response.status_code == 404:
                continue
            spans = [
                (base64.b64decode(span["spanId"]).hex(), span["name"], scope["scope"]["name"])
                for batch in response.raise_for_status().json()["batches"]
                for scope in batch["scopeSpans"]
                for span in scope["spans"]
            ]
            agents = sorted(
                (key, name) for key, name, scope in spans if scope == "product_tree.agents"
            )
            if (
                _complete(agents)
                and sum(name == root for _, name, _ in spans) == 1
                and agents == sorted(_openlit(trace_id))
            ):
                return
    raise RuntimeError(f"Missing or mismatched agent spans in Tempo and OpenLIT for {trace_id}")


def _complete(agents: list[tuple[str, str]]) -> bool:
    names = [name for _, name in agents]
    return names.count("chat") >= 2 and "execute_tool" in names

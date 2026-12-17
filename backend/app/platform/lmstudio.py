"""Loopback-only LM Studio chat configuration for local agents."""

import httpx
from langchain_openai import ChatOpenAI
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

RELAY_SOCKET = "/run/lmstudio/chat.sock"


class LMStudio(BaseSettings):
    """Read settings only when a local model is requested."""

    model_config = SettingsConfigDict(
        env_prefix="LMSTUDIO_", env_file=".env", extra="ignore", hide_input_in_errors=True
    )
    relay: bool = False
    port: int = Field(default=1234, ge=1, le=65535)
    model: str = Field(default="google/gemma-4-12b-qat", pattern=r"^[a-zA-Z0-9._/@:-]{1,128}$")
    token: SecretStr = Field(default=SecretStr("lm-studio"), repr=False)
    timeout_seconds: int = Field(default=120, ge=1, le=600)

    def client(self) -> httpx.AsyncClient:
        """Use only the private Compose socket when the relay is enabled."""
        transport = httpx.AsyncHTTPTransport(uds=RELAY_SOCKET) if self.relay else None
        return httpx.AsyncClient(transport=transport, trust_env=False)

    def chat(self, client: httpx.AsyncClient) -> ChatOpenAI:
        """Use an explicit local credential and endpoint even with cloud defaults present."""
        return ChatOpenAI(
            base_url=f"http://127.0.0.1:{self.port}/v1",
            api_key=self.token,
            model=self.model,
            http_async_client=client,
            timeout=self.timeout_seconds,
            max_retries=0,
            max_tokens=256,
            temperature=0,
            use_responses_api=False,
        )

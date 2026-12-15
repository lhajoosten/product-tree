"""Public and operational contracts at the HTTP boundary."""

import json
from typing import Literal

import pytest
from app.platform.database import DatabaseContext, DatabaseError, DataIntegrityError
from app.platform.exceptions import ApplicationException, Definition, FailureContext, raises
from app.platform.http.application import Application
from app.platform.http.errors import (
    ApplicationRoute,
    Binding,
    ExceptionRegistry,
    Problem,
    database_bindings,
    declare_responses,
    route_responses,
)
from app.platform.observability.schema import EventContext
from fastapi import APIRouter, Depends, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel


class Revision(FailureContext):
    """Only part of this occurrence may cross either boundary."""

    current: int
    expected: int
    private: str


class StaleRevision(ApplicationException[Revision]):
    """Feature-owned exception."""

    definition = Definition(code="stale_revision", category="conflict", retryable=False)


class PublicRevision(BaseModel):
    """Client can reload this revision."""

    current: int


class RevisionProblem(Problem):
    """Feature response."""

    code: Literal["stale_revision"]
    context: PublicRevision


class Diagnostics(EventContext):
    """Operational fields."""

    expected: int


binding = Binding(StaleRevision, RevisionProblem, "Reload the record.", Diagnostics)


@pytest.fixture
def api() -> Application:
    """Exercise all translations without adding artificial production routes."""
    registry = ExceptionRegistry(*database_bindings, binding)
    api = Application(failures=registry)

    @api.get(
        "/record",
        responses=route_responses(
            StaleRevision,
            DataIntegrityError,
            DatabaseError,
            bindings=(*database_bindings, binding),
            validation=True,
        ),
    )
    async def record(version: int) -> None:
        if version == 1:
            raise StaleRevision(Revision(current=3, expected=1, private="secret"))
        if version == 2:
            raise DataIntegrityError(DatabaseContext(connection_invalidated=False))
        if version == 3:
            raise DatabaseError(DatabaseContext(connection_invalidated=True)) from ValueError(
                "secret"
            )
        if version == 4:
            raise HTTPException(401, "secret", headers={"WWW-Authenticate": "Bearer"})
        raise RuntimeError("secret")

    return api


@pytest.mark.parametrize(
    ("version", "status", "code"),
    [
        (1, 409, "stale_revision"),
        (2, 409, "data_integrity"),
        (3, 500, "database_error"),
        (4, 401, "http_error"),
        (5, 500, "unexpected"),
        ("secret", 422, "validation_error"),
    ],
)
def test_failure(
    api: Application, capsys: pytest.CaptureFixture[str], version: int | str, status: int, code: str
) -> None:
    """Correlate one filtered event with one safe response."""
    response = TestClient(api, raise_server_exceptions=False).get(
        "/record", params={"version": version}
    )
    output = capsys.readouterr().out
    assert "secret" not in output + response.text
    event = json.loads(output)
    body = response.json()
    assert response.status_code == status
    assert (
        body["request_id"] == response.headers["X-Request-ID"] == event["correlation"]["request_id"]
    )
    assert body["code"] == code == event["error"]["code"]
    assert event["error"]["handled"] is (version != 5)
    if version == 1:
        assert body["context"] == {"current": 3}
        assert event["error"]["context"] == {"expected": 1}
    if version == 2:
        assert body["detail"] == "The operation conflicts with a data constraint."
    if version == 3:
        assert body["detail"] == "The database operation failed."
        assert "context" not in body
        assert event["error"]["context"] == {"connection_invalidated": True}
    if version == 4:
        assert response.headers["WWW-Authenticate"] == "Bearer"
    if version == "secret":
        assert body["detail"][0]["loc"] == ["query", "version"]
        assert body["detail"][0]["type"] == "int_parsing"


def test_unexpected_propagates(api: Application) -> None:
    """Preserve server reporting after rendering."""
    with pytest.raises(RuntimeError, match="secret"):
        TestClient(api).get("/record?version=5")


def test_registry() -> None:
    """Fail during composition on duplicate codes."""
    with pytest.raises(ValueError, match=r"Duplicate.*stale_revision"):
        ExceptionRegistry(binding, binding)
    with pytest.raises(ValueError, match="Duplicate explicit exception binding"):
        declare_responses((), binding, binding)


def test_openapi(api: Application) -> None:
    """Only declared failures appear in the operation."""
    responses = api.openapi()["paths"]["/record"]["get"]["responses"]
    for status, codes in [
        ("409", {"stale_revision", "data_integrity"}),
        ("500", {"unexpected", "database_error"}),
    ]:
        schema = responses[status]["content"]["application/json"]["schema"]
        variant = api.openapi()["components"]["schemas"][schema["$ref"].split("/")[-1]]
        assert set(variant["discriminator"]["mapping"]) == codes


def test_dynamic_keys_stay_private(api: Application) -> None:
    """Only trusted field names belong in validation feedback."""

    @api.post("/mapping", responses=route_responses(validation=True))
    async def mapping(values: dict[str, int]) -> None:
        pass

    response = TestClient(api).post("/mapping", json={"secret-key": "secret-value"})
    assert response.status_code == 422
    assert "secret" not in response.text
    assert response.json()["detail"][0]["loc"] == ["body"]


def test_mismatched_response() -> None:
    """Catch definition drift before serving requests."""
    with pytest.raises(ValueError, match="literal code"):
        ExceptionRegistry(Binding(DatabaseError, RevisionProblem, "Invalid"))


def test_reject_private_projection() -> None:
    """A response cannot opt the entire private model into serialization."""

    class LeakyProblem(Problem):
        """Incorrect feature registration."""

        code: Literal["stale_revision"]
        context: Revision

    with pytest.raises(ValueError, match="separate public"):
        ExceptionRegistry(Binding(StaleRevision, LeakyProblem, "Invalid"))


def test_bad_diagnostics_preserve_response(capsys: pytest.CaptureFixture[str]) -> None:
    """Telemetry validation is best effort even for application rejections."""
    api = Application(
        failures=ExceptionRegistry(
            Binding(DataIntegrityError, database_bindings[0].response, "Conflict", Diagnostics)
        )
    )

    @api.get("/")
    async def conflict() -> None:
        raise DataIntegrityError(DatabaseContext(connection_invalidated=False))

    assert TestClient(api).get("/").status_code == 409
    error = json.loads(capsys.readouterr().out)["error"]
    assert error == {
        "code": "data_integrity",
        "category": "conflict",
        "retryable": False,
        "handled": True,
    }


def test_body_feedback(api: Application) -> None:
    """Retain the declared field while dropping dynamic nested keys and rejected values."""

    @api.post("/revision")
    async def revision(value: Revision) -> None:
        pass

    response = TestClient(api).post(
        "/revision", json={"current": "secret", "expected": 1, "private": "secret", "secret-key": 1}
    )
    assert response.status_code == 422
    assert "secret" not in response.text
    assert [issue["loc"] for issue in response.json()["detail"]] == [["body", "current"], ["body"]]


def test_missing_projection() -> None:
    """A private failure requires an explicit HTTP projection at assembly."""
    router = APIRouter(route_class=ApplicationRoute)

    @raises(StaleRevision)
    async def verify() -> None:
        pass

    @router.get("/check", dependencies=[Depends(verify)])
    async def check() -> None:
        pass

    with pytest.raises(ValueError, match="Missing HTTP binding for StaleRevision on /check"):
        declare_responses((router,))


def test_dependency_declarations() -> None:
    """Collect nested declarations without running providers or inventing validation."""
    router = APIRouter(route_class=ApplicationRoute)

    @raises(StaleRevision)
    async def verify() -> None:
        raise AssertionError("documentation must not execute providers")

    @router.get("/check", dependencies=[Depends(verify)])
    @raises(StaleRevision)
    @raises(DatabaseError)
    async def check() -> None:
        pass

    declare_responses((router,), binding, *database_bindings)
    api = Application(failures=ExceptionRegistry())
    api.include_router(router)
    responses = api.openapi()["paths"]["/check"]["get"]["responses"]
    assert responses.keys() == {"200", "409", "500"}
    assert responses["409"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "/RevisionProblem"
    )
    assert responses["500"]["content"]["application/json"]["schema"]["$ref"].endswith(
        "/UnexpectedProblemOrDatabaseProblem"
    )

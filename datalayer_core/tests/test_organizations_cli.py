# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""`datalayer organizations members grant|revoke`: an owner gives and takes a member's role."""

from typing import Any

import pytest
from typer.testing import CliRunner

from datalayer_core.cli.commands import organizations

ORG = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
ADA = "01BX5ZZKBKACTAV9WEVGEMMVRA"


class _Client:
    def __init__(self, api_key: Any = None) -> None:
        self.api_key = api_key
        self.urls = type("Urls", (), {"iam_url": "https://iam.test"})()

    def _get_api_key(self) -> str:
        return "token-never-printed"


class _Response:
    def __init__(self, status: int, body: dict[str, Any]) -> None:
        self.status_code = status
        self.ok = status < 400
        self._body = body
        self.text = str(body)

    def json(self) -> dict[str, Any]:
        return self._body


@pytest.fixture
def iam(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """IAM as the command line calls it: what was sent, and what it answers."""
    said: dict[str, Any] = {"sent": [], "answer": _Response(200, {"success": True})}

    def get(url: str, headers: dict[str, str], timeout: int) -> _Response:
        said["sent"].append(("GET", url))
        return _Response(200, {"profile": {"uid": ADA}})

    def request(
        method: str, url: str, headers: dict[str, str], timeout: int
    ) -> _Response:
        said["sent"].append((method, url))
        return said["answer"]

    monkeypatch.setattr(organizations, "DatalayerClient", _Client)
    monkeypatch.setattr(organizations.requests, "get", get)
    monkeypatch.setattr(organizations.requests, "request", request)
    monkeypatch.setattr(
        organizations,
        "_fetch_memberships",
        lambda iam_url, token: [
            {"type": "team", "uid": "01TEAM", "handle": "acme"},
            {"type": "organization", "uid": ORG, "handle": "acme"},
        ],
    )
    return said


def _run(*args: str) -> Any:
    return CliRunner().invoke(organizations.app, ["members", *args])


def test_grant_makes_a_member_an_admin(iam: dict[str, Any]) -> None:
    answer = _run("grant", "acme", "ada", "admin")
    assert answer.exit_code == 0, answer.stdout
    assert iam["sent"] == [
        ("GET", "https://iam.test/api/iam/v1/users/public/ada"),
        (
            "POST",
            f"https://iam.test/api/iam/v1/organizations/{ORG}/members/{ADA}/roles/organization_admin",
        ),
    ]
    assert "ada is now an admin of acme." in answer.stdout
    assert "token-never-printed" not in answer.stdout


def test_revoke_takes_the_role_back(iam: dict[str, Any]) -> None:
    answer = _run("revoke", "acme", "ada", "admin")
    assert answer.exit_code == 0, answer.stdout
    assert iam["sent"][-1] == (
        "DELETE",
        f"https://iam.test/api/iam/v1/organizations/{ORG}/members/{ADA}/roles/organization_admin",
    )
    assert "ada is no longer an admin of acme." in answer.stdout


def test_uids_are_taken_as_they_are(iam: dict[str, Any]) -> None:
    answer = _run("grant", ORG, ADA, "organization_admin")
    assert answer.exit_code == 0, answer.stdout
    assert iam["sent"] == [
        (
            "POST",
            f"https://iam.test/api/iam/v1/organizations/{ORG}/members/{ADA}/roles/organization_admin",
        )
    ]


@pytest.mark.parametrize(
    ("named", "role"),
    [
        ("owner", "organization_owner"),
        ("admin", "organization_admin"),
        ("security-auditor", "organization_security_auditor"),
        ("usage-reviewer", "organization_usage_reviewer"),
    ],
)
def test_each_role_an_owner_grants_has_a_short_name(
    iam: dict[str, Any], named: str, role: str
) -> None:
    assert _run("grant", ORG, ADA, named).exit_code == 0
    assert iam["sent"][-1][1].endswith(f"/roles/{role}")


@pytest.mark.parametrize(
    "role", ["member", "organization_member", "root", "platform_admin"]
)
def test_a_role_nobody_grants_is_refused_before_any_call(
    iam: dict[str, Any], role: str
) -> None:
    answer = _run("grant", "acme", "ada", role)
    assert answer.exit_code == 1
    assert iam["sent"] == []
    # The console wraps a long line: the sentence is read whatever its width.
    assert "owner, admin, security-auditor, usage-reviewer" in " ".join(
        answer.stdout.split()
    )


def test_an_organization_you_are_not_in_is_refused_before_any_call(
    iam: dict[str, Any],
) -> None:
    answer = _run("grant", "elsewhere", "ada", "admin")
    assert answer.exit_code == 1
    assert iam["sent"] == []
    assert "You are not a member of an organization named elsewhere." in answer.stdout


def test_iam_s_refusal_is_said_as_it_is(iam: dict[str, Any]) -> None:
    iam["answer"] = _Response(403, {"detail": "Organization owner role is required."})
    answer = _run("grant", "acme", "ada", "admin")
    assert answer.exit_code == 1
    assert "Organization owner role is required." in answer.stdout


def test_json_says_what_was_done(iam: dict[str, Any]) -> None:
    import json

    answer = _run("revoke", "acme", "ada", "admin", "--json")
    assert answer.exit_code == 0, answer.stdout
    assert json.loads(answer.stdout) == {
        "organization": ORG,
        "member": ADA,
        "role": "organization_admin",
        "granted": False,
    }

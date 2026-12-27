# Copyright (c) 2023-2025 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

# Copyright (c) 2023-2026 Datalayer, Inc.
# Distributed under the terms of the Modified BSD License.

"""`datalayer users create`: an account a platform administrator makes."""

from typing import Any

import pytest
from typer.testing import CliRunner

from datalayer_core.cli.commands import users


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


def test_create_posts_the_account_and_prints_its_uid(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: dict[str, Any] = {}

    def post(
        url: str, headers: dict[str, str], json: dict[str, Any], timeout: int
    ) -> _Response:
        sent.update(url=url, headers=headers, json=json)
        return _Response(
            200,
            {
                "success": True,
                "user": {
                    "uid": "01USER",
                    "handle_s": "ada",
                    "email_s": "ada@example.com",
                },
            },
        )

    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(users.requests, "post", post)
    answer = CliRunner().invoke(
        users.app,
        [
            "create",
            "--handle",
            "ada",
            "--email",
            "ada@example.com",
            "--password",
            "correct horse battery",
            "--first-name",
            "Ada",
        ],
    )
    assert answer.exit_code == 0, answer.stdout
    assert sent["url"] == "https://iam.test/api/iam/v1/users"
    assert sent["json"] == {
        "handle": "ada",
        "email": "ada@example.com",
        "password": "correct horse battery",
        "first_name": "Ada",
        "last_name": "",
    }
    assert sent["headers"]["Authorization"] == "Bearer token-never-printed"
    assert "01USER" in answer.stdout and "ada@example.com" in answer.stdout
    # The password is sent once and never printed.
    assert (
        "correct horse battery" not in answer.stdout
        and "token-never-printed" not in answer.stdout
    )


def test_create_prints_iams_refusal_and_exits_1(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests,
        "post",
        lambda url, **kwargs: _Response(
            403, {"detail": "Creating an account is a platform administrator's."}
        ),
    )
    answer = CliRunner().invoke(
        users.app,
        [
            "create",
            "--handle",
            "ada",
            "--email",
            "ada@example.com",
            "--password",
            "x" * 12,
        ],
    )
    assert answer.exit_code == 1
    assert "platform administrator" in answer.stdout


def test_create_asks_for_the_password_when_not_given(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests,
        "post",
        lambda url, **kwargs: _Response(200, {"user": {"uid": "01USER"}}),
    )
    answer = CliRunner().invoke(
        users.app,
        ["create", "--handle", "ada", "--email", "ada@example.com"],
        input="secret-word-1\nsecret-word-1\n",
    )
    assert answer.exit_code == 0, answer.stdout
    assert "01USER" in answer.stdout and "secret-word-1" not in answer.stdout


def test_credits_add_reads_the_balance_and_sends_the_amount(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    add reads the balance by handle, then sends the amount: IAM adds what it is sent.
    """
    calls: list[tuple[str, str, Any]] = []

    def get(url: str, **kwargs: Any) -> _Response:
        """
        The handle's profile, then the balance.
        """
        calls.append(("GET", url, None))
        if url.endswith("/users/public/datalayer-demo"):
            return _Response(200, {"profile": {"uid": "01M4BDHQWKVGT55RS5AQPC430T"}})
        return _Response(200, {"credits": {"credits": 3689.14}})

    def put(url: str, **kwargs: Any) -> _Response:
        """
        The change sent.
        """
        calls.append(("PUT", url, kwargs["json"]))
        return _Response(200, {"success": True})

    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(users.requests, "get", get)
    monkeypatch.setattr(users.requests, "put", put)
    answer = CliRunner().invoke(users.app, ["credits", "add", "datalayer-demo", "500"])
    assert answer.exit_code == 0, answer.stdout
    credits_url = (
        "https://iam.test/api/iam/v1/usage/credits/users/01M4BDHQWKVGT55RS5AQPC430T"
    )
    assert calls == [
        ("GET", "https://iam.test/api/iam/v1/users/public/datalayer-demo", None),
        ("GET", credits_url, None),
        ("PUT", credits_url, {"credits": pytest.approx(500.0)}),
    ]
    assert "now 4,189.14" in answer.stdout


def test_credits_shows_the_balance_by_uid_without_writing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    With no option, the balance is read and nothing is written.
    """
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests,
        "get",
        lambda url, **kwargs: _Response(200, {"credits": {"credits": 12.5}}),
    )
    monkeypatch.setattr(
        users.requests, "put", lambda *a, **k: pytest.fail("a read writes nothing")
    )
    answer = CliRunner().invoke(
        users.app, ["credits", "show", "01M4BDHQWKVGT55RS5AQPC430T"]
    )
    assert answer.exit_code == 0, answer.stdout
    assert "12.50 credits" in answer.stdout


@pytest.mark.parametrize(
    "args",
    [
        ["add", "01M4BDHQWKVGT55RS5AQPC430T", "0"],
        ["add", "01M4BDHQWKVGT55RS5AQPC430T", "--", "-1"],
        ["remove", "01M4BDHQWKVGT55RS5AQPC430T", "0"],
        ["remove", "01M4BDHQWKVGT55RS5AQPC430T", "--", "-1"],
        ["set", "01M4BDHQWKVGT55RS5AQPC430T", "--", "-3"],
    ],
)
def test_credits_refuses_unclear_amounts(
    monkeypatch: pytest.MonkeyPatch, args: list[str]
) -> None:
    """
    A zero or negative amount to add or remove, or a negative balance, is refused before any call.
    """
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests, "get", lambda *a, **k: pytest.fail("refused before any call")
    )
    answer = CliRunner().invoke(users.app, ["credits", *args])
    assert answer.exit_code == 1


def _credits_written(
    monkeypatch: pytest.MonkeyPatch, args: list[str], balance: float = 12.5
) -> tuple[Any, list[Any]]:
    """
    The command run against an account of `balance` credits: its answer, and what it sent.
    """
    written: list[Any] = []
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests,
        "get",
        lambda url, **kwargs: _Response(200, {"credits": {"credits": balance}}),
    )

    def put(url: str, **kwargs: Any) -> _Response:
        written.append(kwargs["json"])
        return _Response(200, {})

    monkeypatch.setattr(users.requests, "put", put)
    answer = CliRunner().invoke(
        users.app, ["credits", *args[:1], "01M4BDHQWKVGT55RS5AQPC430T", *args[1:]]
    )
    return answer, written


def test_credits_remove_sends_the_amount_as_a_negative_change(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    remove sends the amount below zero, and says the balance it leaves.
    """
    answer, written = _credits_written(monkeypatch, ["remove", "2.5"])
    assert answer.exit_code == 0, answer.stdout
    assert written == [{"credits": -2.5}]
    assert "now 10.00" in " ".join(answer.stdout.split())


def test_credits_remove_refuses_more_than_the_balance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    An account is not left with less than zero: nothing is sent.
    """
    answer, written = _credits_written(monkeypatch, ["remove", "13"])
    assert answer.exit_code == 1
    assert written == []
    assert "cannot be removed" in " ".join(answer.stdout.split())


def test_credits_set_lower_sends_a_negative_change(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    set to less than the balance removes what separates them.
    """
    answer, written = _credits_written(monkeypatch, ["set", "2.5"])
    assert answer.exit_code == 0, answer.stdout
    assert written == [{"credits": -10.0}]


def test_credits_set_to_the_balance_sends_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    set to the balance it has changes nothing.
    """
    answer, written = _credits_written(monkeypatch, ["set", "12.5"])
    assert answer.exit_code == 0, answer.stdout
    assert written == []


def test_credits_set_sends_what_separates_the_balance_from_the_one_given(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    set reads the balance, then sends the change that reaches the one given.
    """
    written: list[Any] = []
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests,
        "get",
        lambda url, **kwargs: _Response(200, {"credits": {"credits": 12.5}}),
    )

    def put(url: str, **kwargs: Any) -> _Response:
        written.append(kwargs["json"])
        return _Response(200, {})

    monkeypatch.setattr(users.requests, "put", put)
    answer = CliRunner().invoke(
        users.app, ["credits", "set", "01M4BDHQWKVGT55RS5AQPC430T", "1000"]
    )
    assert answer.exit_code == 0, answer.stdout
    assert written == [{"credits": 987.5}]
    assert "now 1,000.00" in " ".join(answer.stdout.split())


def test_credits_has_no_command_named_after_an_account() -> None:
    """
    The verbs are show, add and set: an account's handle is never read as one.
    """
    answer = CliRunner().invoke(users.app, ["credits", "ada"])
    assert answer.exit_code != 0


def test_credits_prints_iams_refusal(monkeypatch: pytest.MonkeyPatch) -> None:
    """
    IAM's refusal is printed as it is, and the command exits 1.
    """
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests,
        "get",
        lambda url, **kwargs: _Response(
            403, {"detail": "Not a platform administrator."}
        ),
    )
    answer = CliRunner().invoke(
        users.app, ["credits", "add", "01M4BDHQWKVGT55RS5AQPC430T", "10"]
    )
    assert answer.exit_code == 1 and "Not a platform administrator." in answer.stdout


_FOUND = {
    "success": True,
    "data": {
        "users": [
            {
                "uid": "01ADA",
                "handle_s": "ada",
                "first_name_t": "Ada",
                "last_name_t": "Lovelace",
                "email_s": "ada@example.com",
                "roles_ss": ["platform_member"],
            },
            {
                "uid": "01ALAN",
                "handle_s": "alan",
                "first_name_t": "Alan",
                "last_name_t": "Turing",
                "email_s": "alan@example.com",
                "roles_ss": ["platform_member", "platform_admin"],
            },
        ],
        "total": 2,
    },
}


def _searching(monkeypatch: pytest.MonkeyPatch, response: _Response) -> dict[str, Any]:
    sent: dict[str, Any] = {}

    def post(
        url: str, headers: dict[str, str], json: dict[str, Any], timeout: int
    ) -> _Response:
        sent.update(url=url, headers=headers, json=json)
        return response

    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(users.requests, "post", post)
    return sent


def test_ls_lists_the_users_iam_finds_without_their_email(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent = _searching(monkeypatch, _Response(200, _FOUND))

    answer = CliRunner().invoke(users.app, ["ls"], env={"COLUMNS": "160"})

    assert answer.exit_code == 0, answer.stdout
    assert sent["url"] == "https://iam.test/api/iam/v1/users/search"
    assert sent["json"] == {"query": ""}
    for shown in ("ada", "Ada Lovelace", "01ADA", "alan", "platform_admin"):
        assert shown in answer.stdout
    assert "example.com" not in answer.stdout
    assert "token-never-printed" not in answer.stdout


def test_ls_takes_a_query_and_a_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    sent = _searching(monkeypatch, _Response(200, _FOUND))

    answer = CliRunner().invoke(
        users.app, ["ls", "a", "--limit", "1"], env={"COLUMNS": "160"}
    )

    assert answer.exit_code == 0, answer.stdout
    assert sent["json"] == {"query": "a"}
    assert "ada" in answer.stdout and "alan" not in answer.stdout
    assert "1 of 2 shown" in answer.stdout


def test_ls_json_carries_the_listed_fields_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import json

    _searching(monkeypatch, _Response(200, _FOUND))

    answer = CliRunner().invoke(users.app, ["ls", "--json"])

    assert answer.exit_code == 0, answer.stdout
    listed = json.loads(answer.stdout)
    assert listed[0] == {
        "first_name": "Ada",
        "handle": "ada",
        "last_name": "Lovelace",
        "roles": ["platform_member"],
        "uid": "01ADA",
    }
    assert "example.com" not in answer.stdout


def test_ls_prints_iams_refusal_as_one_sentence(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _searching(monkeypatch, _Response(403, {"detail": "Insufficient permissions"}))

    answer = CliRunner().invoke(users.app, ["ls"])

    assert answer.exit_code == 1
    assert answer.stdout.strip() == "Insufficient permissions"


def test_ls_says_when_nobody_matches(monkeypatch: pytest.MonkeyPatch) -> None:
    _searching(monkeypatch, _Response(200, {"success": True, "data": {"users": []}}))

    answer = CliRunner().invoke(users.app, ["ls", "zzz"])

    assert answer.exit_code == 0
    assert "No users." in answer.stdout


def test_credits_show_says_what_reservations_hold_by_cluster_and_state(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    The balance, what is held and free, and the open reservations by cluster and state.
    """
    answered = {
        "credits": {"credits": 100.0},
        "held": 55.0,
        "available": 45.0,
        "reservations": [
            {"uid": "01A", "credits": 30.0, "cluster": "run1", "state": "running"},
            {"uid": "01B", "credits": 20.0, "cluster": "r1", "state": "running"},
            {"uid": "01C", "credits": 5.0, "cluster": "r1", "state": "running"},
        ],
    }
    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(
        users.requests, "get", lambda url, **kwargs: _Response(200, answered)
    )
    answer = CliRunner().invoke(
        users.app, ["credits", "show", "01M4BDHQWKVGT55RS5AQPC430T"]
    )
    said = " ".join(answer.stdout.split())
    assert answer.exit_code == 0, answer.stdout
    assert "100.00 credits" in said
    assert "55.00 held by 3 open reservations, 45.00 free." in said
    assert "r1, running: 2 reservations, 25.00 credits" in said
    assert "run1, running: 1 reservations, 30.00 credits" in said
    assert "01B" not in said
    listed = CliRunner().invoke(
        users.app,
        ["credits", "show", "01M4BDHQWKVGT55RS5AQPC430T", "--reservations"],
    )
    assert "01B" in listed.stdout


_TARGET = "01M4BDHQWKVGT55RS5AQPC430T"


def _posting(monkeypatch: pytest.MonkeyPatch, response: _Response) -> list[Any]:
    """
    Every POST the command sends, answered with `response`.
    """
    sent: list[Any] = []

    def post(url: str, **kwargs: Any) -> _Response:
        sent.append((url, kwargs.get("json")))
        return response

    monkeypatch.setattr(users, "DatalayerClient", _Client)
    monkeypatch.setattr(users.requests, "post", post)
    return sent


_SUSPENDED = {
    "success": True,
    "message": "The account is suspended.",
    "suspension": {
        "uid": _TARGET,
        "suspended_ts_dt": "2026-12-18T10:00:00Z",
        "already_suspended": False,
        "organizations_suspended": ["01ORGALONE"],
        "organizations_not_suspended": [
            {"uid": "01ORGSHARED", "why": "Another member owns it too."}
        ],
        "revoked": {"api_keys": 3, "oauth_grants": 2, "service_agents": ["01SA"]},
        "running": [
            {
                "account_uid": _TARGET,
                "resource_uid": "01RUNTIME",
                "resource_type": "runtime",
                "resource_given_name": "notebook",
                "cluster": "run1",
            }
        ],
    },
}


def test_suspend_posts_the_reason_and_says_what_was_done(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent = _posting(monkeypatch, _Response(200, _SUSPENDED))
    answer = CliRunner().invoke(
        users.app,
        ["suspend", _TARGET, "--reason", "abuse of the free tier", "--yes"],
        env={"COLUMNS": "160"},
    )
    said = " ".join(answer.stdout.split())
    assert answer.exit_code == 0, answer.stdout
    assert sent == [
        (
            f"https://iam.test/api/iam/v1/users/{_TARGET}/suspend",
            {"reason": "abuse of the free tier"},
        )
    ]
    assert "is suspended since 2026-12-18T10:00:00Z" in said
    assert "Revoked: 3 API keys, 2 OAuth grants, 1 service agents." in said
    assert "Organizations suspended: 01ORGALONE." in said
    assert "01ORGSHARED" in said and "01RUNTIME" in said
    assert "terminate them separately" in said
    assert "token-never-printed" not in said


def test_suspend_asks_for_confirmation_and_sends_nothing_when_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent = _posting(monkeypatch, _Response(200, _SUSPENDED))
    answer = CliRunner().invoke(
        users.app, ["suspend", _TARGET, "--reason", "abuse"], input="n\n"
    )
    assert answer.exit_code == 0
    assert sent == []


def test_suspend_needs_a_reason(monkeypatch: pytest.MonkeyPatch) -> None:
    sent = _posting(monkeypatch, _Response(200, _SUSPENDED))
    missing = CliRunner().invoke(users.app, ["suspend", _TARGET, "--yes"])
    blank = CliRunner().invoke(
        users.app, ["suspend", _TARGET, "--reason", "  ", "--yes"]
    )
    assert missing.exit_code != 0 and blank.exit_code == 1
    assert sent == []


def test_suspend_prints_iams_refusal_and_exits_1(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _posting(
        monkeypatch,
        _Response(
            400, {"detail": "An administrator does not suspend their own account."}
        ),
    )
    answer = CliRunner().invoke(
        users.app, ["suspend", _TARGET, "--reason", "abuse", "--yes"]
    )
    assert answer.exit_code == 1
    assert "does not suspend their own account" in answer.stdout


def test_unsuspend_says_revoked_credentials_stay_revoked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent = _posting(
        monkeypatch,
        _Response(
            200,
            {
                "success": True,
                "suspension": {
                    "uid": _TARGET,
                    "organizations_unsuspended": ["01ORGALONE"],
                },
            },
        ),
    )
    answer = CliRunner().invoke(users.app, ["unsuspend", _TARGET])
    said = " ".join(answer.stdout.split())
    assert answer.exit_code == 0, answer.stdout
    assert sent == [(f"https://iam.test/api/iam/v1/users/{_TARGET}/unsuspend", None)]
    assert "is unsuspended" in said and "01ORGALONE" in said
    assert "Revoked credentials are not restored" in said


def test_unsuspend_prints_iams_refusal_and_exits_1(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _posting(monkeypatch, _Response(400, {"detail": "This account is not suspended."}))
    answer = CliRunner().invoke(users.app, ["unsuspend", _TARGET])
    assert answer.exit_code == 1
    assert "This account is not suspended." in answer.stdout


def test_ls_shows_a_suspended_account(monkeypatch: pytest.MonkeyPatch) -> None:
    found = {
        "data": {
            "users": [
                {
                    "uid": "01ADA",
                    "handle_s": "ada",
                    "suspended_ts_dt": "2026-12-18T10:00:00Z",
                }
            ]
        }
    }
    _searching(monkeypatch, _Response(200, found))
    answer = CliRunner().invoke(users.app, ["ls"], env={"COLUMNS": "200"})
    assert answer.exit_code == 0, answer.stdout
    assert "suspended since 2026-12-18T10:00:00Z" in " ".join(answer.stdout.split())

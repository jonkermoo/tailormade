import base64

import pytest

from shared import auth
from shared.http import ApiError
from tests.conftest import FakeDb, make_request, principal_header


def test_decodes_swa_principal():
    p = auth.decode_principal(principal_header("abc123", "octocat"))
    assert p.auth_user_id == "abc123"
    assert p.user_details == "octocat"
    assert p.identity_provider == "github"


def test_decodes_header_without_padding():
    header = principal_header("abc123").rstrip("=")
    assert auth.decode_principal(header).auth_user_id == "abc123"


@pytest.mark.parametrize("value", [None, "", "not base64!!", base64.b64encode(b"[1,2]").decode(),
                                   base64.b64encode(b'{"userDetails": "x"}').decode()])
def test_bad_or_missing_header_is_none(value):
    assert auth.decode_principal(value) is None


def test_no_header_on_azure_is_401(monkeypatch):
    monkeypatch.delenv("DEV_AUTH_USER_ID", raising=False)
    monkeypatch.setenv("AZURE_FUNCTIONS_ENVIRONMENT", "Production")
    with pytest.raises(ApiError) as err:
        auth.get_principal(make_request(signed_in=False))
    assert err.value.status_code == 401


def test_no_header_locally_uses_dev_user(monkeypatch):
    monkeypatch.delenv("DEV_AUTH_USER_ID", raising=False)
    monkeypatch.setenv("AZURE_FUNCTIONS_ENVIRONMENT", "Development")
    assert auth.get_principal(make_request(signed_in=False)).auth_user_id == auth.DEFAULT_DEV_USER


def test_dev_user_id_setting_wins(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_USER_ID", "demo-user")
    assert auth.get_principal(make_request(signed_in=False)).auth_user_id == "demo-user"


def test_header_wins_over_dev_user(monkeypatch):
    monkeypatch.setenv("DEV_AUTH_USER_ID", "demo-user")
    assert auth.get_principal(make_request()).auth_user_id == "github-user-1"


def test_existing_user_is_found():
    db = FakeDb().on("SELECT id FROM users", 12)
    assert auth.ensure_user(db, auth.Principal("abc")) == 12
    assert db.calls[0][2] == ("abc",)


def test_first_visit_creates_user():
    db = FakeDb().on("SELECT id FROM users", None).on("INSERT INTO users", 13)
    assert auth.ensure_user(db, auth.Principal("abc", "octocat")) == 13
    assert db.sql_calls("INSERT INTO users")[0][2] == ("abc", "octocat")


def test_two_first_visits_at_once_use_the_winner():
    class IntegrityError(Exception):
        pass

    answers = iter([None, 14])

    def insert(sql, params):
        raise IntegrityError("2627 duplicate key")

    db = FakeDb().on("SELECT id FROM users", lambda s, p: next(answers)).on("INSERT INTO users", insert)
    assert auth.ensure_user(db, auth.Principal("abc")) == 14

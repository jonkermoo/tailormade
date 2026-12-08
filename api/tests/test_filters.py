from datetime import datetime

import pytest

import filters_api
from tests.conftest import body_of, make_request

ROW = {"id": 4, "name": "Junior backend", "keywords": "backend,python",
       "locations": "Seattle,Remote", "remote_only": False, "min_score": 70,
       "alerts_enabled": True, "created_at": datetime(2026, 12, 7, 12, 0)}


def call(method, body=None, id=None):
    if id is None:
        return filters_api.filters(make_request(method, body=body))
    return filters_api.filter_by_id(make_request(method, body=body, route_params={"id": str(id)}))


def test_list_only_my_filters(fake_db):
    fake_db.on("FROM saved_filters WHERE user_id", [ROW])
    body = body_of(call("GET"))
    assert body["filters"][0]["name"] == "Junior backend"
    assert body["filters"][0]["created_at"] == "2026-12-07T12:00:00Z"
    assert fake_db.sql_calls("FROM saved_filters WHERE user_id")[0][2] == (7,)


def test_create_with_defaults(fake_db):
    fake_db.on("INSERT INTO saved_filters", 4).on("WHERE id = ? AND user_id", ROW)
    res = call("POST", {"name": "Junior backend", "keywords": ["backend", " python "]})
    assert res.status_code == 201
    assert body_of(res)["id"] == 4
    params = fake_db.sql_calls("INSERT INTO saved_filters")[0][2]
    assert params == (7, "Junior backend", "backend,python", None, 0, 70, 1)
    assert fake_db.committed


@pytest.mark.parametrize("body", [{}, {"name": "  "}, {"name": "x", "min_score": 150},
                                  {"name": "x", "remote_only": "sometimes"},
                                  {"name": "x" * 101}])
def test_create_validation(fake_db, body):
    res = call("POST", body)
    assert res.status_code == 400


def test_create_needs_json(fake_db):
    res = filters_api.filters(make_request("POST", body=b"not json"))
    assert res.status_code == 400


def test_update_changes_only_sent_fields(fake_db):
    fake_db.on("SELECT id, name", ROW).on("UPDATE saved_filters", 1)
    res = call("PATCH", {"min_score": 80, "alerts_enabled": False}, id=4)
    assert res.status_code == 200
    sql, params = fake_db.sql_calls("UPDATE saved_filters")[0][1:]
    assert "SET min_score = ?, alerts_enabled = ? WHERE id = ? AND user_id = ?" in sql
    assert params == (80, 0, 4, 7)


def test_update_ignores_unknown_fields_and_needs_one(fake_db):
    fake_db.on("SELECT id, name", ROW)
    res = call("PUT", {"user_id": 1}, id=4)
    assert res.status_code == 400


def test_someone_elses_filter_is_404(fake_db):
    fake_db.on("SELECT id, name", None)
    assert call("GET", id=4).status_code == 404
    assert call("PATCH", {"name": "mine now"}, id=4).status_code == 404
    assert not fake_db.sql_calls("UPDATE")


def test_delete(fake_db):
    fake_db.on("DELETE FROM saved_filters", 1)
    res = call("DELETE", id=4)
    assert body_of(res) == {"deleted": 4}
    assert fake_db.sql_calls("DELETE")[0][2] == (4, 7)


def test_delete_missing_is_404(fake_db):
    fake_db.on("DELETE FROM saved_filters", 0)
    assert call("DELETE", id=4).status_code == 404


def test_not_signed_in_is_401(fake_db, monkeypatch):
    monkeypatch.delenv("DEV_AUTH_USER_ID", raising=False)
    monkeypatch.delenv("AZURE_FUNCTIONS_ENVIRONMENT", raising=False)
    res = filters_api.filters(make_request("GET", signed_in=False))
    assert res.status_code == 401

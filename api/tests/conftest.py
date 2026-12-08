"""Test helpers: a fake database and request builder. No real SQL server needed."""
import base64
import json
import sys
from contextlib import contextmanager
from pathlib import Path

import azure.functions as func
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared import db as dbmod  # noqa: E402


class FakeDb:
    """Stands in for shared.db.Database.

    `rules` is a list of (substring, result) pairs: the first rule whose
    substring is in the SQL answers it. A result can be a value or a
    function (sql, params) -> value. Every call is recorded in `calls`.
    """

    def __init__(self, rules=None):
        self.rules = list(rules or [])
        self.calls = []
        self.committed = False
        self.rolled_back = False

    def on(self, substring, result):
        self.rules.append((substring, result))
        return self

    def _answer(self, kind, sql, params):
        self.calls.append((kind, " ".join(sql.split()), tuple(params)))
        for substring, result in self.rules:
            if substring in sql:
                return result(sql, tuple(params)) if callable(result) else result
        raise AssertionError(f"FakeDb has no rule for: {sql}")

    def all(self, sql, params=()):
        return [dict(r) for r in self._answer("all", sql, params) or []]

    def one(self, sql, params=()):
        row = self._answer("one", sql, params)
        return dict(row) if row else None

    def scalar(self, sql, params=()):
        return self._answer("scalar", sql, params)

    def execute(self, sql, params=()):
        return self._answer("execute", sql, params)

    def sql_calls(self, substring):
        return [c for c in self.calls if substring in c[1]]


@pytest.fixture
def fake_db(monkeypatch):
    db = FakeDb()
    # Signed-in user 7 unless a test overrides it
    db.on("SELECT id FROM users WHERE auth_user_id", 7)

    @contextmanager
    def open_db():
        try:
            yield db
            db.committed = True
        except BaseException:
            db.rolled_back = True
            raise

    monkeypatch.setattr(dbmod, "open_db", open_db)
    return db


def principal_header(user_id="github-user-1", name="octocat"):
    data = {"identityProvider": "github", "userId": user_id, "userDetails": name,
            "userRoles": ["anonymous", "authenticated"]}
    return base64.b64encode(json.dumps(data).encode()).decode()


def make_request(method="GET", url="/api/x", params=None, route_params=None, body=None,
                 signed_in=True):
    headers = {"x-ms-client-principal": principal_header()} if signed_in else {}
    raw = json.dumps(body).encode() if body is not None and not isinstance(body, bytes) else (body or b"")
    return func.HttpRequest(method=method, url=url, headers=headers, params=params or {},
                            route_params=route_params or {}, body=raw)


def body_of(response):
    return json.loads(response.get_body())

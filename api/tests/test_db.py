import pytest

from shared import db as dbmod
from shared.http import ApiError


def test_missing_connection_string_is_503(monkeypatch):
    monkeypatch.delenv("SQL_CONNECTION_STRING", raising=False)
    with pytest.raises(ApiError) as err:
        dbmod.connect()
    assert err.value.status_code == 503


def test_retries_while_database_wakes(monkeypatch):
    monkeypatch.setenv("SQL_CONNECTION_STRING", "x")
    attempts = iter([Exception("40613 not available"), "conn"])

    def fake_connect(conn_str):
        value = next(attempts)
        if isinstance(value, Exception):
            raise value
        return value

    monkeypatch.setattr(dbmod, "_connect", fake_connect)
    assert dbmod.connect(sleep=lambda s: None) == "conn"


def test_gives_up_with_503_if_still_asleep(monkeypatch):
    monkeypatch.setenv("SQL_CONNECTION_STRING", "x")

    def fake_connect(conn_str):
        raise Exception("HYT00 login timeout")

    monkeypatch.setattr(dbmod, "_connect", fake_connect)
    with pytest.raises(ApiError) as err:
        dbmod.connect(sleep=lambda s: None)
    assert err.value.status_code == 503


def test_other_errors_are_not_retried(monkeypatch):
    monkeypatch.setenv("SQL_CONNECTION_STRING", "x")
    calls = []

    def fake_connect(conn_str):
        calls.append(1)
        raise Exception("18456 login failed")

    monkeypatch.setattr(dbmod, "_connect", fake_connect)
    with pytest.raises(Exception, match="18456"):
        dbmod.connect(sleep=lambda s: None)
    assert len(calls) == 1


def test_database_returns_dict_rows():
    class Cursor:
        description = [("id",), ("name",)]
        rowcount = 1

        def execute(self, sql, params):
            self.params = params

        def fetchall(self):
            return [(1, "a"), (2, "b")]

        def fetchone(self):
            return (1, "a")

    class Conn:
        def cursor(self):
            return Cursor()

    database = dbmod.Database(Conn())
    assert database.all("SELECT", (1,)) == [{"id": 1, "name": "a"}, {"id": 2, "name": "b"}]
    assert database.one("SELECT") == {"id": 1, "name": "a"}
    assert database.scalar("SELECT") == 1


def test_like_pattern_escapes_wildcards():
    assert dbmod.like_pattern("a%b_c[d") == "%a[%]b[_]c[[]d%"

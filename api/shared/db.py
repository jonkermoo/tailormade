"""Azure SQL access for the API.

Driver: pyodbc with "ODBC Driver 18 for SQL Server", which the Azure
Functions Python 3.11 Linux image (the host Static Web Apps managed functions
run on) already has installed. The worker uses the same driver on Azure.
pyodbc is imported only when a query runs, so the tests and the rest of the
API load on machines without an ODBC driver.

Every query uses "?" placeholders. Values never go into the SQL text.
"""
import logging
import os
import time
from contextlib import contextmanager

from .http import ApiError

log = logging.getLogger(__name__)

# SWA managed functions stop a request after 45 seconds, so the wait for a
# paused serverless database to resume has to fit inside that.
CONNECT_ATTEMPTS = 3
CONNECT_DELAY_SECONDS = 5


def is_waking_up(exc):
    """True for the errors a paused serverless database gives while it resumes.

    40613 = database not currently available, HYT00 = login timeout,
    08001 / 08S01 = connection refused or reset.
    """
    text = str(exc)
    return any(code in text for code in ("40613", "HYT00", "08001", "08S01"))


def _connect(conn_str):
    import pyodbc  # imported here so the API loads without an ODBC driver

    return pyodbc.connect(conn_str, timeout=15)


def connect(sleep=time.sleep):
    conn_str = os.environ.get("SQL_CONNECTION_STRING")
    if not conn_str:
        raise ApiError(503, "The database is not configured (SQL_CONNECTION_STRING)")
    for attempt in range(1, CONNECT_ATTEMPTS + 1):
        try:
            return _connect(conn_str)
        except Exception as exc:
            if not is_waking_up(exc):
                raise
            if attempt == CONNECT_ATTEMPTS:
                raise ApiError(503, "The database is waking up. Try again in a minute.")
            log.info("Database not ready (attempt %d/%d)", attempt, CONNECT_ATTEMPTS)
            sleep(CONNECT_DELAY_SECONDS)


def is_unique_violation(exc):
    """pyodbc reports UNIQUE/PRIMARY KEY violations as IntegrityError 2627/2601."""
    return type(exc).__name__ == "IntegrityError" or "2627" in str(exc) or "2601" in str(exc)


class Database:
    """A DB-API connection with helpers that return rows as dicts."""

    def __init__(self, conn):
        self.conn = conn

    def _run(self, sql, params):
        cur = self.conn.cursor()
        cur.execute(sql, tuple(params))
        return cur

    def all(self, sql, params=()):
        cur = self._run(sql, params)
        names = [c[0] for c in cur.description]
        return [dict(zip(names, row)) for row in cur.fetchall()]

    def one(self, sql, params=()):
        cur = self._run(sql, params)
        row = cur.fetchone()
        if row is None:
            return None
        names = [c[0] for c in cur.description]
        return dict(zip(names, row))

    def scalar(self, sql, params=()):
        row = self._run(sql, params).fetchone()
        return row[0] if row else None

    def execute(self, sql, params=()):
        """Run a statement and return how many rows it changed."""
        return self._run(sql, params).rowcount

    def commit(self):
        self.conn.commit()

    def rollback(self):
        self.conn.rollback()

    def close(self):
        self.conn.close()


@contextmanager
def open_db():
    """Yield a Database; commit if the block succeeds, roll back if it raises."""
    db = Database(connect())
    try:
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def like_pattern(text):
    """'%text%' for LIKE, with T-SQL wildcards in the user's text escaped."""
    escaped = text.replace("[", "[[]").replace("%", "[%]").replace("_", "[_]")
    return f"%{escaped}%"

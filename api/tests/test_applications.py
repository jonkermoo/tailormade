from datetime import datetime

import pytest

import applications_api
from tests.conftest import body_of, make_request

ROW = {"id": 12, "status": "saved", "notes": None, "applied_at": None,
       "updated_at": datetime(2026, 12, 7, 15, 0), "resume_version_id": None,
       "job_id": 3, "job_company": "GitLab", "job_title": "Backend Engineer (Python)"}


def call(method, body=None, id=None):
    if id is None:
        return applications_api.applications(make_request(method, body=body))
    return applications_api.application_by_id(
        make_request(method, body=body, route_params={"id": str(id)}))


def test_list_matches_tracker_shape(fake_db):
    fake_db.on("WHERE a.user_id = ?", [ROW])
    body = body_of(call("GET"))
    assert body == {"applications": [{
        "id": 12, "status": "saved", "notes": None, "applied_at": None,
        "updated_at": "2026-12-07T15:00:00Z", "resume_version_id": None,
        "job": {"id": 3, "company": "GitLab", "title": "Backend Engineer (Python)"},
    }]}
    assert fake_db.sql_calls("WHERE a.user_id = ?")[0][2] == (7,)


def test_create_starts_saved(fake_db):
    fake_db.on("SELECT id FROM jobs", 3).on("INSERT INTO applications", 12)
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", ROW)
    res = call("POST", {"job_id": 3})
    assert res.status_code == 201
    assert body_of(res)["status"] == "saved"
    assert fake_db.sql_calls("INSERT INTO applications")[0][2] == (7, 3)


def test_create_twice_is_409(fake_db):
    class IntegrityError(Exception):
        pass

    def duplicate(sql, params):
        raise IntegrityError("Violation of UNIQUE KEY constraint (2627)")

    fake_db.on("SELECT id FROM jobs", 3).on("INSERT INTO applications", duplicate)
    res = call("POST", {"job_id": 3})
    assert res.status_code == 409
    assert fake_db.rolled_back


def test_create_unknown_job_is_404(fake_db):
    fake_db.on("SELECT id FROM jobs", None)
    assert call("POST", {"job_id": 999}).status_code == 404


@pytest.mark.parametrize("body", [{}, {"job_id": "abc"}, {"job_id": 0}])
def test_create_needs_job_id(fake_db, body):
    assert call("POST", body).status_code == 400


def test_move_to_applied_sets_applied_at(fake_db):
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", {**ROW, "status": "applied"})
    fake_db.on("UPDATE applications", 1)
    res = call("PATCH", {"status": "applied"}, id=12)
    assert res.status_code == 200
    sql, params = fake_db.sql_calls("UPDATE applications")[0][1:]
    assert "status = ?" in sql
    assert "applied_at = COALESCE(applied_at, SYSUTCDATETIME())" in sql
    assert params == ("applied", 12, 7)


def test_notes_only_does_not_touch_applied_at(fake_db):
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", ROW).on("UPDATE applications", 1)
    call("PATCH", {"notes": "  Phone screen Friday "}, id=12)
    sql, params = fake_db.sql_calls("UPDATE applications")[0][1:]
    assert "applied_at" not in sql
    assert params == ("Phone screen Friday", 12, 7)


def test_empty_notes_clear(fake_db):
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", ROW).on("UPDATE applications", 1)
    call("PATCH", {"notes": None}, id=12)
    assert fake_db.sql_calls("UPDATE applications")[0][2] == (None, 12, 7)


@pytest.mark.parametrize("body", [{"status": "ghosted"}, {"notes": 5}, {"notes": "x" * 2001},
                                  {}, {"job_id": 4}])
def test_patch_validation(fake_db, body):
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", ROW)
    assert call("PATCH", body, id=12).status_code == 400
    assert not fake_db.sql_calls("UPDATE")


def test_link_resume_version_must_be_mine(fake_db):
    fake_db.on("FROM resume_versions WHERE id = ? AND user_id = ?", None)
    res = call("PATCH", {"resume_version_id": 5}, id=12)
    assert res.status_code == 404
    assert fake_db.sql_calls("FROM resume_versions")[0][2] == (5, 7)


def test_someone_elses_application_is_404(fake_db):
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", None)
    assert call("GET", id=12).status_code == 404
    assert call("PATCH", {"status": "offer"}, id=12).status_code == 404
    assert call("DELETE", id=12).status_code == 404
    assert not fake_db.sql_calls("UPDATE") and not fake_db.sql_calls("DELETE")


def test_delete_unlinks_versions_first(fake_db):
    fake_db.on("WHERE a.id = ? AND a.user_id = ?", ROW)
    fake_db.on("UPDATE resume_versions", 1).on("DELETE FROM applications", 1)
    res = call("DELETE", id=12)
    assert body_of(res) == {"deleted": 12}
    kinds = [c[1].split()[0] for c in fake_db.calls if c[0] == "execute"]
    assert kinds == ["UPDATE", "DELETE"]

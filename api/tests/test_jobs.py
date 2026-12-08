from datetime import datetime, timedelta, timezone

import pytest

import jobs_api
from tests.conftest import body_of, make_request

NOW = datetime.now(timezone.utc).replace(tzinfo=None)


def job_row(id, title="Backend Engineer", location="Seattle, WA", remote=False, days_old=0,
            description=""):
    return {"id": id, "company": "Acme", "title": title, "location": location,
            "is_remote": remote, "posted_at": NOW - timedelta(days=days_old),
            "source": "greenhouse", "url": f"https://example.com/{id}",
            "description": description}


def call_list(params=None):
    return jobs_api.list_jobs(make_request(params=params or {}))


def test_feed_keeps_shape_and_pages(fake_db):
    fake_db.on("SELECT COUNT(*)", 41)
    fake_db.on("OFFSET ? ROWS", [{k: v for k, v in job_row(1).items() if k != "description"}])
    res = call_list({"page": "3", "pageSize": "20"})
    assert res.status_code == 200
    body = body_of(res)
    assert body["count"] == 1 and body["total"] == 41
    assert body["page"] == 3 and body["pageSize"] == 20
    job = body["jobs"][0]
    assert set(job) == {"id", "company", "title", "location", "is_remote", "posted_at",
                        "source", "url"}
    assert job["posted_at"].endswith("Z")
    page_call = fake_db.sql_calls("OFFSET ? ROWS")[0]
    assert page_call[2][-2:] == (40, 20)


def test_filters_are_parameters_not_sql(fake_db):
    fake_db.on("SELECT COUNT(*)", 0).on("OFFSET ? ROWS", [])
    call_list({"q": "data eng'; DROP TABLE jobs--", "location": "50%_off",
               "source": "greenhouse,lever", "remote": "true"})
    sql, params = fake_db.sql_calls("OFFSET ? ROWS")[0][1:]
    assert "DROP" not in sql and "50" not in sql
    assert "%data%" in params
    assert "%eng';%" in params
    assert "%50[%][_]off%" in params
    assert "greenhouse" in params and "lever" in params
    assert "j.is_remote = 1" in sql
    assert "s2.source IN (?, ?)" in sql
    # Count uses the same filters
    assert fake_db.sql_calls("SELECT COUNT(*)")[0][2] == params[:-2]


@pytest.mark.parametrize("params", [{"page": "0"}, {"pageSize": "500"}, {"minScore": "abc"},
                                    {"minScore": "101"}, {"remote": "maybe"}])
def test_bad_query_params_are_400(fake_db, params):
    res = call_list(params)
    assert res.status_code == 400
    assert "error" in body_of(res)


def test_min_score_scores_and_sorts(fake_db):
    rows = [
        job_row(1, title="Senior Sales Manager", location="Boston, MA", days_old=30),
        job_row(2, title="Python Backend Engineer", location="Seattle, WA", days_old=0),
        job_row(3, title="Backend Developer", location="Remote", remote=True, days_old=2,
                description="python services"),
    ]
    fake_db.on("TOP 500", rows)
    body = body_of(call_list({"q": "python", "location": "Seattle", "minScore": "60"}))
    ids = [j["id"] for j in body["jobs"]]
    assert ids == [2, 3]
    assert body["jobs"][0]["score"] >= body["jobs"][1]["score"] >= 60
    assert "description" not in body["jobs"][0]
    assert body["total"] == 2


def test_saved_filter_is_scoped_to_user(fake_db):
    fake_db.on("FROM saved_filters", None)
    res = call_list({"filterId": "5"})
    assert res.status_code == 404
    assert fake_db.sql_calls("FROM saved_filters")[0][2] == (5, 7)


def test_saved_filter_uses_its_min_score(fake_db):
    fake_db.on("FROM saved_filters", {"id": 5, "keywords": "python", "locations": "",
                                      "remote_only": True, "min_score": 90})
    fake_db.on("TOP 500", [job_row(1, title="Python Engineer", location="Remote", remote=True)])
    body = body_of(call_list({"filterId": "5"}))
    assert [j["id"] for j in body["jobs"]] == [1]
    assert "j.is_remote = 1" in fake_db.sql_calls("TOP 500")[0][1]


def test_get_job_has_description_and_sources(fake_db):
    fake_db.on("WHERE j.id = ?", job_row(3, description="Full text"))
    fake_db.on("FROM job_sources WHERE job_id", [{"source": "lever", "url": "u1"},
                                                 {"source": "adzuna", "url": "u2"}])
    res = jobs_api.get_job(make_request(route_params={"id": "3"}))
    body = body_of(res)
    assert body["description"] == "Full text"
    assert len(body["sources"]) == 2


def test_get_missing_job_is_404(fake_db):
    fake_db.on("WHERE j.id = ?", None)
    res = jobs_api.get_job(make_request(route_params={"id": "99"}))
    assert res.status_code == 404
    assert body_of(res) == {"error": "Job 99 not found"}

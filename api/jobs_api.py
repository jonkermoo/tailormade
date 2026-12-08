"""GET /api/jobs and GET /api/jobs/{id}, read from Azure SQL."""
import azure.functions as func

from shared import db as dbmod
from shared.auth import current_user_id
from shared.http import ApiError, bool_param, handle_errors, int_param, json_response
from shared.scoring import SavedFilter, score_job, split_csv

bp = func.Blueprint()

DEFAULT_PAGE_SIZE = 20
MAX_PAGE_SIZE = 100
# When scoring, the newest this-many matching jobs are scored in Python
SCORE_CANDIDATES = 500

# url/source: the first place we found the job
_SELECT = """
SELECT {top}j.id, j.company, j.title, j.location, j.is_remote,
       COALESCE(j.posted_at, j.first_seen_at) AS posted_at,
       src.source, src.url{extra}
FROM jobs j
OUTER APPLY (
    SELECT TOP 1 s.source, s.url FROM job_sources s
    WHERE s.job_id = j.id ORDER BY s.fetched_at, s.id
) src
"""
_ORDER = " ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC"


def build_where(q=None, location=None, remote=None, sources=None):
    """WHERE clause and parameters for the feed filters. Values stay parameters."""
    clauses, params = [], []
    for term in (q or "").split():
        clauses.append("(j.title LIKE ? OR j.company LIKE ?)")
        pattern = dbmod.like_pattern(term)
        params += [pattern, pattern]
    if location:
        clauses.append("j.location LIKE ?")
        params.append(dbmod.like_pattern(location))
    if remote is True:
        clauses.append("j.is_remote = 1")
    elif remote is False:
        clauses.append("j.is_remote = 0")
    if sources:
        marks = ", ".join("?" for _ in sources)
        clauses.append(
            f"EXISTS (SELECT 1 FROM job_sources s2 WHERE s2.job_id = j.id AND s2.source IN ({marks}))")
        params += list(sources)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    return where, params


def _load_filter(db, req, filter_id):
    user_id = current_user_id(req, db)
    row = db.one(
        "SELECT id, keywords, locations, remote_only, min_score FROM saved_filters "
        "WHERE id = ? AND user_id = ?",
        (filter_id, user_id),
    )
    if row is None:
        raise ApiError(404, f"Filter {filter_id} not found")
    return SavedFilter.from_row(row)


def _scored_page(db, criteria, min_score, sources, page, page_size):
    where, params = build_where(sources=sources)
    if criteria.remote_only:
        where, params = build_where(remote=True, sources=sources)
    sql = (_SELECT.format(top=f"TOP {SCORE_CANDIDATES} ", extra=", j.description")
           + where + _ORDER)
    candidates = db.all(sql, params)
    scored = []
    for job in candidates:
        job["score"] = score_job(job, criteria)
        job.pop("description", None)
        if job["score"] >= min_score:
            scored.append(job)
    # Stable sort keeps newest-first within the same score
    scored.sort(key=lambda job: job["score"], reverse=True)
    start = (page - 1) * page_size
    return len(scored), scored[start:start + page_size]


@bp.route(route="jobs", methods=["GET"])
@handle_errors
def list_jobs(req: func.HttpRequest) -> func.HttpResponse:
    """The job feed, newest first (or best match first when scoring)."""
    p = req.params
    q = (p.get("q") or "").strip()
    location = (p.get("location") or "").strip()
    remote = bool_param(p.get("remote"), "remote")
    sources = split_csv(p.get("source"))
    min_score = int_param(p.get("minScore"), "minScore", minimum=0, maximum=100)
    filter_id = int_param(p.get("filterId"), "filterId", minimum=1)
    page = int_param(p.get("page"), "page", default=1, minimum=1)
    page_size = int_param(p.get("pageSize"), "pageSize", default=DEFAULT_PAGE_SIZE,
                          minimum=1, maximum=MAX_PAGE_SIZE)

    with dbmod.open_db() as db:
        if filter_id is not None or min_score is not None:
            if filter_id is not None:
                criteria = _load_filter(db, req, filter_id)
            else:
                criteria = SavedFilter(
                    keywords=split_csv(q.replace(" ", ",")) if q else [],
                    locations=[location] if location else [],
                    remote_only=remote is True,
                )
            threshold = criteria.min_score if min_score is None else min_score
            total, jobs = _scored_page(db, criteria, threshold, sources, page, page_size)
        else:
            where, params = build_where(q, location, remote, sources)
            total = int(db.scalar("SELECT COUNT(*) FROM jobs j" + where, params) or 0)
            sql = (_SELECT.format(top="", extra="") + where + _ORDER
                   + " OFFSET ? ROWS FETCH NEXT ? ROWS ONLY")
            jobs = db.all(sql, params + [(page - 1) * page_size, page_size])

    for job in jobs:
        job["is_remote"] = bool(job["is_remote"])
    return json_response({
        "count": len(jobs),
        "total": total,
        "page": page,
        "pageSize": page_size,
        "jobs": jobs,
    })


@bp.route(route="jobs/{id}", methods=["GET"])
@handle_errors
def get_job(req: func.HttpRequest) -> func.HttpResponse:
    """One job with its full description and every source it was found on."""
    job_id = int_param(req.route_params.get("id"), "id", minimum=1)
    with dbmod.open_db() as db:
        job = db.one(_SELECT.format(top="", extra=", j.description") + " WHERE j.id = ?", (job_id,))
        if job is None:
            raise ApiError(404, f"Job {job_id} not found")
        job["sources"] = db.all(
            "SELECT source, url FROM job_sources WHERE job_id = ? ORDER BY fetched_at, id",
            (job_id,))
    job["is_remote"] = bool(job["is_remote"])
    return json_response(job)

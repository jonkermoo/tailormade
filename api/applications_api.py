"""/api/applications: the signed-in user's tracker board.

Shapes follow docs/api.md and frontend/src/trackerApi.js exactly:
    {id, status, notes, applied_at, updated_at, resume_version_id,
     job: {id, company, title}}
"""
import azure.functions as func

from shared import db as dbmod
from shared.auth import current_user_id
from shared.http import ApiError, handle_errors, int_param, json_response, read_json

bp = func.Blueprint()

STATUSES = ("saved", "applied", "interview", "offer", "rejected")
MAX_NOTES = 2000

_SELECT = """
SELECT a.id, a.status, a.notes, a.applied_at, a.updated_at, a.resume_version_id,
       j.id AS job_id, j.company AS job_company, j.title AS job_title
FROM applications a
JOIN jobs j ON j.id = a.job_id
"""


def _shape(row):
    return {
        "id": row["id"],
        "status": row["status"],
        "notes": row["notes"],
        "applied_at": row["applied_at"],
        "updated_at": row["updated_at"],
        "resume_version_id": row["resume_version_id"],
        "job": {"id": row["job_id"], "company": row["job_company"], "title": row["job_title"]},
    }


def _get_owned(db, app_id, user_id):
    row = db.one(_SELECT + " WHERE a.id = ? AND a.user_id = ?", (app_id, user_id))
    if row is None:
        raise ApiError(404, f"Application {app_id} not found")
    return _shape(row)


def _clean_changes(db, body, user_id):
    """Validated column -> value for a PATCH. Unknown fields are ignored."""
    changes = {}
    if "status" in body:
        status = body["status"]
        if status not in STATUSES:
            raise ApiError(400, "status must be one of: " + ", ".join(STATUSES))
        changes["status"] = status
    if "notes" in body:
        notes = body["notes"]
        if notes is not None and not isinstance(notes, str):
            raise ApiError(400, "notes must be text or null")
        notes = (notes or "").strip() or None
        if notes and len(notes) > MAX_NOTES:
            raise ApiError(400, f"notes must be at most {MAX_NOTES} characters")
        changes["notes"] = notes
    if "resume_version_id" in body:
        version_id = body["resume_version_id"]
        if version_id is not None:
            version_id = int_param(version_id, "resume_version_id", minimum=1)
            owned = db.scalar("SELECT id FROM resume_versions WHERE id = ? AND user_id = ?",
                              (version_id, user_id))
            if owned is None:
                raise ApiError(404, f"Resume version {version_id} not found")
        changes["resume_version_id"] = version_id
    if not changes:
        raise ApiError(400, "Nothing to update. Send status, notes or resume_version_id")
    return changes


@bp.route(route="applications", methods=["GET", "POST"])
@handle_errors
def applications(req: func.HttpRequest) -> func.HttpResponse:
    if req.method == "POST":
        body = read_json(req)
        job_id = int_param(body.get("job_id"), "job_id", minimum=1)
        if job_id is None:
            raise ApiError(400, "job_id is required")
        with dbmod.open_db() as db:
            user_id = current_user_id(req, db)
            if db.scalar("SELECT id FROM jobs WHERE id = ?", (job_id,)) is None:
                raise ApiError(404, f"Job {job_id} not found")
            try:
                new_id = db.scalar(
                    "INSERT INTO applications (user_id, job_id) OUTPUT INSERTED.id VALUES (?, ?)",
                    (user_id, job_id))
            except Exception as exc:
                if dbmod.is_unique_violation(exc):
                    raise ApiError(409, "This job is already on your board")
                raise
            created = _get_owned(db, int(new_id), user_id)
        return json_response(created, 201)

    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        rows = db.all(_SELECT + " WHERE a.user_id = ? ORDER BY a.updated_at DESC, a.id DESC",
                      (user_id,))
    return json_response({"applications": [_shape(r) for r in rows]})


@bp.route(route="applications/{id}", methods=["GET", "PATCH", "PUT", "DELETE"])
@handle_errors
def application_by_id(req: func.HttpRequest) -> func.HttpResponse:
    app_id = int_param(req.route_params.get("id"), "id", minimum=1)

    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)

        if req.method == "GET":
            return json_response(_get_owned(db, app_id, user_id))

        if req.method == "DELETE":
            _get_owned(db, app_id, user_id)
            # Tailored versions stay in history, just unlinked from the card
            db.execute("UPDATE resume_versions SET application_id = NULL "
                       "WHERE application_id = ? AND user_id = ?", (app_id, user_id))
            db.execute("DELETE FROM applications WHERE id = ? AND user_id = ?",
                       (app_id, user_id))
            return json_response({"deleted": app_id})

        changes = _clean_changes(db, read_json(req), user_id)
        _get_owned(db, app_id, user_id)
        assignments = [f"{column} = ?" for column in changes]  # names from _clean_changes only
        params = list(changes.values())
        if changes.get("status") == "applied":
            # Moving to "applied" fills in applied_at the first time
            assignments.append("applied_at = COALESCE(applied_at, SYSUTCDATETIME())")
        assignments.append("updated_at = SYSUTCDATETIME()")
        db.execute(f"UPDATE applications SET {', '.join(assignments)} "
                   "WHERE id = ? AND user_id = ?", params + [app_id, user_id])
        return json_response(_get_owned(db, app_id, user_id))

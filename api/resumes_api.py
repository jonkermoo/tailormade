"""/api/resumes: the signed-in user's named resumes (the My resumes dashboard).

GET    /api/resumes                 list, Main first, newest edits next
POST   /api/resumes                 {title?, profile?, source?, fromId?, jobId?}
GET    /api/resumes/{id}            one resume with its sections
PATCH  /api/resumes/{id}            {title?, profile?, isMain: true}
DELETE /api/resumes/{id}
POST   /api/resumes/{id}/pdf        render the PDF now -> {pdfUrl}
GET    /api/resumes/{id}/original   the uploaded file -> {url, filename}
POST   /api/resumes/{id}/suggest    {jobId?, ask?} -> {suggestions, list} (saved AI suggestions)
PATCH  /api/resumes/{id}/suggestions/{listId}   {itemId, status}  open | kept | dismissed
DELETE /api/resumes/{id}/suggestions/{listId}

The app never rewrites an uploaded resume: AI fix and "Tailor for a job"
save a list of suggested rewrites on the resume (resumes.suggestions_json)
that the user copies into their own file.

The Main resume (resumes.is_base) is the one the Tailor button and
/api/profile use, so saving it also updates users.profile_json and the
plain-text copy in resumes.content.

Uploads go through POST /api/profile/upload first (reads the file into
sections without saving); the app then creates a resume here with
source "upload".
"""
import json
import logging
import time
import uuid
from datetime import datetime, timezone

import azure.functions as func

from shared import blob, llm, resume_profile, resume_suggest, tailoring
from shared import db as dbmod
from shared.auth import current_user_id
from shared.http import ApiError, handle_errors, int_param, json_response, read_json

log = logging.getLogger(__name__)
bp = func.Blueprint()

SOURCES = ("upload", "form", "tailored")
MAX_TITLE = 120
MAX_RESUMES = 30
MAX_TEXT_CHARS = 20000
RETRY_IF_UNDER_SECONDS = 18
MAX_LISTS = 20
ITEM_STATUSES = ("open", "kept", "dismissed")

_SELECT = """
SELECT r.id, r.title, r.source, r.is_base, r.job_id, r.profile_json, r.suggestions_json,
       r.created_at, r.updated_at,
       j.company AS job_company, j.title AS job_title
FROM resumes r
LEFT JOIN jobs j ON j.id = r.job_id
"""


def _profile(raw):
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _lists(row):
    try:
        data = json.loads(row.get("suggestions_json") or "[]")
    except ValueError:
        return []
    return [x for x in data if isinstance(x, dict)] if isinstance(data, list) else []


def _list_summary(lst):
    items = lst.get("items") or []
    return {"id": lst.get("id"), "job": lst.get("job"), "createdAt": lst.get("createdAt"),
            "count": len(items), "open": sum(1 for i in items if i.get("status") == "open")}


def _shape(row, full=False):
    profile = _profile(row.get("profile_json"))
    upload = profile.get("upload") if isinstance(profile.get("upload"), dict) else None
    out = {
        "id": row["id"],
        "title": row["title"],
        "source": row["source"] or "form",
        "isMain": bool(row["is_base"]),
        "job": ({"id": row["job_id"], "company": row["job_company"], "title": row["job_title"]}
                if row.get("job_id") else None),
        "upload": {"filename": upload.get("filename"), "uploaded_at": upload.get("uploaded_at")}
                  if upload else None,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    lists = _lists(row)
    if full:
        out["profile"] = profile
        out["suggestionLists"] = lists
    else:
        out["suggestionLists"] = [_list_summary(x) for x in lists]
    return out


def _title(value, default=None):
    if value is None:
        if default is None:
            raise ApiError(400, "title is required")
        value = default
    if not isinstance(value, str) or not value.strip():
        raise ApiError(400, "title must be some text")
    return " ".join(value.split())[:MAX_TITLE]


def _clean_profile(value):
    if not isinstance(value, dict):
        raise ApiError(400, "profile must be a JSON object")
    return resume_profile.normalize(value)


def _text(profile):
    return resume_profile.profile_to_text(profile)[:MAX_TEXT_CHARS]


def _owned(db, user_id, resume_id):
    row = db.one(_SELECT + " WHERE r.id = ? AND r.user_id = ?", (resume_id, user_id))
    if row is None:
        raise ApiError(404, f"Resume {resume_id} not found")
    return row


def _sync_main(db, user_id, profile):
    """The Tailor button and /api/profile read the Main resume from users.profile_json."""
    db.execute("UPDATE users SET profile_json = ? WHERE id = ?",
               (json.dumps(profile) if profile else None, user_id))


def _resume_id(req):
    return int_param(req.route_params.get("id"), "id", minimum=1)


@bp.route(route="resumes", methods=["GET", "POST"])
@handle_errors
def resumes(req: func.HttpRequest) -> func.HttpResponse:
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        if req.method == "GET":
            rows = db.all(_SELECT + " WHERE r.user_id = ? ORDER BY r.is_base DESC, r.updated_at DESC",
                          (user_id,))
            return json_response({"resumes": [_shape(r) for r in rows]})

        body = read_json(req)
        count = db.scalar("SELECT COUNT(*) FROM resumes WHERE user_id = ?", (user_id,)) or 0
        if count >= MAX_RESUMES:
            raise ApiError(400, f"You can keep up to {MAX_RESUMES} resumes. Delete one first.")

        job_id = int_param(body.get("jobId") or body.get("job_id"), "jobId", minimum=1)
        job = None
        if job_id is not None:
            job = db.one("SELECT id, company, title FROM jobs WHERE id = ?", (job_id,))
            if job is None:
                raise ApiError(404, f"Job {job_id} not found")

        from_id = int_param(body.get("fromId") or body.get("from_id"), "fromId", minimum=1)
        if from_id is not None:
            source_row = _owned(db, user_id, from_id)
            profile = _profile(source_row["profile_json"])
            upload = profile.get("upload") if isinstance(profile.get("upload"), dict) else None
            profile = resume_profile.normalize(profile)
            if upload:
                # A copy of an uploaded resume points at the same original file;
                # the file is never changed, so sharing it is safe
                profile["upload"] = upload
                source = "upload"
            else:
                source = "tailored" if job else "form"
            default_title = f"{job['company']} resume" if job else f"{source_row['title']} (copy)"
        else:
            profile = _clean_profile(body.get("profile") or {})
            source = body.get("source") or ("tailored" if job else "form")
            if source not in SOURCES:
                raise ApiError(400, "source must be one of: " + ", ".join(SOURCES))
            if source == "upload" and not isinstance(profile.get("upload"), dict):
                source = "form"
            default_title = "Untitled resume"
        title = _title(body.get("title"), default_title)
        is_main = 1 if count == 0 else 0

        new_id = int(db.scalar(
            "INSERT INTO resumes (user_id, title, content, is_base, profile_json, source, job_id) "
            "OUTPUT INSERTED.id VALUES (?, ?, ?, ?, ?, ?, ?)",
            (user_id, title, _text(profile), is_main, json.dumps(profile), source, job_id)))
        if is_main:
            _sync_main(db, user_id, profile)
        row = _owned(db, user_id, new_id)
    return json_response(_shape(row, full=True), 201)


@bp.route(route="resumes/{id}", methods=["GET", "PATCH", "PUT", "DELETE"])
@handle_errors
def resume(req: func.HttpRequest) -> func.HttpResponse:
    resume_id = _resume_id(req)
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        row = _owned(db, user_id, resume_id)

        if req.method == "GET":
            return json_response(_shape(row, full=True))

        if req.method == "DELETE":
            # Tailored versions keep their history, unlinked from this resume
            db.execute("UPDATE resume_versions SET resume_id = NULL WHERE resume_id = ? AND user_id = ?",
                       (resume_id, user_id))
            db.execute("DELETE FROM resumes WHERE id = ? AND user_id = ?", (resume_id, user_id))
            if row["is_base"]:
                # Promote the most recently edited one, so there is always a Main
                nxt = db.one("SELECT TOP 1 id, profile_json FROM resumes WHERE user_id = ? "
                             "ORDER BY updated_at DESC", (user_id,))
                if nxt:
                    db.execute("UPDATE resumes SET is_base = 1 WHERE id = ?", (nxt["id"],))
                _sync_main(db, user_id, _profile(nxt and nxt["profile_json"]) or None)
            return json_response({"deleted": resume_id})

        body = read_json(req)
        sets, params = [], []
        if "title" in body:
            sets.append("title = ?")
            params.append(_title(body["title"]))
        profile = None
        if "profile" in body:
            profile = _clean_profile(body["profile"])
            old = _profile(row["profile_json"])
            if "upload" in old and "upload" not in profile:
                profile["upload"] = old["upload"]  # keep the link to the original file
            sets += ["profile_json = ?", "content = ?"]
            params += [json.dumps(profile), _text(profile)]
        make_main = body.get("isMain") is True and not row["is_base"]
        if not sets and not make_main:
            raise ApiError(400, "Nothing to update. Send title, profile or isMain: true")

        if make_main:
            db.execute("UPDATE resumes SET is_base = 0 WHERE user_id = ? AND is_base = 1", (user_id,))
            sets.append("is_base = 1")
        sets.append("updated_at = SYSUTCDATETIME()")
        db.execute(f"UPDATE resumes SET {', '.join(sets)} WHERE id = ? AND user_id = ?",
                   (*params, resume_id, user_id))
        if row["is_base"] or make_main:
            _sync_main(db, user_id, profile if profile is not None else _profile(row["profile_json"]))
        row = _owned(db, user_id, resume_id)
    return json_response(_shape(row, full=True))


@bp.route(route="resumes/{id}/pdf", methods=["POST"])
@handle_errors
def resume_pdf(req: func.HttpRequest) -> func.HttpResponse:
    resume_id = _resume_id(req)
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        row = _owned(db, user_id, resume_id)
        name = db.scalar("SELECT display_name FROM users WHERE id = ?", (user_id,))
    profile = _profile(row["profile_json"])
    if not resume_profile.has_content(profile):
        raise ApiError(400, "This resume is empty. Add a job, project or skills first.")
    as_is = {"summary": "", "skills": [], "missing_skills": [],
             "experience": profile.get("experience") or [], "projects": profile.get("projects") or []}
    try:
        pdf = tailoring.render_pdf(tailoring.template_context(as_is, profile, name))
        blob_path = f"{user_id}/resumes/{resume_id}.pdf"
        blob.upload_pdf(blob_path, pdf)
        url = blob.pdf_url(blob_path)
    except Exception:
        log.exception("PDF failed for resume %s", resume_id)
        raise ApiError(502, "We couldn't make the PDF. Try again in a minute.")
    return json_response({"pdfUrl": url})


@bp.route(route="resumes/{id}/original", methods=["GET"])
@handle_errors
def resume_original(req: func.HttpRequest) -> func.HttpResponse:
    resume_id = _resume_id(req)
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        row = _owned(db, user_id, resume_id)
    upload = _profile(row["profile_json"]).get("upload")
    if not isinstance(upload, dict) or not upload.get("blob_path"):
        raise ApiError(404, "This resume wasn't uploaded as a file")
    # The path is always under the user's own folder; never sign anything else
    if not str(upload["blob_path"]).startswith(f"{user_id}/"):
        raise ApiError(404, "This resume wasn't uploaded as a file")
    try:
        url = blob.pdf_url(upload["blob_path"])
    except Exception:
        log.exception("Could not sign the original upload for resume %s", resume_id)
        raise ApiError(502, "We couldn't open the original file. Try again in a minute.")
    return json_response({"url": url, "filename": upload.get("filename")})


@bp.route(route="resumes/{id}/suggest", methods=["POST"])
@handle_errors
def resume_suggestions(req: func.HttpRequest) -> func.HttpResponse:
    resume_id = _resume_id(req)
    body = read_json(req) if req.get_body() else {}
    system, template = resume_suggest.load_prompts()
    llm.settings()  # 503 now if the model isn't configured
    job_id = int_param(body.get("jobId") or body.get("job_id"), "jobId", minimum=1)
    ask = body.get("ask")
    if ask is not None and not isinstance(ask, str):
        raise ApiError(400, "ask must be text")

    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        row = _owned(db, user_id, resume_id)
        if job_id is None:
            job_id = row["job_id"]  # a tailored copy remembers its job
        job = None
        if job_id is not None:
            job = db.one("SELECT id, company, title, description FROM jobs WHERE id = ?", (job_id,))
            if job is None:
                raise ApiError(404, f"Job {job_id} not found")

    profile = resume_profile.normalize(_profile(row["profile_json"]))
    if not resume_suggest.lines_of(profile):
        raise ApiError(400, "Add some bullet points to your jobs or projects first.")
    message = resume_suggest.build_user_message(template, profile, job, ask)

    started = time.monotonic()
    for attempt in (1, 2):
        reply = llm.chat_json(system, message, temperature=0.3)
        suggestions = resume_suggest.parse_reply(reply, profile, job)
        if suggestions is not None:
            saved = _save_list(user_id, resume_id, job, ask, suggestions) if suggestions else None
            return json_response({"suggestions": suggestions, "jobId": job_id, "list": saved})
        log.warning("Suggest reply was not valid JSON (attempt %d)", attempt)
        if time.monotonic() - started > RETRY_IF_UNDER_SECONDS:
            break
    raise ApiError(502, "The AI model sent back a reply we couldn't use. Please try again.")


def _save_list(user_id, resume_id, job, ask, suggestions):
    """Keep the suggestions on the resume, newest list first."""
    lst = {
        "id": uuid.uuid4().hex[:12],
        "job": {"id": job["id"], "company": job["company"], "title": job["title"]} if job else None,
        "ask": (ask or "").strip()[:300] or None,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "items": [{**s, "status": "open"} for s in suggestions],
    }
    with dbmod.open_db() as db:
        row = _owned(db, user_id, resume_id)
        lists = ([lst] + _lists(row))[:MAX_LISTS]
        db.execute("UPDATE resumes SET suggestions_json = ? WHERE id = ? AND user_id = ?",
                   (json.dumps(lists), resume_id, user_id))
    return lst


@bp.route(route="resumes/{id}/suggestions/{listId}", methods=["PATCH", "DELETE"])
@handle_errors
def suggestion_list(req: func.HttpRequest) -> func.HttpResponse:
    """Mark one suggestion kept / dismissed / open, or delete a whole list."""
    resume_id = _resume_id(req)
    list_id = (req.route_params.get("listId") or "").strip()
    body = read_json(req) if req.method == "PATCH" else {}
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        row = _owned(db, user_id, resume_id)
        lists = _lists(row)
        lst = next((x for x in lists if x.get("id") == list_id), None)
        if lst is None:
            raise ApiError(404, "That suggestion list wasn't found")
        if req.method == "DELETE":
            lists = [x for x in lists if x is not lst]
        else:
            status = body.get("status")
            if status not in ITEM_STATUSES:
                raise ApiError(400, "status must be one of: " + ", ".join(ITEM_STATUSES))
            item = next((i for i in lst.get("items") or [] if i.get("id") == body.get("itemId")), None)
            if item is None:
                raise ApiError(404, "That suggestion wasn't found")
            item["status"] = status
        db.execute("UPDATE resumes SET suggestions_json = ? WHERE id = ? AND user_id = ?",
                   (json.dumps(lists), resume_id, user_id))
    if req.method == "DELETE":
        return json_response({"deleted": list_id})
    return json_response(lst)

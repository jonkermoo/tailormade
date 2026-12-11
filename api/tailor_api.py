"""Resume tailoring.

POST /api/tailor              {jobId, applicationId?}
POST /api/tailor/{jobId}      {applicationId?}   (same thing, older path in docs)
GET/PUT /api/profile          the base resume the tailor starts from
POST /api/profile/upload      a PDF or Word resume -> the form's sections (not saved yet)
GET /api/resume-versions/{id} one tailored version, with a fresh PDF link

Order inside POST /api/tailor, chosen so tailored text always comes back:
1. read the job, the base resume and the card (short DB session)
2. call the model with Joshua's prompt; check the JSON, retry once, else 502
3. save a resume_versions row (and link it to the card); commit
4. render the PDF and upload it; if that fails, log it and return pdfUrl null
"""
import json
import logging
import time
from datetime import datetime, timezone

import azure.functions as func

from shared import blob, llm, resume_files, resume_profile, tailoring
from shared import db as dbmod
from shared.auth import current_user_id
from shared.http import ApiError, handle_errors, int_param, json_response, read_json

log = logging.getLogger(__name__)
bp = func.Blueprint()

# SWA ends a request at 45 s; only retry a bad model reply if there is time
RETRY_IF_UNDER_SECONDS = 18
MAX_RESUME_CHARS = 20000


def _load_profile(raw):
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _base_resume(db, user_id):
    """(resume_id, resume_text, profile dict, display_name). 400 if there is no resume."""
    user = db.one("SELECT display_name, profile_json FROM users WHERE id = ?", (user_id,))
    profile = _load_profile(user and user.get("profile_json"))
    resume = db.one("SELECT id, content FROM resumes WHERE user_id = ? AND is_base = 1",
                    (user_id,))
    if resume and (resume.get("content") or "").strip():
        text = resume["content"]
    elif profile:
        text = json.dumps(profile, indent=2)
    else:
        raise ApiError(400, "Add your base resume first (PUT /api/profile)")
    return (resume["id"] if resume else None), text, profile, (user or {}).get("display_name")


def _ask_model(system, user_msg):
    started = time.monotonic()
    for attempt in (1, 2):
        reply = llm.chat_json(system, user_msg)
        tailored = tailoring.parse_reply(reply)
        if tailored is not None:
            return tailored
        log.warning("Tailor reply was not valid JSON (attempt %d)", attempt)
        if time.monotonic() - started > RETRY_IF_UNDER_SECONDS:
            break
    raise ApiError(502, "The AI model sent back a reply we couldn't use. Please try again.")


def _attach_pdf(user_id, version_id, context):
    """Render, upload and record the PDF. Returns a link, or None if any step fails."""
    try:
        pdf = tailoring.render_pdf(context)
        blob_path = f"{user_id}/{version_id}.pdf"
        blob.upload_pdf(blob_path, pdf)
        with dbmod.open_db() as db:
            db.execute("UPDATE resume_versions SET blob_path = ? WHERE id = ? AND user_id = ?",
                       (blob_path, version_id, user_id))
        return blob.pdf_url(blob_path)
    except Exception:
        log.exception("Tailored PDF failed for resume version %s; returning text only", version_id)
        return None


@bp.route(route="tailor/{jobId?}", methods=["POST"])
@handle_errors
def tailor(req: func.HttpRequest) -> func.HttpResponse:
    try:
        body = req.get_json() if req.get_body() else {}
    except ValueError:
        raise ApiError(400, "Request body must be JSON")
    if not isinstance(body, dict):
        raise ApiError(400, "Request body must be a JSON object")
    job_id = int_param(req.route_params.get("jobId") or body.get("jobId") or body.get("job_id"),
                       "jobId", minimum=1)
    if job_id is None:
        raise ApiError(400, "jobId is required")
    application_id = int_param(body.get("applicationId") or body.get("application_id"),
                               "applicationId", minimum=1)
    system, user_template = tailoring.load_prompts()
    llm.settings()  # 503 now if the model isn't configured, before any work

    # 1. Everything the prompt needs, in one short DB session
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        job = db.one("SELECT id, company, title, description FROM jobs WHERE id = ?", (job_id,))
        if job is None:
            raise ApiError(404, f"Job {job_id} not found")
        if application_id is not None:
            owned = db.scalar("SELECT id FROM applications WHERE id = ? AND user_id = ? AND job_id = ?",
                              (application_id, user_id, job_id))
            if owned is None:
                raise ApiError(404, f"Application {application_id} not found for job {job_id}")
        else:
            # Job already on the board: link the new version to that card
            application_id = db.scalar(
                "SELECT id FROM applications WHERE user_id = ? AND job_id = ?", (user_id, job_id))
        resume_id, resume_text, profile, display_name = _base_resume(db, user_id)

    resume_text = resume_text[:MAX_RESUME_CHARS]

    # 2. The model
    tailored = _ask_model(system, tailoring.build_user_message(user_template, resume_text, job))
    tailored = tailoring.drop_invented_roles(tailored, resume_text)
    text = tailoring.as_text(tailored)

    # 3. Save the version first, so the text is kept even if the PDF fails
    with dbmod.open_db() as db:
        version_id = int(db.scalar(
            "INSERT INTO resume_versions (user_id, job_id, application_id, resume_id, blob_path, "
            "match_score, missing_skills, tailored_text) OUTPUT INSERTED.id "
            "VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)",
            (user_id, job_id, application_id, resume_id,
             ",".join(tailored["missing_skills"])[:1000] or None, json.dumps(tailored))))
        if application_id is not None:
            db.execute("UPDATE applications SET resume_version_id = ?, updated_at = SYSUTCDATETIME() "
                       "WHERE id = ? AND user_id = ?", (version_id, application_id, user_id))

    # 4. PDF, best effort
    context = tailoring.template_context(tailored, profile, display_name)
    pdf_url = _attach_pdf(user_id, version_id, context)

    return json_response({
        # summary, skills, experience, missing_skills at the top level (what the
        # frontend reads); the explicit keys below win on any name clash
        **tailored,
        "versionId": version_id,
        "jobId": job_id,
        "applicationId": application_id,
        "text": text,
        "pdfUrl": pdf_url,
        "missingSkills": tailored["missing_skills"],
        "tailored": tailored,
    }, 201)


@bp.route(route="resume-versions/{id}", methods=["GET"])
@handle_errors
def resume_version(req: func.HttpRequest) -> func.HttpResponse:
    version_id = int_param(req.route_params.get("id"), "id", minimum=1)
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        row = db.one(
            "SELECT id, job_id, application_id, blob_path, missing_skills, tailored_text, created_at "
            "FROM resume_versions WHERE id = ? AND user_id = ?", (version_id, user_id))
    if row is None:
        raise ApiError(404, f"Resume version {version_id} not found")
    tailored = tailoring.parse_reply(row["tailored_text"]) if row["tailored_text"] else None
    try:
        pdf_url = blob.pdf_url(row["blob_path"])
    except Exception:
        log.exception("Could not sign a PDF link for resume version %s", version_id)
        pdf_url = None
    return json_response({
        "versionId": row["id"],
        "jobId": row["job_id"],
        "applicationId": row["application_id"],
        "text": tailoring.as_text(tailored) if tailored else (row["tailored_text"] or ""),
        "pdfUrl": pdf_url,
        "missingSkills": [s for s in (row["missing_skills"] or "").split(",") if s],
        "tailored": tailored,
        "created_at": row["created_at"],
    })


@bp.route(route="profile", methods=["GET", "PUT"])
@handle_errors
def profile(req: func.HttpRequest) -> func.HttpResponse:
    """The base resume: sections in users.profile_json, a plain-text copy in resumes.content.

    Saving a profile with experience, projects or skills rewrites the text copy
    from it (unless the request also sends "resume" text, which wins).
    """
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        if req.method == "PUT":
            body = read_json(req)
            generated = None
            if "profile" in body:
                if body["profile"] is not None and not isinstance(body["profile"], dict):
                    raise ApiError(400, "profile must be a JSON object or null")
                saved = resume_profile.normalize(body["profile"]) if body["profile"] else None
                db.execute("UPDATE users SET profile_json = ? WHERE id = ?",
                           (json.dumps(saved) if saved else None, user_id))
                # The Main resume on the My resumes page shows the same sections
                db.execute("UPDATE resumes SET profile_json = ?, updated_at = SYSUTCDATETIME() "
                           "WHERE user_id = ? AND is_base = 1",
                           (json.dumps(saved) if saved else None, user_id))
                # The form (or an upload) is the resume now: keep the plain-text
                # copy the tailor reads in step with it
                if saved and resume_profile.has_content(saved) and "resume" not in body:
                    generated = resume_profile.profile_to_text(saved)[:MAX_RESUME_CHARS]
            if "resume" in body or generated:
                content = generated or body["resume"]
                if not isinstance(content, str) or not content.strip():
                    raise ApiError(400, "resume must be the resume text")
                if len(content) > MAX_RESUME_CHARS:
                    raise ApiError(400, f"resume must be at most {MAX_RESUME_CHARS} characters")
                changed = db.execute(
                    "UPDATE resumes SET content = ?, updated_at = SYSUTCDATETIME() "
                    "WHERE user_id = ? AND is_base = 1", (content, user_id))
                if not changed:
                    db.execute("INSERT INTO resumes (user_id, content, is_base) VALUES (?, ?, 1)",
                               (user_id, content))
            if "profile" not in body and "resume" not in body:
                raise ApiError(400, "Send resume (text) and/or profile (object)")

        user = db.one("SELECT profile_json FROM users WHERE id = ?", (user_id,))
        resume = db.one("SELECT id, title, content, updated_at FROM resumes "
                        "WHERE user_id = ? AND is_base = 1", (user_id,))
    return json_response({
        "profile": _load_profile(user and user.get("profile_json")),
        "resume": resume,
    })


UPLOAD_RETRY_IF_UNDER_SECONDS = 15


def _keep_upload(user_id, kind, data, filename):
    """Save the original file in the private resumes container. Best effort."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    blob_path = f"{user_id}/uploads/{stamp}.{kind}"
    try:
        blob.upload_file(blob_path, data, resume_files.CONTENT_TYPES[kind])
    except Exception:
        log.exception("Could not store the uploaded resume for user %s", user_id)
        return None
    return {"blob_path": blob_path, "filename": filename,
            "uploaded_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")}


def _only_what_the_file_says(profile, text):
    """Guardrail: drop jobs and projects whose name isn't in the file's text."""
    haystack = text.lower()
    profile["experience"] = [r for r in profile["experience"]
                             if not r["company"] or r["company"].lower() in haystack]
    profile["projects"] = [p for p in profile["projects"] if p["name"].lower() in haystack]
    return profile


@bp.route(route="profile/upload", methods=["POST"])
@handle_errors
def profile_upload(req: func.HttpRequest) -> func.HttpResponse:
    """Read an uploaded resume into the My resume form's sections.

    Body: the raw PDF or .docx bytes. Query: filename (shown back, optional).
    Nothing is saved to the database here: the user checks the form, then
    saves it with PUT /api/profile.
    """
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
    data = req.get_body() or b""
    kind, text = resume_files.read_upload(data)
    system, user_template = resume_profile.load_extract_prompts()
    llm.settings()  # 503 now if the model isn't configured

    filename = (req.params.get("filename") or "").strip()[:120] or f"resume.{kind}"
    upload = _keep_upload(user_id, kind, data, filename)

    started = time.monotonic()
    profile = None
    for attempt in (1, 2):
        reply = llm.chat_json(system, user_template.replace("{resume_text}", text),
                              max_tokens=2500, temperature=0)
        profile = resume_profile.parse_extraction(reply)
        if profile is not None:
            break
        log.warning("Resume extraction reply was not valid JSON (attempt %d)", attempt)
        if time.monotonic() - started > UPLOAD_RETRY_IF_UNDER_SECONDS:
            break
    if profile is None:
        raise ApiError(502, "We couldn't read the sections of that resume. Try again, "
                            "or fill in the form.")
    profile = _only_what_the_file_says(profile, text)
    if upload:
        profile["upload"] = upload
    return json_response({"profile": profile, "upload": upload, "kind": kind})

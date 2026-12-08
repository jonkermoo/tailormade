import json
from pathlib import Path

import pytest

import tailor_api
from shared import blob, llm, tailoring
from tests.conftest import body_of, make_request

PROMPT_MD = """# test prompt
```text
SYSTEM {json braces}
```
```text
JOB {job_title} at {company}
{job_description}
RESUME
{resume}
```
"""
TEMPLATE = "<html><body><h1>{{ contact.name }}</h1><p>{{ summary }}</p></body></html>"
RESUME = "Sam Rivera\nIT Student Assistant, University of Maryland\nData Intern, Greenway Foods"
GOOD = {
    "summary": "Developer with Python and SQL.",
    "skills": ["Python", "SQL"],
    "experience": [
        {"title": "Data Intern", "company": "Greenway Foods", "dates": "2024",
         "bullets": ["Wrote SQL reports"]},
        {"title": "CTO", "company": "Made Up Inc", "dates": "2020", "bullets": ["Invented"]},
    ],
    "missing_skills": ["Docker", "Kubernetes"],
}


@pytest.fixture
def tailor_env(tmp_path, monkeypatch, fake_db):
    (tmp_path / "prompt.md").write_text(PROMPT_MD)
    (tmp_path / "template.html").write_text(TEMPLATE)
    monkeypatch.setattr(tailoring, "TAILOR_DIR", tmp_path)
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://x.openai.azure.com/")
    monkeypatch.setenv("AZURE_OPENAI_KEY", "test-key")
    monkeypatch.setenv("AZURE_OPENAI_DEPLOYMENT", "gpt-4o-mini")
    replies = [json.dumps(GOOD)]
    sent = []

    def fake_chat(system, user):
        sent.append((system, user))
        return replies.pop(0) if len(replies) > 1 else replies[0]

    monkeypatch.setattr(llm, "chat_json", fake_chat)
    uploads = []
    monkeypatch.setattr(blob, "upload_pdf", lambda path, data: uploads.append((path, data)))
    monkeypatch.setattr(blob, "pdf_url", lambda path: f"https://blob/{path}?sas" if path else None)

    fake_db.on("FROM jobs WHERE id = ?", {"id": 3, "company": "Acme", "title": "Backend Engineer",
                                          "description": "<p>Python &amp; Docker</p>"})
    fake_db.on("FROM applications WHERE user_id = ? AND job_id = ?", 12)
    fake_db.on("SELECT display_name, profile_json FROM users",
               {"display_name": "sam", "profile_json": json.dumps({"name": "Sam Rivera"})})
    fake_db.on("FROM resumes WHERE user_id = ? AND is_base = 1", {"id": 2, "content": RESUME})
    fake_db.on("INSERT INTO resume_versions", 55)
    fake_db.on("UPDATE applications SET resume_version_id", 1)
    fake_db.on("UPDATE resume_versions SET blob_path", 1)
    return {"replies": replies, "sent": sent, "uploads": uploads, "db": fake_db}


def post(body=None, job_id=None):
    route = {"jobId": str(job_id)} if job_id else {}
    return tailor_api.tailor(make_request("POST", body=body if body is not None else {},
                                          route_params=route))


def test_happy_path(tailor_env):
    res = post({"jobId": 3})
    assert res.status_code == 201
    body = body_of(res)
    assert body["versionId"] == 55
    assert body["applicationId"] == 12          # found the card for this job
    assert body["pdfUrl"] == "https://blob/7/55.pdf?sas"
    assert body["missingSkills"] == ["Docker", "Kubernetes"]
    # Tailored fields at the top level too, for the frontend's normalizeTailor
    assert body["summary"] == GOOD["summary"]
    assert body["skills"] == ["Python", "SQL"]
    assert body["missing_skills"] == ["Docker", "Kubernetes"]
    assert body["experience"] == body["tailored"]["experience"]
    assert "Wrote SQL reports" in body["text"]
    # Guardrail removed the invented employer
    assert [r["company"] for r in body["tailored"]["experience"]] == ["Greenway Foods"]
    assert "Made Up Inc" not in body["text"]

    system, user = tailor_env["sent"][0]
    assert system == "SYSTEM {json braces}"
    assert "JOB Backend Engineer at Acme" in user
    assert "Python & Docker" in user and "<p>" not in user
    assert RESUME in user

    db = tailor_env["db"]
    params = db.sql_calls("INSERT INTO resume_versions")[0][2]
    assert params[:4] == (7, 3, 12, 2)
    assert params[4] == "Docker,Kubernetes"
    assert json.loads(params[5])["summary"] == GOOD["summary"]
    assert db.sql_calls("UPDATE applications SET resume_version_id")[0][2] == (55, 12, 7)
    assert db.sql_calls("SET blob_path")[0][2] == ("7/55.pdf", 55, 7)
    assert tailor_env["uploads"][0][1].startswith(b"%PDF")


def test_job_id_in_route(tailor_env):
    assert post({}, job_id=3).status_code == 201


def test_pdf_failure_still_returns_text(tailor_env, monkeypatch):
    def broken(path, data):
        raise RuntimeError("blob down")

    monkeypatch.setattr(blob, "upload_pdf", broken)
    res = post({"jobId": 3})
    body = body_of(res)
    assert res.status_code == 201
    assert body["pdfUrl"] is None
    assert body["text"] and body["versionId"] == 55
    assert not tailor_env["db"].sql_calls("SET blob_path")


def test_bad_json_retries_once(tailor_env):
    tailor_env["replies"][:] = ["not json", json.dumps(GOOD)]
    assert post({"jobId": 3}).status_code == 201
    assert len(tailor_env["sent"]) == 2


def test_bad_json_twice_is_502(tailor_env):
    tailor_env["replies"][:] = ['{"summary": 1}']
    res = post({"jobId": 3})
    assert res.status_code == 502
    assert not tailor_env["db"].sql_calls("INSERT INTO resume_versions")


def test_unknown_job_is_404(tailor_env):
    tailor_env["db"].rules.insert(0, ("FROM jobs WHERE id = ?", None))
    assert post({"jobId": 99}).status_code == 404


def test_someone_elses_application_is_404(tailor_env):
    tailor_env["db"].on("FROM applications WHERE id = ? AND user_id = ? AND job_id = ?", None)
    res = post({"jobId": 3, "applicationId": 40})
    assert res.status_code == 404
    assert tailor_env["db"].sql_calls("AND job_id = ?")[0][2] == (40, 7, 3)


def test_no_resume_is_400(tailor_env):
    db = tailor_env["db"]
    db.rules.insert(0, ("FROM resumes WHERE", None))
    db.rules.insert(0, ("SELECT display_name, profile_json", {"display_name": None, "profile_json": None}))
    res = post({"jobId": 3})
    assert res.status_code == 400
    assert "base resume" in body_of(res)["error"]


def test_profile_json_is_used_when_no_resume_text(tailor_env):
    db = tailor_env["db"]
    db.rules.insert(0, ("FROM resumes WHERE", None))
    profile = {"name": "Sam", "experience": [{"title": "Data Intern", "org": "Greenway Foods"}]}
    db.rules.insert(0, ("SELECT display_name, profile_json",
                        {"display_name": None, "profile_json": json.dumps(profile)}))
    res = post({"jobId": 3})
    assert res.status_code == 201
    assert '"org": "Greenway Foods"' in tailor_env["sent"][0][1]
    assert tailor_env["db"].sql_calls("INSERT INTO resume_versions")[0][2][3] is None


def test_model_not_configured_is_503(tailor_env, monkeypatch):
    monkeypatch.delenv("AZURE_OPENAI_KEY")
    assert post({"jobId": 3}).status_code == 503


def test_missing_job_id_is_400(tailor_env):
    assert post({}).status_code == 400


def test_resume_version_lookup(fake_db, monkeypatch):
    monkeypatch.setattr(blob, "pdf_url", lambda path: f"https://blob/{path}?sas" if path else None)
    fake_db.on("FROM resume_versions WHERE id = ? AND user_id = ?", {
        "id": 55, "job_id": 3, "application_id": 12, "blob_path": "7/55.pdf",
        "missing_skills": "Docker,Kubernetes", "tailored_text": json.dumps(GOOD),
        "created_at": None})
    body = body_of(tailor_api.resume_version(make_request(route_params={"id": "55"})))
    assert body["pdfUrl"] == "https://blob/7/55.pdf?sas"
    assert body["missingSkills"] == ["Docker", "Kubernetes"]
    assert body["text"].startswith("SUMMARY")


def test_profile_put_creates_base_resume(fake_db):
    fake_db.on("UPDATE resumes SET content", 0).on("INSERT INTO resumes", 1)
    fake_db.on("SELECT profile_json FROM users", {"profile_json": None})
    fake_db.on("FROM resumes WHERE user_id = ? AND is_base = 1",
               {"id": 1, "title": "Base resume", "content": "My resume", "updated_at": None})
    res = tailor_api.profile(make_request("PUT", body={"resume": "My resume"}))
    assert body_of(res)["resume"]["content"] == "My resume"
    assert fake_db.sql_calls("INSERT INTO resumes")[0][2] == (7, "My resume")


def test_profile_put_needs_something(fake_db):
    assert tailor_api.profile(make_request("PUT", body={})).status_code == 400

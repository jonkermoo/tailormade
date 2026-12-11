"""/api/resumes (My resumes dashboard) and the AI comments' pure steps."""
import json
from pathlib import Path

import pytest

import resumes_api
from shared import blob, llm, resume_suggest, tailoring
from tests.conftest import body_of, make_request

REAL_PROMPT = Path(__file__).resolve().parent.parent / "tailor" / "suggest.md"
PROFILE = {
    "name": "Sam Rivera", "email": "sam@terpmail.umd.edu", "phone": "", "location": "",
    "links": [], "education": [],
    "experience": [{"title": "Data Intern", "company": "Greenway Foods", "location": "",
                    "dates": "2024", "bullets": ["Worked on SQL queries", "Helped clean data"]}],
    "projects": [{"name": "TailorMade", "tech": "React", "dates": "", "bullets": ["Made a tracker"]}],
    "skills": {"languages": "Python", "frameworks": "", "tools": "", "libraries": ""},
}


def row(**over):
    base = {"id": 3, "title": "Main resume", "source": "upload", "is_base": 1, "job_id": None,
            "profile_json": json.dumps({**PROFILE, "upload": {"blob_path": "7/uploads/x.pdf",
                                                              "filename": "me.pdf",
                                                              "uploaded_at": "2026-12-01"}}),
            "created_at": "2026-12-01", "updated_at": "2026-12-02",
            "job_company": None, "job_title": None}
    base.update(over)
    return base


def call(handler, method, body=None, rid=None, url="/api/resumes"):
    route = {"id": str(rid)} if rid is not None else {}
    return handler(make_request(method, url, route_params=route, body=body))


# --- list and create ---------------------------------------------------------

def test_list_shapes_rows_without_sections(fake_db):
    fake_db.on("FROM resumes r", [row(), row(id=4, title="Stripe resume", source="tailored",
                                             is_base=0, job_id=9, job_company="Stripe",
                                             job_title="Backend Engineer", profile_json="{}")])
    data = body_of(call(resumes_api.resumes, "GET"))["resumes"]
    assert data[0]["isMain"] is True and data[0]["upload"]["filename"] == "me.pdf"
    assert "profile" not in data[0]
    assert data[1]["job"] == {"id": 9, "company": "Stripe", "title": "Backend Engineer"}
    assert data[1]["upload"] is None


def test_first_resume_becomes_main_and_syncs_profile(fake_db):
    fake_db.on("SELECT COUNT(*) FROM resumes", 0)
    fake_db.on("INSERT INTO resumes", 11)
    fake_db.on("UPDATE users SET profile_json", 1)
    fake_db.on("FROM resumes r", row(id=11, source="form"))
    res = call(resumes_api.resumes, "POST", {"title": "  My   resume ", "profile": PROFILE})
    assert res.status_code == 201
    _, sql, params = fake_db.sql_calls("INSERT INTO resumes")[0]
    assert params[1] == "My resume" and params[3] == 1 and params[5] == "form"
    assert "Greenway Foods" in params[2]  # the plain-text copy the tailor reads
    assert fake_db.sql_calls("UPDATE users SET profile_json")


def test_upload_source_needs_an_upload(fake_db):
    fake_db.on("SELECT COUNT(*) FROM resumes", 2)
    fake_db.on("INSERT INTO resumes", 12)
    fake_db.on("FROM resumes r", row(id=12, is_base=0))
    call(resumes_api.resumes, "POST", {"title": "x", "profile": PROFILE, "source": "upload"})
    params = fake_db.sql_calls("INSERT INTO resumes")[0][2]
    assert params[3] == 0 and params[5] == "form"
    assert not fake_db.sql_calls("UPDATE users SET profile_json")


def test_copy_of_an_upload_keeps_the_same_file(fake_db):
    fake_db.on("SELECT COUNT(*) FROM resumes", 1)
    fake_db.on("FROM jobs WHERE id", {"id": 9, "company": "Stripe", "title": "Backend"})
    fake_db.on("INSERT INTO resumes", 13)
    fake_db.on("FROM resumes r", row())
    call(resumes_api.resumes, "POST", {"fromId": 3, "jobId": 9})
    params = fake_db.sql_calls("INSERT INTO resumes")[0][2]
    assert params[1] == "Stripe resume" and params[5] == "upload" and params[6] == 9
    assert json.loads(params[4])["upload"]["blob_path"] == "7/uploads/x.pdf"


def test_copy_of_a_built_resume_is_a_tailored_copy(fake_db):
    fake_db.on("SELECT COUNT(*) FROM resumes", 1)
    fake_db.on("FROM jobs WHERE id", {"id": 9, "company": "Stripe", "title": "Backend"})
    fake_db.on("INSERT INTO resumes", 13)
    fake_db.on("FROM resumes r", row(source="form", profile_json=json.dumps(PROFILE)))
    call(resumes_api.resumes, "POST", {"fromId": 3, "jobId": 9})
    params = fake_db.sql_calls("INSERT INTO resumes")[0][2]
    assert params[5] == "tailored" and "upload" not in json.loads(params[4])


def test_create_refuses_past_the_limit(fake_db):
    fake_db.on("SELECT COUNT(*) FROM resumes", resumes_api.MAX_RESUMES)
    res = call(resumes_api.resumes, "POST", {"title": "x"})
    assert res.status_code == 400


def test_create_needs_a_real_title(fake_db):
    fake_db.on("SELECT COUNT(*) FROM resumes", 0)
    res = call(resumes_api.resumes, "POST", {"title": "   ", "profile": PROFILE})
    assert res.status_code == 400


# --- one resume ---------------------------------------------------------------

def test_other_users_resume_is_404(fake_db):
    fake_db.on("FROM resumes r", None)
    assert call(resumes_api.resume, "GET", rid=99).status_code == 404


def test_rename_only_touches_the_title(fake_db):
    fake_db.on("FROM resumes r", row(is_base=0))
    fake_db.on("UPDATE resumes SET", 1)
    res = call(resumes_api.resume, "PATCH", {"title": "Palantir resume"}, rid=3)
    assert res.status_code == 200
    sql = fake_db.sql_calls("UPDATE resumes SET")[0][1]
    assert "title = ?" in sql and "profile_json" not in sql
    assert not fake_db.sql_calls("UPDATE users SET profile_json")


def test_saving_main_keeps_the_upload_and_syncs(fake_db):
    fake_db.on("FROM resumes r", row())
    fake_db.on("UPDATE resumes SET", 1)
    fake_db.on("UPDATE users SET profile_json", 1)
    edited = {**PROFILE, "name": "Sam R."}
    call(resumes_api.resume, "PATCH", {"profile": edited}, rid=3)
    params = fake_db.sql_calls("UPDATE resumes SET")[0][2]
    saved = json.loads(params[0])
    assert saved["name"] == "Sam R." and saved["upload"]["filename"] == "me.pdf"
    assert json.loads(fake_db.sql_calls("UPDATE users SET profile_json")[0][2][0])["name"] == "Sam R."


def test_make_main_clears_the_old_main_first(fake_db):
    fake_db.on("FROM resumes r", row(is_base=0))
    fake_db.on("UPDATE resumes SET", 1)
    fake_db.on("UPDATE users SET profile_json", 1)
    call(resumes_api.resume, "PATCH", {"isMain": True}, rid=3)
    updates = fake_db.sql_calls("UPDATE resumes SET")
    assert "is_base = 0" in updates[0][1] and "is_base = 1" in updates[1][1]


def test_patch_with_nothing_is_400(fake_db):
    fake_db.on("FROM resumes r", row())
    assert call(resumes_api.resume, "PATCH", {}, rid=3).status_code == 400


def test_deleting_main_promotes_the_next(fake_db):
    fake_db.on("FROM resumes r", row())
    fake_db.on("UPDATE resume_versions SET resume_id = NULL", 0)
    fake_db.on("DELETE FROM resumes", 1)
    fake_db.on("SELECT TOP 1 id, profile_json FROM resumes", {"id": 5, "profile_json": json.dumps(PROFILE)})
    fake_db.on("UPDATE resumes SET is_base = 1", 1)
    fake_db.on("UPDATE users SET profile_json", 1)
    res = call(resumes_api.resume, "DELETE", rid=3)
    assert body_of(res) == {"deleted": 3}
    assert fake_db.sql_calls("UPDATE resumes SET is_base = 1")[0][2] == (5,)


def test_deleting_the_last_resume_clears_the_profile(fake_db):
    fake_db.on("FROM resumes r", row())
    fake_db.on("UPDATE resume_versions", 0)
    fake_db.on("DELETE FROM resumes", 1)
    fake_db.on("SELECT TOP 1 id, profile_json FROM resumes", None)
    fake_db.on("UPDATE users SET profile_json", 1)
    call(resumes_api.resume, "DELETE", rid=3)
    assert fake_db.sql_calls("UPDATE users SET profile_json")[0][2] == (None, 7)


# --- files --------------------------------------------------------------------

def test_pdf_renders_the_resume_as_is(fake_db, monkeypatch):
    fake_db.on("FROM resumes r", row())
    fake_db.on("SELECT display_name", "octocat")
    seen = {}
    monkeypatch.setattr(tailoring, "render_pdf", lambda ctx: seen.setdefault("ctx", ctx) and b"%PDF-")
    monkeypatch.setattr(blob, "upload_pdf", lambda path, data: seen.setdefault("path", path))
    monkeypatch.setattr(blob, "pdf_url", lambda path: f"https://blob/{path}?sas")
    res = call(resumes_api.resume_pdf, "POST", rid=3)
    assert body_of(res)["pdfUrl"] == "https://blob/7/resumes/3.pdf?sas"
    assert seen["ctx"]["experience"][0]["bullets"] == ["Worked on SQL queries", "Helped clean data"]


def test_original_signs_only_the_users_own_upload(fake_db, monkeypatch):
    monkeypatch.setattr(blob, "pdf_url", lambda path: f"https://blob/{path}?sas")
    fake_db.on("FROM resumes r", row())
    assert body_of(call(resumes_api.resume_original, "GET", rid=3)) == {
        "url": "https://blob/7/uploads/x.pdf?sas", "filename": "me.pdf"}


def test_original_refuses_someone_elses_path(fake_db, monkeypatch):
    monkeypatch.setattr(blob, "pdf_url", lambda path: "should not sign")
    fake_db.on("FROM resumes r", row(profile_json=json.dumps(
        {**PROFILE, "upload": {"blob_path": "8/uploads/x.pdf"}})))
    assert call(resumes_api.resume_original, "GET", rid=3).status_code == 404


# --- AI comments --------------------------------------------------------------

def test_real_prompt_loads():
    system, user = resume_suggest.load_prompts(REAL_PROMPT)
    assert "never invent" in system.lower()
    assert "{lines}" in user and "{job}" in user and "{ask}" in user


def test_lines_and_message_number_every_bullet():
    assert resume_suggest.lines_of(PROFILE) == {
        "e0.0": "Worked on SQL queries", "e0.1": "Helped clean data", "p0.0": "Made a tracker"}
    msg = resume_suggest.build_user_message("{lines}|{job}|{ask}", PROFILE,
                                            {"title": "SWE", "company": "Stripe",
                                             "description": "<p>APIs</p>"}, " shorter ")
    assert "[Experience: Data Intern, Greenway Foods]" in msg
    assert "e0.1: Helped clean data" in msg and "SWE at Stripe\nAPIs" in msg and msg.endswith("|shorter")


def test_parse_keeps_only_real_changed_lines():
    reply = json.dumps({"suggestions": [
        {"line": "e0.0", "text": "• Wrote SQL queries for [number] weekly reports", "why": "Verb"},
        {"line": "e0.0", "text": "duplicate", "why": ""},
        {"line": "e9.0", "text": "no such line", "why": ""},
        {"line": "e0.1", "text": "Helped clean data", "why": "unchanged"},
        {"line": "p0.0", "text": "", "why": "empty"},
        {"line": "p0.0", "text": "Built a tracker at Stripe", "why": "claims the company"},
    ]})
    out = resume_suggest.parse_reply(reply, PROFILE, {"company": "Stripe"})
    assert [s["id"] for s in out] == ["e0.0"]
    assert out[0] == {"id": "e0.0", "section": "experience", "entry": 0, "bullet": 0,
                      "from": "Worked on SQL queries",
                      "to": "Wrote SQL queries for [number] weekly reports", "why": "Verb"}


def test_parse_rejects_non_json():
    assert resume_suggest.parse_reply("sorry", PROFILE) is None
    assert resume_suggest.parse_reply('{"other": []}', PROFILE) is None


def test_suggest_uses_the_copys_job(fake_db, monkeypatch):
    monkeypatch.setattr(llm, "settings", lambda: ("e", "k", "d"))
    sent = {}

    def fake_chat(system, user, **kw):
        sent["user"] = user
        return json.dumps({"suggestions": [{"line": "p0.0", "text": "Built a React tracker",
                                            "why": "Name the tech"}]})

    monkeypatch.setattr(llm, "chat_json", fake_chat)
    fake_db.on("FROM resumes r", row(job_id=9, is_base=0))
    fake_db.on("FROM jobs WHERE id", {"id": 9, "company": "Stripe", "title": "Backend",
                                      "description": "Build APIs"})
    fake_db.on("UPDATE resumes SET suggestions_json", 1)
    data = body_of(call(resumes_api.resume_suggestions, "POST", {"ask": "punchier"}, rid=3))
    assert data["jobId"] == 9 and data["suggestions"][0]["to"] == "Built a React tracker"
    assert "Backend at Stripe" in sent["user"] and "punchier" in sent["user"]
    # Saved on the resume as a list tied to the job
    lst = data["list"]
    assert lst["job"] == {"id": 9, "company": "Stripe", "title": "Backend"} and lst["ask"] == "punchier"
    assert lst["items"][0]["status"] == "open" and lst["items"][0]["from"] == "Made a tracker"
    saved = json.loads(fake_db.sql_calls("UPDATE resumes SET suggestions_json")[0][2][0])
    assert saved[0]["id"] == lst["id"]


def test_suggest_needs_bullets(fake_db, monkeypatch):
    monkeypatch.setattr(llm, "settings", lambda: ("e", "k", "d"))
    fake_db.on("FROM resumes r", row(profile_json=json.dumps({"name": "x"})))
    assert call(resumes_api.resume_suggestions, "POST", {}, rid=3).status_code == 400


def test_suggest_gives_up_after_two_bad_replies(fake_db, monkeypatch):
    monkeypatch.setattr(llm, "settings", lambda: ("e", "k", "d"))
    calls = []
    monkeypatch.setattr(llm, "chat_json", lambda *a, **k: calls.append(1) or "not json")
    fake_db.on("FROM resumes r", row())
    assert call(resumes_api.resume_suggestions, "POST", {}, rid=3).status_code == 502
    assert len(calls) == 2


# --- saved suggestion lists --------------------------------------------------

LISTS = [{"id": "new1", "job": None, "ask": None, "createdAt": "2026-12-11T10:00:00Z",
          "items": [{"id": "s1", "from": "a", "to": "b", "why": "", "status": "open"},
                    {"id": "s2", "from": "c", "to": "d", "why": "", "status": "kept"}]},
         {"id": "old1", "job": {"id": 9, "company": "Stripe", "title": "Backend"}, "ask": None,
          "createdAt": "2026-12-10T10:00:00Z", "items": []}]


def lists_call(method, body=None, list_id="new1"):
    req = make_request(method, "/api/resumes/3/suggestions/x",
                       route_params={"id": "3", "listId": list_id}, body=body)
    return resumes_api.suggestion_list(req)


def test_list_summarises_saved_lists_and_detail_has_them_whole(fake_db):
    fake_db.on("FROM resumes r", [row(suggestions_json=json.dumps(LISTS))])
    card = body_of(call(resumes_api.resumes, "GET"))["resumes"][0]
    assert card["suggestionLists"][0] == {"id": "new1", "job": None, "createdAt": "2026-12-11T10:00:00Z",
                                          "count": 2, "open": 1}
    assert card["suggestionLists"][1]["job"]["company"] == "Stripe"
    fake_db.rules[-1] = ("FROM resumes r", row(suggestions_json=json.dumps(LISTS)))
    full = body_of(call(resumes_api.resume, "GET", rid=3))
    assert full["suggestionLists"][0]["items"][1]["status"] == "kept"


def test_bad_or_missing_suggestions_json_is_an_empty_list(fake_db):
    fake_db.on("FROM resumes r", row(suggestions_json="not json"))
    assert body_of(call(resumes_api.resume, "GET", rid=3))["suggestionLists"] == []


def test_mark_a_suggestion_kept(fake_db):
    fake_db.on("FROM resumes r", row(suggestions_json=json.dumps(LISTS)))
    fake_db.on("UPDATE resumes SET suggestions_json", 1)
    data = body_of(lists_call("PATCH", {"itemId": "s1", "status": "kept"}))
    assert data["items"][0]["status"] == "kept"
    saved = json.loads(fake_db.sql_calls("UPDATE resumes SET suggestions_json")[0][2][0])
    assert saved[0]["items"][0]["status"] == "kept" and len(saved) == 2


@pytest.mark.parametrize("body, list_id, code", [
    ({"itemId": "s1", "status": "applied"}, "new1", 400),
    ({"itemId": "nope", "status": "kept"}, "new1", 404),
    ({"itemId": "s1", "status": "kept"}, "missing", 404),
])
def test_mark_rejects_bad_input(fake_db, body, list_id, code):
    fake_db.on("FROM resumes r", row(suggestions_json=json.dumps(LISTS)))
    fake_db.on("UPDATE resumes SET suggestions_json", 1)
    assert lists_call("PATCH", body, list_id).status_code == code
    assert not fake_db.sql_calls("UPDATE resumes SET suggestions_json")


def test_delete_a_list(fake_db):
    fake_db.on("FROM resumes r", row(suggestions_json=json.dumps(LISTS)))
    fake_db.on("UPDATE resumes SET suggestions_json", 1)
    assert body_of(lists_call("DELETE", list_id="old1")) == {"deleted": "old1"}
    saved = json.loads(fake_db.sql_calls("UPDATE resumes SET suggestions_json")[0][2][0])
    assert [x["id"] for x in saved] == ["new1"]


def test_lists_of_another_users_resume_are_404(fake_db):
    fake_db.on("FROM resumes r", None)
    assert lists_call("DELETE").status_code == 404


def test_saved_lists_are_capped(fake_db, monkeypatch):
    monkeypatch.setattr(llm, "settings", lambda: ("e", "k", "d"))
    monkeypatch.setattr(llm, "chat_json", lambda *a, **k: json.dumps(
        {"suggestions": [{"line": "e0.0", "text": "Wrote SQL queries for reports", "why": "x"}]}))
    many = [{"id": f"l{i}", "job": None, "items": []} for i in range(resumes_api.MAX_LISTS)]
    fake_db.on("FROM resumes r", row(suggestions_json=json.dumps(many)))
    fake_db.on("UPDATE resumes SET suggestions_json", 1)
    call(resumes_api.resume_suggestions, "POST", {}, rid=3)
    saved = json.loads(fake_db.sql_calls("UPDATE resumes SET suggestions_json")[0][2][0])
    assert len(saved) == resumes_api.MAX_LISTS and saved[-1]["id"] == "l18"


def test_no_suggestions_saves_no_list(fake_db, monkeypatch):
    monkeypatch.setattr(llm, "settings", lambda: ("e", "k", "d"))
    monkeypatch.setattr(llm, "chat_json", lambda *a, **k: json.dumps({"suggestions": []}))
    fake_db.on("FROM resumes r", row())
    data = body_of(call(resumes_api.resume_suggestions, "POST", {}, rid=3))
    assert data["list"] is None and not fake_db.sql_calls("UPDATE resumes SET suggestions_json")

"""Resume upload (PDF/Word -> Jake's-format sections) and the structured profile."""
import io
import json
from pathlib import Path

import pytest

import tailor_api
from shared import blob, llm, resume_files, resume_profile, tailoring
from shared.http import ApiError
from tests.conftest import body_of, make_request

REAL_DIR = Path(__file__).resolve().parent.parent / "tailor"
LINES = [
    "Sam Rivera",
    "sam@terpmail.umd.edu | 301-555-0100 | github.com/samrivera",
    "Education",
    "University of Maryland, B.S. Information Science, Aug 2022 - May 2026",
    "Experience",
    "Data Intern, Greenway Foods, Baltimore MD, Jun 2024 - Aug 2024",
    "Wrote SQL queries for weekly sales reports",
    "Projects",
    "TailorMade | React, Python, Azure",
]
EXTRACTED = {
    "name": "Sam Rivera", "email": "sam@terpmail.umd.edu", "phone": "301-555-0100",
    "location": "", "links": ["github.com/samrivera"],
    "education": [{"school": "University of Maryland", "degree": "B.S. Information Science",
                   "location": "", "dates": "Aug 2022 - May 2026", "details": ""}],
    "experience": [
        {"title": "Data Intern", "company": "Greenway Foods", "location": "Baltimore MD",
         "dates": "Jun 2024 - Aug 2024", "bullets": ["Wrote SQL queries for weekly sales reports"]},
        {"title": "CEO", "company": "Invented Corp", "location": "", "dates": "", "bullets": []},
    ],
    "projects": [
        {"name": "TailorMade", "tech": "React, Python, Azure", "dates": "", "bullets": []},
        {"name": "Moon Base", "tech": "", "dates": "", "bullets": []},
    ],
    "skills": {"languages": "Python, SQL", "frameworks": "React", "tools": "", "libraries": ""},
}


def make_pdf(lines):
    from reportlab.pdfgen import canvas

    buffer = io.BytesIO()
    page = canvas.Canvas(buffer)
    y = 800
    for line in lines:
        page.drawString(50, y, line)
        y -= 16
    page.save()
    return buffer.getvalue()


def make_docx(lines):
    from docx import Document

    doc = Document()
    for line in lines:
        doc.add_paragraph(line)
    buffer = io.BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


# --- reading files -----------------------------------------------------------

def test_reads_text_from_a_pdf():
    kind, text = resume_files.read_upload(make_pdf(LINES))
    assert kind == "pdf"
    assert "Greenway Foods" in text


def test_reads_text_from_a_docx():
    kind, text = resume_files.read_upload(make_docx(LINES))
    assert kind == "docx"
    assert "Wrote SQL queries" in text


@pytest.mark.parametrize("data, message", [
    (b"", "Choose a PDF"),
    (b"hello, I am a text file", "Upload a PDF or a Word"),
    (b"PK\x03\x04 not really a zip", "Upload a PDF or a Word"),
    (b"%PDF-" + b"0" * (2 * 1024 * 1024), "over 2 MB"),
])
def test_rejects_bad_files(data, message):
    with pytest.raises(ApiError) as err:
        resume_files.read_upload(data)
    assert err.value.status_code == 400
    assert message in err.value.message


def test_pdf_without_text_says_use_the_form():
    with pytest.raises(ApiError) as err:
        resume_files.read_upload(make_pdf([]))
    assert "Fill in the form" in err.value.message


# --- the structured profile ---------------------------------------------------

def test_normalize_cleans_and_keeps_unknown_keys():
    profile = resume_profile.normalize({
        "name": "  Sam  ", "links": "github.com/sam\n\nlinkedin.com/in/sam",
        "education": [{"school": "UMD", "degree": "BS", "year": 2026}, {"school": ""}],
        "experience": [{"title": "Intern", "company": "Acme", "bullets": "• Did a thing\n\n- Another"}],
        "skills": {"languages": ["Python", "SQL"]},
        "favorite_color": "blue",
    })
    assert profile["name"] == "Sam"
    assert profile["links"] == ["github.com/sam", "linkedin.com/in/sam"]
    assert profile["education"] == [{"school": "UMD", "degree": "BS", "location": "",
                                     "dates": "2026", "details": ""}]
    assert profile["experience"][0]["bullets"] == ["Did a thing", "Another"]
    assert profile["skills"]["languages"] == "Python, SQL"
    assert profile["favorite_color"] == "blue"


def test_profile_to_text_follows_jakes_sections():
    text = resume_profile.profile_to_text(resume_profile.normalize(EXTRACTED))
    order = [text.index(h) for h in ("EDUCATION", "EXPERIENCE", "PROJECTS", "TECHNICAL SKILLS")]
    assert order == sorted(order)
    assert "Data Intern, Greenway Foods, Baltimore MD (Jun 2024 - Aug 2024)" in text
    assert "Languages: Python, SQL" in text


def test_parse_extraction():
    assert resume_profile.parse_extraction(json.dumps(EXTRACTED))["name"] == "Sam Rivera"
    assert resume_profile.parse_extraction("```json\n{}\n```")["experience"] == []
    assert resume_profile.parse_extraction("not json") is None
    assert resume_profile.parse_extraction("[1, 2]") is None


@pytest.mark.skipif(not (REAL_DIR / "extract.md").exists(), reason="extract.md missing")
def test_real_extract_prompt_loads():
    system, user = resume_profile.load_extract_prompts()
    assert "{resume_text}" in user and "{resume_text}" not in system


# --- POST /api/profile/upload ---------------------------------------------------

@pytest.fixture
def upload_env(monkeypatch, fake_db):
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://x.openai.azure.com/")
    monkeypatch.setenv("AZURE_OPENAI_KEY", "test-key")
    monkeypatch.setenv("AZURE_OPENAI_DEPLOYMENT", "gpt-4.1-mini")
    replies = [json.dumps(EXTRACTED)]
    sent = []

    def fake_chat(system, user, **kwargs):
        sent.append(user)
        return replies.pop(0) if len(replies) > 1 else replies[0]

    monkeypatch.setattr(llm, "chat_json", fake_chat)
    stored = []
    monkeypatch.setattr(blob, "upload_file", lambda path, data, ctype: stored.append((path, ctype)))
    return {"replies": replies, "sent": sent, "stored": stored}


def upload(data, filename="sam.pdf"):
    return tailor_api.profile_upload(make_request("POST", body=data, params={"filename": filename}))


def test_upload_fills_the_sections(upload_env):
    res = upload(make_pdf(LINES))
    assert res.status_code == 200
    body = body_of(res)
    profile = body["profile"]
    assert profile["name"] == "Sam Rivera"
    # Guardrail: nothing that isn't in the file
    assert [r["company"] for r in profile["experience"]] == ["Greenway Foods"]
    assert [p["name"] for p in profile["projects"]] == ["TailorMade"]
    # The original is kept in Blob, under the user's folder
    path, ctype = upload_env["stored"][0]
    assert path.startswith("7/uploads/") and path.endswith(".pdf")
    assert ctype == "application/pdf"
    assert body["upload"]["filename"] == "sam.pdf"
    assert profile["upload"]["blob_path"] == path
    # The file's text went to the model inside the resume tags
    assert "Greenway Foods" in upload_env["sent"][0]


def test_upload_works_when_blob_is_down(upload_env, monkeypatch):
    def broken(*args):
        raise RuntimeError("storage down")

    monkeypatch.setattr(blob, "upload_file", broken)
    res = upload(make_docx(LINES), "sam.docx")
    assert res.status_code == 200
    assert body_of(res)["upload"] is None


def test_upload_rejects_a_bad_file(upload_env):
    res = upload(b"just some text")
    assert res.status_code == 400
    assert upload_env["sent"] == []


def test_upload_retries_a_bad_reply_once(upload_env):
    upload_env["replies"][:] = ["oops", json.dumps(EXTRACTED)]
    assert upload(make_pdf(LINES)).status_code == 200
    assert len(upload_env["sent"]) == 2


def test_upload_bad_reply_twice_is_502(upload_env):
    upload_env["replies"][:] = ["oops"]
    assert upload(make_pdf(LINES)).status_code == 502


# --- PUT /api/profile writes the text copy from the sections ------------------------

def test_saving_the_form_writes_the_resume_text(fake_db):
    fake_db.on("UPDATE users SET profile_json", 1).on("UPDATE resumes SET profile_json", 1)
    fake_db.on("UPDATE resumes SET content", 0)
    fake_db.on("INSERT INTO resumes", 1)
    fake_db.on("SELECT profile_json FROM users", {"profile_json": None})
    fake_db.on("FROM resumes WHERE user_id = ? AND is_base = 1", None)
    res = tailor_api.profile(make_request("PUT", body={"profile": EXTRACTED}))
    assert res.status_code == 200
    content = fake_db.sql_calls("INSERT INTO resumes")[0][2][1]
    assert "EXPERIENCE" in content and "Greenway Foods" in content
    saved = json.loads(fake_db.sql_calls("UPDATE users SET profile_json")[0][2][0])
    assert saved["skills"]["frameworks"] == "React"


def test_saving_contact_only_leaves_the_text_alone(fake_db):
    fake_db.on("UPDATE users SET profile_json", 1).on("UPDATE resumes SET profile_json", 1)
    fake_db.on("SELECT profile_json FROM users", {"profile_json": None})
    fake_db.on("FROM resumes WHERE user_id = ? AND is_base = 1", None)
    res = tailor_api.profile(make_request("PUT", body={"profile": {"name": "Sam"}}))
    assert res.status_code == 200
    assert fake_db.sql_calls("resumes SET content") == []


# --- tailoring with projects, rendered in Jake's layout -------------------------------

def test_tailor_reply_with_projects_and_guardrail():
    reply = json.dumps({
        "summary": "s", "skills": ["Python"], "missing_skills": [],
        "experience": [{"title": "Data Intern", "company": "Greenway Foods",
                        "location": "Baltimore MD", "dates": "2024", "bullets": ["b"]}],
        "projects": [{"name": "TailorMade", "tech": "React", "dates": "", "bullets": ["p"]},
                     {"name": "Moon Base", "tech": "", "dates": "", "bullets": []}],
    })
    tailored = tailoring.drop_invented_roles(tailoring.parse_reply(reply), "\n".join(LINES))
    assert [p["name"] for p in tailored["projects"]] == ["TailorMade"]
    assert "PROJECTS" in tailoring.as_text(tailored)


def test_old_replies_without_projects_still_parse():
    reply = json.dumps({"summary": "s", "skills": [], "missing_skills": [], "experience": []})
    assert tailoring.parse_reply(reply)["projects"] == []


def test_template_context_uses_the_users_skill_groups_and_fills_gaps():
    tailored = {"summary": "s", "skills": ["Python"], "missing_skills": [],
                "experience": [{"title": "Data Intern", "company": "Greenway Foods",
                                "location": "", "dates": "", "bullets": []}],
                "projects": []}
    ctx = tailoring.template_context(tailored, resume_profile.normalize(EXTRACTED))
    assert ctx["skill_rows"][0] == {"label": "Languages", "text": "Python, SQL"}
    assert ctx["experience"][0]["location"] == "Baltimore MD"   # from the profile
    assert ctx["experience"][0]["dates"] == "Jun 2024 - Aug 2024"


@pytest.mark.skipif(not (REAL_DIR / "template.html").exists(), reason="template missing")
def test_jakes_template_renders_every_section():
    tailored = {"summary": "s", "skills": ["Python"], "missing_skills": [],
                "experience": [{"title": "Data Intern", "company": "Greenway Foods",
                                "location": "Baltimore MD", "dates": "2024", "bullets": ["<b>b</b>"]}],
                "projects": [{"name": "TailorMade", "tech": "React", "dates": "2026", "bullets": ["p"]}]}
    pdf = tailoring.render_pdf(tailoring.template_context(tailored, resume_profile.normalize(EXTRACTED)))
    assert pdf.startswith(b"%PDF")
    from pypdf import PdfReader
    text = PdfReader(io.BytesIO(pdf)).pages[0].extract_text()
    for expected in ("Greenway Foods", "TailorMade", "Python, SQL", "<b>b</b>"):
        assert expected in text

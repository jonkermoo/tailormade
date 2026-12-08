import json
from pathlib import Path

import pytest

from shared import llm, tailoring
from shared.http import ApiError

REAL_DIR = tailoring.TAILOR_DIR


def test_parse_accepts_contract_and_trims():
    reply = json.dumps({"summary": " s ", "skills": ["a"] * 20,
                        "experience": [{"title": "t", "company": "c", "dates": "d",
                                        "bullets": ["1", "2", "3", "4", "5"]}],
                        "missing_skills": ["m"] * 10})
    data = tailoring.parse_reply(reply)
    assert data["summary"] == "s"
    assert len(data["skills"]) == 12 and len(data["missing_skills"]) == 8
    assert len(data["experience"][0]["bullets"]) == 4


def test_parse_strips_code_fence():
    reply = "```json\n" + json.dumps({"summary": "s", "skills": [], "experience": [],
                                      "missing_skills": []}) + "\n```"
    assert tailoring.parse_reply(reply) is not None


@pytest.mark.parametrize("reply", ["", "nope", "[]", '{"summary": "s"}',
                                   '{"summary": "s", "skills": [1], "experience": [], "missing_skills": []}',
                                   '{"summary": "s", "skills": [], "experience": ["x"], "missing_skills": []}'])
def test_parse_rejects_bad_replies(reply):
    assert tailoring.parse_reply(reply) is None


def test_clean_description_strips_html_and_cuts():
    text = tailoring.clean_description("<div><b>Hi</b> &amp; welcome</div>" + "x" * 9000)
    assert text.startswith("Hi & welcome")
    assert len(text) == tailoring.MAX_DESCRIPTION_CHARS


def test_template_context_reads_profile():
    ctx = tailoring.template_context(
        {"summary": "s", "skills": [], "experience": [], "missing_skills": ["Go"]},
        {"name": "Sam", "email": "s@x.edu", "education": [{"school": "UMD", "degree": "BS", "year": 2027}]})
    assert ctx["contact"]["name"] == "Sam"
    assert ctx["education"][0]["dates"] == "2027"
    assert "missing_skills" not in ctx


@pytest.mark.skipif(not (REAL_DIR / "template.html").exists(), reason="Joshua's template not merged yet")
def test_joshuas_template_renders_to_pdf():
    ctx = tailoring.template_context(
        {"summary": "<b>s</b>", "skills": ["Python"], "missing_skills": [],
         "experience": [{"title": "t", "company": "c", "dates": "d", "bullets": ["b"]}]},
        {"name": "Sam"})
    assert tailoring.render_pdf(ctx).startswith(b"%PDF")


@pytest.mark.skipif(not (REAL_DIR / "prompt.md").exists(), reason="Joshua's prompt not merged yet")
def test_joshuas_prompt_has_placeholders():
    system, user = tailoring.load_prompts()
    for name in ("{resume}", "{job_title}", "{company}", "{job_description}"):
        assert name in user


class FakeResponse:
    def __init__(self, status, data):
        self.status_code = status
        self._data = data

    def json(self):
        return self._data


def _ok(content):
    return FakeResponse(200, {"choices": [{"message": {"content": content}}]})


def test_azure_openai_request(monkeypatch):
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://tm.openai.azure.com/")
    monkeypatch.setenv("AZURE_OPENAI_KEY", "k")
    monkeypatch.setenv("AZURE_OPENAI_DEPLOYMENT", "gpt-4o-mini")
    seen = {}

    def post(url, json, headers, timeout):
        seen.update(url=url, body=json, headers=headers)
        return _ok("{}")

    assert llm.chat_json("sys", "usr", post=post) == "{}"
    assert seen["url"].startswith("https://tm.openai.azure.com/openai/deployments/gpt-4o-mini/chat/completions?api-version=")
    assert seen["headers"] == {"api-key": "k"}
    assert seen["body"]["response_format"] == {"type": "json_object"}
    assert seen["body"]["temperature"] == 0.2 and seen["body"]["max_tokens"] == 1500
    assert "model" not in seen["body"]


def test_openai_compatible_fallback(monkeypatch):
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://models.inference.ai.azure.com")
    monkeypatch.setenv("AZURE_OPENAI_KEY", "k")
    monkeypatch.setenv("AZURE_OPENAI_DEPLOYMENT", "gpt-4o-mini")
    seen = {}

    def post(url, json, headers, timeout):
        seen.update(url=url, body=json, headers=headers)
        return _ok("{}")

    llm.chat_json("sys", "usr", post=post)
    assert seen["url"] == "https://models.inference.ai.azure.com/chat/completions"
    assert seen["headers"] == {"Authorization": "Bearer k"}
    assert seen["body"]["model"] == "gpt-4o-mini"


@pytest.mark.parametrize("status,code", [(429, 503), (500, 502), (401, 502)])
def test_model_errors_map_to_status(monkeypatch, status, code):
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://tm.openai.azure.com")
    monkeypatch.setenv("AZURE_OPENAI_KEY", "k")
    monkeypatch.setenv("AZURE_OPENAI_DEPLOYMENT", "d")
    with pytest.raises(ApiError) as err:
        llm.chat_json("s", "u", post=lambda *a, **k: FakeResponse(status, {}))
    assert err.value.status_code == code

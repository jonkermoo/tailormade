"""The tailor's pure steps: prompt, reply checking, plain text, PDF.

Joshua's files live in api/tailor/: prompt.md (system prompt and user
message in two ```text blocks) and template.html (Jinja2, rendered to PDF
with xhtml2pdf). See prompt.md for the contract this code enforces.
"""
import html
import json
import re
from io import BytesIO
from pathlib import Path

from .http import ApiError

TAILOR_DIR = Path(__file__).resolve().parent.parent / "tailor"
MAX_DESCRIPTION_CHARS = 6000
_TAGS = re.compile(r"<[^>]+>")
_SPACES = re.compile(r"[ \t]+")
_BLANK_LINES = re.compile(r"\n\s*\n+")


def load_prompts(directory=None):
    path = Path(directory or TAILOR_DIR) / "prompt.md"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        raise ApiError(503, "Tailoring is not set up yet (api/tailor/prompt.md is missing)")
    blocks = re.findall(r"```text\n(.*?)\n```", text, re.S)
    if len(blocks) < 2:
        raise ApiError(503, "api/tailor/prompt.md needs a system and a user ```text block")
    return blocks[0], blocks[1]


def clean_description(raw):
    """Postings often arrive as HTML: strip tags, unescape, cut to a token budget."""
    text = html.unescape(_TAGS.sub(" ", raw or ""))
    text = _BLANK_LINES.sub("\n\n", _SPACES.sub(" ", text)).strip()
    return text[:MAX_DESCRIPTION_CHARS]


def build_user_message(template, resume_text, job):
    # str.replace, not str.format: the prompt contains JSON braces
    return (template
            .replace("{resume}", resume_text)
            .replace("{job_title}", job.get("title") or "")
            .replace("{company}", job.get("company") or "")
            .replace("{job_description}", clean_description(job.get("description"))))


def _str_list(value):
    return isinstance(value, list) and all(isinstance(v, str) for v in value)


def parse_reply(reply):
    """The model's JSON as a dict with the four contract keys, or None if unusable."""
    text = (reply or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    if not isinstance(data.get("summary"), str):
        return None
    if not _str_list(data.get("skills")) or not _str_list(data.get("missing_skills")):
        return None
    experience = data.get("experience")
    if not isinstance(experience, list):
        return None
    roles = []
    for item in experience:
        if not isinstance(item, dict) or not _str_list(item.get("bullets", [])):
            return None
        roles.append({
            "title": str(item.get("title") or ""),
            "company": str(item.get("company") or ""),
            "location": str(item.get("location") or ""),
            "dates": str(item.get("dates") or ""),
            "bullets": list(item.get("bullets") or [])[:4],
        })
    # Projects arrived with the Jake's-format resume; older replies have none
    projects = data.get("projects", [])
    if not isinstance(projects, list):
        return None
    kept_projects = []
    for item in projects:
        if not isinstance(item, dict) or not _str_list(item.get("bullets", [])):
            return None
        kept_projects.append({
            "name": str(item.get("name") or ""),
            "tech": str(item.get("tech") or ""),
            "dates": str(item.get("dates") or ""),
            "bullets": list(item.get("bullets") or [])[:3],
        })
    return {
        "summary": data["summary"].strip(),
        "skills": data["skills"][:12],
        "experience": roles,
        "projects": kept_projects,
        "missing_skills": data["missing_skills"][:8],
    }


def drop_invented_roles(tailored, resume_text):
    """Guardrail: keep only roles and projects whose name appears in the resume text."""
    haystack = resume_text.lower()
    tailored["experience"] = [
        role for role in tailored["experience"]
        if role["company"].strip() and role["company"].strip().lower() in haystack
    ]
    tailored["projects"] = [
        project for project in tailored.get("projects", [])
        if project["name"].strip() and project["name"].strip().lower() in haystack
    ]
    return tailored


def as_text(tailored):
    """The tailored resume as plain text, for showing and copying in the UI."""
    lines = []
    if tailored["summary"]:
        lines += ["SUMMARY", tailored["summary"], ""]
    if tailored["skills"]:
        lines += ["SKILLS", ", ".join(tailored["skills"]), ""]
    if tailored["experience"]:
        lines.append("EXPERIENCE")
        for role in tailored["experience"]:
            header = ", ".join(p for p in (role["title"], role["company"]) if p)
            lines.append(f"{header} ({role['dates']})" if role["dates"] else header)
            lines += [f"- {b}" for b in role["bullets"]]
            lines.append("")
    if tailored.get("projects"):
        lines.append("PROJECTS")
        for project in tailored["projects"]:
            header = " | ".join(p for p in (project["name"], project["tech"]) if p)
            lines.append(f"{header} ({project['dates']})" if project["dates"] else header)
            lines += [f"- {b}" for b in project["bullets"]]
            lines.append("")
    return "\n".join(lines).strip()


def _match(items, key, value):
    value = (value or "").strip().lower()
    for item in items:
        if isinstance(item, dict) and (item.get(key) or "").strip().lower() == value:
            return item
    return {}


def template_context(tailored, profile, fallback_name=""):
    """Context for template.html (Jake's resume layout).

    Contact, education and the grouped Technical Skills come from the user's
    own profile; experience and projects are the model's tailored versions,
    with any location or dates the model left out filled from the profile.
    """
    profile = profile if isinstance(profile, dict) else {}
    contact = profile.get("contact") if isinstance(profile.get("contact"), dict) else profile
    links = contact.get("links") or []
    education = []
    for ed in profile.get("education") or []:
        if isinstance(ed, dict):
            education.append({
                "school": ed.get("school") or "",
                "degree": ed.get("degree") or "",
                "location": ed.get("location") or "",
                "dates": ed.get("dates") or str(ed.get("year") or ""),
                "details": ed.get("details") or "",
            })
    own_roles = profile.get("experience") if isinstance(profile.get("experience"), list) else []
    experience = []
    for role in tailored["experience"]:
        own = _match(own_roles, "company", role["company"])
        experience.append({**role,
                           "location": role.get("location") or own.get("location") or "",
                           "dates": role.get("dates") or own.get("dates") or ""})
    own_projects = profile.get("projects") if isinstance(profile.get("projects"), list) else []
    projects = []
    for project in tailored.get("projects", []):
        own = _match(own_projects, "name", project["name"])
        projects.append({**project,
                         "tech": project.get("tech") or own.get("tech") or "",
                         "dates": project.get("dates") or own.get("dates") or ""})
    groups = profile.get("skills") if isinstance(profile.get("skills"), dict) else {}
    skill_rows = [{"label": label, "text": groups[key]}
                  for key, label in (("languages", "Languages"), ("frameworks", "Frameworks"),
                                     ("tools", "Developer Tools"), ("libraries", "Libraries"))
                  if isinstance(groups.get(key), str) and groups[key].strip()]
    if not skill_rows and tailored["skills"]:
        skill_rows = [{"label": "Skills", "text": ", ".join(tailored["skills"])}]
    return {
        "contact": {
            "name": contact.get("name") or fallback_name or "Resume",
            "email": contact.get("email") or "",
            "phone": contact.get("phone") or "",
            "location": contact.get("location") or "",
            "links": [str(link) for link in links] if isinstance(links, list) else [],
        },
        "summary": tailored["summary"],
        "skills": tailored["skills"],
        "skill_rows": skill_rows,
        "experience": experience,
        "projects": projects,
        "education": education,
    }


def render_pdf(context, directory=None):
    """Render template.html with Jinja2 and turn it into PDF bytes with xhtml2pdf."""
    from jinja2 import Environment, FileSystemLoader
    from xhtml2pdf import pisa

    env = Environment(loader=FileSystemLoader(str(directory or TAILOR_DIR)), autoescape=True)
    page = env.get_template("template.html").render(**context)
    buffer = BytesIO()
    result = pisa.CreatePDF(page, dest=buffer, encoding="utf-8")
    if result.err:
        raise RuntimeError(f"xhtml2pdf reported {result.err} error(s)")
    return buffer.getvalue()

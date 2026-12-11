"""The structured base resume, in the sections of Jake's resume.

Stored as JSON in users.profile_json:

    {"name", "email", "phone", "location", "links": [str],
     "education":  [{"school", "degree", "location", "dates", "details"}],
     "experience": [{"title", "company", "location", "dates", "bullets": [str]}],
     "projects":   [{"name", "tech", "dates", "bullets": [str]}],
     "skills":     {"languages", "frameworks", "tools", "libraries"},   (comma-separated text)
     "upload":     {"blob_path", "filename", "uploaded_at"}}            (set by an upload)

It gets filled two ways: from an uploaded PDF or Word file (resume_files.py
pulls out the text and the model splits it into these sections with
api/tailor/extract.md), or by hand in the My resume form. Either way,
profile_to_text() writes the plain-text copy in resumes.content that the
tailor and its "no invented companies" check read.
"""
import json
import re
from pathlib import Path

from .http import ApiError

EXTRACT_PROMPT = Path(__file__).resolve().parent.parent / "tailor" / "extract.md"

SKILL_GROUPS = [
    ("languages", "Languages"),
    ("frameworks", "Frameworks"),
    ("tools", "Developer Tools"),
    ("libraries", "Libraries"),
]
MAX_ENTRIES = 12
MAX_BULLETS = 8
MAX_FIELD = 300
MAX_BULLET = 400
MAX_PROFILE_JSON = 60000


def _text(value, limit=MAX_FIELD):
    if value is None:
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        value = str(value)
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", value).strip()[:limit]


def _bullets(value):
    if isinstance(value, str):
        value = value.split("\n")
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        line = _text(item, MAX_BULLET).lstrip("•-*· ").strip()
        if line:
            out.append(line)
    return out[:MAX_BULLETS]


def _entries(value, fields, required):
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        if not isinstance(item, dict):
            continue
        entry = {f: _text(item.get(f)) for f in fields}
        if "bullets" in fields:
            entry["bullets"] = _bullets(item.get("bullets"))
        if any(entry[f] for f in required):
            out.append(entry)
    return out[:MAX_ENTRIES]


def _skills(value):
    value = value if isinstance(value, dict) else {}
    groups = {}
    for key, _label in SKILL_GROUPS:
        raw = value.get(key)
        if isinstance(raw, list):
            raw = ", ".join(_text(v) for v in raw if _text(v))
        groups[key] = _text(raw, 600)
    return groups


def _with_dates(education):
    """Older profiles saved a graduation "year" instead of "dates"."""
    if not isinstance(education, list):
        return education
    return [{**e, "dates": e.get("dates") or e.get("year")} if isinstance(e, dict) else e
            for e in education]


def normalize(raw):
    """A clean Jake's-format profile from any dict: trimmed text, capped lists.

    Keys it doesn't know are kept (as long as the result stays small), so an
    older client's fields are not lost.
    """
    raw = raw if isinstance(raw, dict) else {}
    contact = raw.get("contact") if isinstance(raw.get("contact"), dict) else raw
    links = contact.get("links")
    if isinstance(links, str):
        links = links.split("\n")
    profile = {k: v for k, v in raw.items() if k not in ("contact",)}
    profile.update({
        "name": _text(contact.get("name")),
        "email": _text(contact.get("email")),
        "phone": _text(contact.get("phone")),
        "location": _text(contact.get("location")),
        "links": [_text(l) for l in (links if isinstance(links, list) else []) if _text(l)][:6],
        "education": _entries(_with_dates(raw.get("education")),
                              ("school", "degree", "location", "dates", "details"),
                              ("school", "degree")),
        "experience": _entries(raw.get("experience"),
                               ("title", "company", "location", "dates", "bullets"),
                               ("title", "company")),
        "projects": _entries(raw.get("projects"), ("name", "tech", "dates", "bullets"), ("name",)),
        "skills": _skills(raw.get("skills")),
    })
    if len(json.dumps(profile)) > MAX_PROFILE_JSON:
        raise ApiError(400, "Your resume is too long. Shorten some bullets and try again.")
    return profile


def has_content(profile):
    """True when there's something for the tailor to work from."""
    return bool(profile.get("experience") or profile.get("projects")
                or any(profile.get("skills", {}).values()))


def profile_to_text(profile):
    """Plain-text resume from a profile, in Jake's section order."""
    lines = []
    head = [profile.get("name")]
    contact = [profile.get(k) for k in ("email", "phone", "location")] + list(profile.get("links") or [])
    lines += [h for h in head if h]
    if any(contact):
        lines.append(" | ".join(c for c in contact if c))

    def block(title, rows):
        if rows:
            lines.extend(["", title.upper()])
            lines.extend(rows)

    edu = []
    for e in profile.get("education") or []:
        edu.append(", ".join(p for p in (e.get("degree"), e.get("school"), e.get("location")) if p)
                   + (f" ({e['dates']})" if e.get("dates") else ""))
        if e.get("details"):
            edu.append(f"  {e['details']}")
    block("Education", edu)

    exp = []
    for r in profile.get("experience") or []:
        exp.append(", ".join(p for p in (r.get("title"), r.get("company"), r.get("location")) if p)
                   + (f" ({r['dates']})" if r.get("dates") else ""))
        exp.extend(f"- {b}" for b in r.get("bullets") or [])
    block("Experience", exp)

    proj = []
    for p in profile.get("projects") or []:
        proj.append(" | ".join(x for x in (p.get("name"), p.get("tech")) if x)
                    + (f" ({p['dates']})" if p.get("dates") else ""))
        proj.extend(f"- {b}" for b in p.get("bullets") or [])
    block("Projects", proj)

    skills = profile.get("skills") or {}
    block("Technical Skills",
          [f"{label}: {skills[key]}" for key, label in SKILL_GROUPS if skills.get(key)])
    return "\n".join(lines).strip()


def load_extract_prompts(path=None):
    try:
        text = Path(path or EXTRACT_PROMPT).read_text(encoding="utf-8")
    except OSError:
        raise ApiError(503, "Resume upload is not set up yet (api/tailor/extract.md is missing)")
    blocks = re.findall(r"```text\n(.*?)\n```", text, re.S)
    if len(blocks) < 2:
        raise ApiError(503, "api/tailor/extract.md needs a system and a user ```text block")
    return blocks[0], blocks[1]


def parse_extraction(reply):
    """The model's sectioned resume as a normalized profile, or None if unusable."""
    text = (reply or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict):
        return None
    try:
        return normalize(data)
    except ApiError:
        return None

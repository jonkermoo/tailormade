"""AI comments on a resume: the pure steps (no HTTP, no database).

The model gets each bullet as "id: text" (e0.1 = experience entry 0,
bullet 1; p1.0 = projects entry 1, bullet 0) and replies with rewrites by
id. parse_reply() keeps only rewrites of lines that exist and actually
change something; the app shows each one as a comment to approve or deny.

The prompt is api/tailor/suggest.md, in the same two-block format as the
tailor's prompt.md.
"""
import json
import re
from pathlib import Path

from .http import ApiError
from .tailoring import clean_description

PROMPT = Path(__file__).resolve().parent.parent / "tailor" / "suggest.md"
SECTIONS = {"e": "experience", "p": "projects"}
MAX_SUGGESTIONS = 8
MAX_TEXT = 400
MAX_WHY = 200
MAX_ASK = 300
_LINE_ID = re.compile(r"^([ep])(\d+)\.(\d+)$")


def load_prompts(path=None):
    try:
        text = Path(path or PROMPT).read_text(encoding="utf-8")
    except OSError:
        raise ApiError(503, "AI comments are not set up yet (api/tailor/suggest.md is missing)")
    blocks = re.findall(r"```text\n(.*?)\n```", text, re.S)
    if len(blocks) < 2:
        raise ApiError(503, "api/tailor/suggest.md needs a system and a user ```text block")
    return blocks[0], blocks[1]


def lines_of(profile):
    """{line id: bullet text} for every experience and project bullet."""
    lines = {}
    for letter, section in SECTIONS.items():
        for i, entry in enumerate(profile.get(section) or []):
            if not isinstance(entry, dict):
                continue
            for j, bullet in enumerate(entry.get("bullets") or []):
                if isinstance(bullet, str) and bullet.strip():
                    lines[f"{letter}{i}.{j}"] = bullet.strip()
    return lines


def _entry_label(profile, letter, i):
    entry = (profile.get(SECTIONS[letter]) or [])[i]
    if letter == "e":
        return ", ".join(p for p in (entry.get("title"), entry.get("company")) if p)
    return entry.get("name") or ""


def build_user_message(template, profile, job=None, ask=None):
    rows = []
    last = None
    for line_id, text in lines_of(profile).items():
        letter, i, _ = _LINE_ID.match(line_id).groups()
        if (letter, i) != last:
            heading = "Experience" if letter == "e" else "Project"
            rows.append(f"[{heading}: {_entry_label(profile, letter, int(i))}]")
            last = (letter, i)
        rows.append(f"{line_id}: {text}")
    if job:
        job_text = (f"{job.get('title') or ''} at {job.get('company') or ''}\n"
                    f"{clean_description(job.get('description')) or '(no description)'}")
    else:
        job_text = "(none: suggest general improvements)"
    ask_text = (ask or "").strip()[:MAX_ASK] or "(none)"
    # str.replace, not format: the prompt contains JSON braces
    return (template.replace("{lines}", "\n".join(rows))
            .replace("{job}", job_text)
            .replace("{ask}", ask_text))


def parse_reply(reply, profile, job=None):
    """The model's comments as a list of dicts, or None if the reply isn't usable JSON.

    Each comment: {id, section, entry, bullet, from, to, why}.
    """
    text = (reply or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        data = json.loads(text)
    except ValueError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("suggestions"), list):
        return None

    lines = lines_of(profile)
    resume_text = json.dumps(profile).lower()
    company = ((job or {}).get("company") or "").strip().lower()
    out, seen = [], set()
    for item in data["suggestions"]:
        if not isinstance(item, dict):
            continue
        line_id = str(item.get("line") or "").strip()
        new = item.get("text")
        why = item.get("why")
        if line_id not in lines or line_id in seen or not isinstance(new, str):
            continue
        new = re.sub(r"\s+", " ", new).strip().lstrip("•-*· ").strip()[:MAX_TEXT]
        if not new or new == lines[line_id]:
            continue
        # Guardrail: never claim the hiring company if the resume doesn't mention it
        if company and company in new.lower() and company not in resume_text:
            continue
        letter, i, j = _LINE_ID.match(line_id).groups()
        out.append({
            "id": line_id,
            "section": SECTIONS[letter],
            "entry": int(i),
            "bullet": int(j),
            "from": lines[line_id],
            "to": new,
            "why": (why.strip() if isinstance(why, str) else "")[:MAX_WHY],
        })
        seen.add(line_id)
        if len(out) == MAX_SUGGESTIONS:
            break
    return out

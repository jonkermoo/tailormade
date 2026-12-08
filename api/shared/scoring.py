"""Match score 0-100 for a job against a saved filter.

Copied from worker/processor/scoring.py (and normalize_city from
worker/crawler/normalize.py) because the API deploys on its own, without the
worker folder. Keep the two in step. One difference: a job counts as remote
here if jobs.is_remote is set, not only when its location says so.

    keywords   40  title hit = full credit, description-only hit = half
    location   25  city match full; remote 20 when cities were asked for;
                   remote_only means only remote jobs score here
    recency    20  <=1 day 20, <=3 days 15, <=7 days 10, <=14 days 5, else 0
    seniority  15  exact 15, one level off 7, else 0

A criterion the filter leaves empty gets full points.
"""
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone

W_KEYWORDS = 40
W_LOCATION = 25
W_RECENCY = 20
W_SENIORITY = 15
REMOTE_PARTIAL = 20

DEFAULT_MIN_SCORE = 70

SENIORITY_LEVELS = ["intern", "entry", "mid", "senior"]
_SENIORITY_PATTERNS = [
    ("intern", re.compile(r"\b(intern|internship|co-?op)\b")),
    ("entry", re.compile(r"\b(new grad|graduate|junior|jr|entry|associate|early career)\b|\bi\b")),
    ("senior", re.compile(r"\b(senior|sr|staff|principal|lead|manager|director|head)\b")),
]
_RECENCY_STEPS = [(1, 20), (3, 15), (7, 10), (14, 5)]
UNKNOWN_DATE_POINTS = 5

_NON_ALNUM = re.compile(r"[^a-z0-9]+")
_REMOTE = re.compile(r"\b(remote|anywhere|work from home|wfh)\b")


def normalize_city(location):
    """'San Francisco, CA, United States' -> 'san francisco'; 'Remote - US' -> 'remote'."""
    lowered = (location or "").lower()
    if _REMOTE.search(lowered):
        return "remote"
    first_part = lowered.split(",")[0].split(";")[0]
    return _NON_ALNUM.sub(" ", first_part).strip()


def split_csv(value):
    if not value:
        return []
    if isinstance(value, (list, tuple)):
        return [str(v).strip() for v in value if v and str(v).strip()]
    return [v.strip() for v in str(value).split(",") if v.strip()]


@dataclass
class SavedFilter:
    keywords: list = field(default_factory=list)
    locations: list = field(default_factory=list)
    remote_only: bool = False
    seniority: str = ""
    min_score: int = DEFAULT_MIN_SCORE

    @classmethod
    def from_row(cls, row):
        min_score = row.get("min_score")
        return cls(
            keywords=split_csv(row.get("keywords")),
            locations=split_csv(row.get("locations")),
            remote_only=bool(row.get("remote_only")),
            seniority=(row.get("seniority") or "").lower(),
            min_score=DEFAULT_MIN_SCORE if min_score is None else int(min_score),
        )


def guess_seniority(title):
    lowered = (title or "").lower()
    for level, pattern in _SENIORITY_PATTERNS:
        if pattern.search(lowered):
            return level
    return "mid"


def _parse_time(value):
    if not value:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        try:
            dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except ValueError:
            return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def keyword_points(job, keywords):
    if not keywords:
        return W_KEYWORDS
    title = (job.get("title") or "").lower()
    description = (job.get("description") or "").lower()
    credit = 0.0
    for kw in keywords:
        kw = kw.lower()
        if kw in title:
            credit += 1.0
        elif kw in description:
            credit += 0.5
    return W_KEYWORDS * credit / len(keywords)


def location_points(job, locations, remote_only):
    city = normalize_city(job.get("location"))
    is_remote = city == "remote" or bool(job.get("is_remote"))
    if remote_only:
        return W_LOCATION if is_remote else 0
    if not locations:
        return W_LOCATION
    if any(normalize_city(loc) == city for loc in locations):
        return W_LOCATION
    return REMOTE_PARTIAL if is_remote else 0


def recency_points(posted_at, now):
    posted = _parse_time(posted_at)
    if posted is None:
        return UNKNOWN_DATE_POINTS
    age_days = (now - posted).total_seconds() / 86400
    for max_days, points in _RECENCY_STEPS:
        if age_days <= max_days:
            return points
    return 0


def seniority_points(title, wanted):
    if not wanted or wanted not in SENIORITY_LEVELS:
        return W_SENIORITY
    distance = abs(SENIORITY_LEVELS.index(guess_seniority(title)) -
                   SENIORITY_LEVELS.index(wanted))
    if distance == 0:
        return W_SENIORITY
    return 7 if distance == 1 else 0


def score_job(job, saved_filter, now=None):
    now = _parse_time(now) or datetime.now(timezone.utc)
    total = (
        keyword_points(job, saved_filter.keywords)
        + location_points(job, saved_filter.locations, saved_filter.remote_only)
        + recency_points(job.get("posted_at"), now)
        + seniority_points(job.get("title"), saved_filter.seniority)
    )
    return max(0, min(100, round(total)))

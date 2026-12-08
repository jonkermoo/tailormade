"""What happens to one job taken off the queue.

1. Clean it up: recompute the dedupe hash, set is_remote, store posted_at
   in UTC.
2. Upsert it into jobs / job_sources (see upsert.py).
3. Score it against every saved filter that has alerts on, and save the
   scores to job_scores. A job keeps its highest score per filter: when a
   duplicate posting merges into an existing job and scores lower (an older
   copy, a shorter description), the stored score does not go down.
4. Work out which filters this job newly crosses (alerts.py sends those).

Used by the queue trigger in function_app.py and by `python -m processor.demo`.
"""
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone

from crawler.normalize import dedupe_hash, normalize_city

from .scoring import SavedFilter, score_job
from .upsert import NEW, upsert_job

log = logging.getLogger(__name__)


@dataclass
class ProcessResult:
    job: dict
    job_id: int
    status: str                                  # new / duplicate / seen
    scores: dict = field(default_factory=dict)   # filter id -> kept (highest) score
    newly_matched: set = field(default_factory=set)  # filter ids now at/over min_score

    @property
    def best_score(self):
        return max(self.scores.values(), default=None)


def _to_utc_string(value):
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt.strftime("%Y-%m-%d %H:%M:%S")


def prepare_job(job):
    job = dict(job)
    # Recompute rather than trust the message, so the rule lives in one place
    job["dedupe_hash"] = dedupe_hash(job["company"], job["title"], job.get("location"))
    job["is_remote"] = normalize_city(job.get("location")) == "remote"
    job["posted_at"] = _to_utc_string(job.get("posted_at"))
    return job


def load_filters(repo):
    return [SavedFilter.from_row(row) for row in repo.list_alert_filters()]


def _is_missing_table(exc):
    text = str(exc).lower()
    return "job_scores" in text and ("invalid object name" in text or "no such table" in text)


def keep_highest_scores(repo, job_id, scores):
    """Save scores for one job, never lowering a stored one.

    Returns (kept, previous): kept is filter id -> the score now stored,
    previous is filter id -> the score stored before (missing if none).
    """
    previous = repo.get_job_scores(job_id)
    kept = {}
    for filter_id, score in scores.items():
        old = previous.get(filter_id)
        if old is None:
            repo.insert_job_score(job_id, filter_id, score)
            kept[filter_id] = score
        elif score > old:
            repo.update_job_score(job_id, filter_id, score)
            kept[filter_id] = score
        else:
            kept[filter_id] = old
    return kept, previous


def process_job(repo, job, filters, now=None):
    """Store and score one job. The caller commits."""
    job = prepare_job(job)
    result = upsert_job(repo, job)
    fresh = {f.id: score_job(job, f, now=now) for f in filters}
    try:
        kept, previous = keep_highest_scores(repo, result.job_id, fresh)
    except Exception as exc:
        # job_scores arrives with db/migrations/001; until it is applied,
        # score in memory and only alert on brand-new jobs.
        if not _is_missing_table(exc):
            raise
        log.warning("job_scores table missing, scores not saved")
        kept = fresh
        previous = {} if result.status == NEW else {f.id: 100 for f in filters}
    newly_matched = {
        f.id for f in filters
        if kept[f.id] >= f.min_score
        and (previous.get(f.id) is None or previous[f.id] < f.min_score)
    }
    return ProcessResult(job=job, job_id=result.job_id, status=result.status,
                         scores=kept, newly_matched=newly_matched)

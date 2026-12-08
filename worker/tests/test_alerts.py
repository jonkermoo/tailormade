import base64
import hashlib
import hmac
import json

from crawler.normalize import make_job
from processor import db
from processor.alerts import (HUB, TARGET, build_alerts, make_token,
                              parse_connection_string, send_alerts)
from processor.pipeline import process_job
from processor.scoring import SavedFilter
from processor.upsert import DUPLICATE, SEEN

from .test_upsert import FakeRepo

NOW = "2026-12-07T12:00:00Z"
CONN = "Endpoint=https://tm.service.signalr.net;AccessKey=c2VjcmV0;Version=1.0;"

# A filter Stripe's Seattle payments job matches well, one it does not
GOOD = SavedFilter(id=1, user_id=10, name="Payments", keywords=["payments"],
                   locations=["Seattle"], min_score=70)
POOR = SavedFilter(id=2, user_id=20, name="iOS remote", keywords=["ios"],
                   remote_only=True, min_score=70)

FRESH = make_job("greenhouse", 101, "Stripe, Inc.", "Software Engineer, Payments",
                 "Seattle, WA", "https://example.com/gh/101", posted_at="2026-12-07T08:00:00Z")
# Same job (same dedupe hash) seen on Adzuna, posted a month ago: scores lower
OLD_COPY = make_job("adzuna", "A9", "Stripe", "Software Engineer - Payments",
                    "Seattle", "https://example.com/adz/A9", posted_at="2026-11-01T00:00:00Z")


def test_new_job_over_threshold_alerts_its_user_only():
    result = process_job(FakeRepo(), FRESH, [GOOD, POOR], now=NOW)
    assert result.scores[1] >= 70 > result.scores[2]
    sent = build_alerts(result, [GOOD, POOR])
    assert sent == [(10, {
        "jobId": result.job_id, "title": "Software Engineer, Payments",
        "company": "Stripe, Inc.", "city": "Seattle, WA", "score": result.scores[1],
        "url": "https://example.com/gh/101", "filterId": 1, "filterName": "Payments",
    })]


def test_job_scoring_exactly_70_alerts():
    lenient = SavedFilter(id=3, user_id=30, name="Exact", keywords=["payments"],
                          min_score=70)
    result = process_job(FakeRepo(), FRESH, [lenient], now=NOW)
    lenient.min_score = result.scores[3]
    again = process_job(FakeRepo(), FRESH, [lenient], now=NOW)
    assert build_alerts(again, [lenient])[0][1]["score"] == lenient.min_score


def test_recrawl_of_same_posting_does_not_alert_again():
    repo = FakeRepo()
    process_job(repo, FRESH, [GOOD], now=NOW)
    again = process_job(repo, FRESH, [GOOD], now=NOW)
    assert again.status == SEEN
    assert build_alerts(again, [GOOD]) == []


def test_duplicate_keeps_the_highest_score():
    repo = FakeRepo()
    first = process_job(repo, FRESH, [GOOD], now=NOW)
    dup = process_job(repo, OLD_COPY, [GOOD], now=NOW)
    assert dup.status == DUPLICATE and dup.job_id == first.job_id
    assert dup.scores[1] == first.scores[1]                 # not lowered
    assert repo.scores[(first.job_id, 1)] == first.scores[1]
    assert build_alerts(dup, [GOOD]) == []                  # already alerted


def test_duplicate_that_raises_the_score_over_the_line_alerts():
    strict = SavedFilter(id=1, user_id=10, name="Payments", keywords=["payments"],
                         locations=["Seattle"], min_score=90)
    repo = FakeRepo()
    first = process_job(repo, OLD_COPY, [strict], now=NOW)
    assert first.scores[1] < 90
    assert build_alerts(first, [strict]) == []
    dup = process_job(repo, FRESH, [strict], now=NOW)
    assert dup.status == DUPLICATE
    assert dup.scores[1] >= 90
    assert repo.scores[(dup.job_id, 1)] == dup.scores[1]
    assert [user for user, _ in build_alerts(dup, [strict])] == [10]


def test_one_alert_per_user_with_their_best_filter():
    other = SavedFilter(id=4, user_id=10, name="Seattle", locations=["Seattle"], min_score=70)
    result = process_job(FakeRepo(), FRESH, [GOOD, other], now=NOW)
    sent = build_alerts(result, [GOOD, other])
    assert len(sent) == 1
    best = max(result.scores[1], result.scores[4])
    assert sent[0][1]["score"] == best


def test_sqlite_keeps_highest_score():
    repo = db.connect_sqlite(":memory:")
    first = process_job(repo, FRESH, [GOOD], now=NOW)
    process_job(repo, OLD_COPY, [GOOD], now=NOW)
    assert repo.get_job_scores(first.job_id) == {1: first.scores[1]}
    repo.update_job_score(first.job_id, 1, 5)              # lower write is ignored
    assert repo.get_job_scores(first.job_id) == {1: first.scores[1]}


def test_missing_job_scores_table_still_alerts_new_jobs():
    class OldSchemaRepo(FakeRepo):
        def get_job_scores(self, job_id):
            raise Exception("('42S02', \"Invalid object name 'job_scores'.\")")

    repo = OldSchemaRepo()
    first = process_job(repo, FRESH, [GOOD], now=NOW)
    assert build_alerts(first, [GOOD])
    assert build_alerts(process_job(repo, OLD_COPY, [GOOD], now=NOW), [GOOD]) == []


def _decode(part):
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


def test_token_is_a_valid_hs256_jwt():
    token = make_token("https://tm/x", "secret", user_id=10, ttl=60, now=1000)
    header, body, sig = token.split(".")
    assert _decode(header) == {"alg": "HS256", "typ": "JWT"}
    assert _decode(body) == {"aud": "https://tm/x", "iat": 1000, "exp": 1060, "nameid": "10"}
    expected = hmac.new(b"secret", f"{header}.{body}".encode(), hashlib.sha256).digest()
    assert base64.urlsafe_b64encode(expected).rstrip(b"=").decode() == sig


def test_connection_string_parsing():
    assert parse_connection_string(CONN) == ("https://tm.service.signalr.net", "c2VjcmV0")


class FakeResponse:
    def __init__(self, status):
        self.status_code = status

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def test_send_posts_to_the_users_hub_endpoint():
    calls = []

    def post(url, json, headers, timeout):
        calls.append((url, json, headers))
        return FakeResponse(202)

    payload = {"jobId": 1, "score": 90}
    assert send_alerts([(10, payload)], CONN, post=post, now=1000) == 1
    url, body, headers = calls[0]
    assert url == f"https://tm.service.signalr.net/api/v1/hubs/{HUB}/users/10"
    assert body == {"target": TARGET, "arguments": [payload]}
    token = headers["Authorization"].removeprefix("Bearer ")
    assert _decode(token.split(".")[1])["aud"] == url


def test_send_failure_is_logged_not_raised():
    def post(url, json, headers, timeout):
        return FakeResponse(500)

    assert send_alerts([(10, {"jobId": 1}), (20, {"jobId": 1})], CONN, post=post) == 0

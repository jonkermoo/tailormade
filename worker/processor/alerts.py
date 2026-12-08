"""Live alerts: tell a user over SignalR when a new job matches one of their filters.

Hub "alerts", target "newMatch", sent to the user (userId = users.id as a
string) through the Azure SignalR Service REST API. The browser connects
through the API's /api/negotiate, which issues a client token whose nameid
is the same users.id, so each user only gets their own alerts.

Message arguments (one object):

    {"jobId": 123, "title": "Software Engineer", "company": "Stripe",
     "city": "Seattle, WA", "score": 84, "url": "https://...",
     "filterId": 7, "filterName": "New grad backend"}

When an alert fires: the job's kept score for a filter (see pipeline.py)
is at or above that filter's min_score (default 70) and was below it, or
unknown, before this message. So a brand-new match alerts once, a
duplicate that lifts the score over the line alerts once, and a re-crawl
of the same posting never alerts again.

Tokens are HS256 JWTs signed with the AccessKey from the connection
string, built with the standard library so no extra package is needed.
"""
import base64
import hashlib
import hmac
import json
import logging
import time
from urllib.parse import quote

import requests

log = logging.getLogger(__name__)

HUB = "alerts"
TARGET = "newMatch"
CONNECTION_SETTING = "AzureSignalRConnectionString"
TOKEN_TTL_SECONDS = 3600
TIMEOUT_SECONDS = 10


def parse_connection_string(conn_str):
    """'Endpoint=https://x.service.signalr.net;AccessKey=...;Version=1.0;' -> (endpoint, key)."""
    parts = {}
    for piece in (conn_str or "").split(";"):
        if "=" in piece:
            name, value = piece.split("=", 1)
            parts[name.strip().lower()] = value.strip()
    endpoint, key = parts.get("endpoint"), parts.get("accesskey")
    if not endpoint or not key:
        raise ValueError("SignalR connection string needs Endpoint and AccessKey")
    endpoint = endpoint.rstrip("/")
    if parts.get("port"):
        endpoint = f"{endpoint}:{parts['port']}"
    return endpoint, key


def _b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def make_token(audience, access_key, user_id=None, ttl=TOKEN_TTL_SECONDS, now=None):
    """HS256 JWT accepted by Azure SignalR Service (server REST calls and clients)."""
    issued = int(now if now is not None else time.time())
    claims = {"aud": audience, "iat": issued, "exp": issued + ttl}
    if user_id is not None:
        claims["nameid"] = str(user_id)
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64url(json.dumps(claims, separators=(",", ":")).encode())
    signing_input = f"{header}.{body}".encode("ascii")
    signature = hmac.new(access_key.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{body}.{_b64url(signature)}"


def build_alerts(result, filters):
    """Return [(user_id, payload)] for the filters this result newly crosses.

    result is a pipeline.ProcessResult; filters the SavedFilters it was
    scored against. One alert per user per job, with the user's best
    matching filter.
    """
    best = {}
    for f in filters:
        if f.user_id is None or f.id not in result.newly_matched:
            continue
        score = result.scores[f.id]
        if f.user_id not in best or score > best[f.user_id][0]:
            best[f.user_id] = (score, f)
    alerts = []
    for user_id, (score, f) in best.items():
        job = result.job
        alerts.append((user_id, {
            "jobId": result.job_id,
            "title": job.get("title"),
            "company": job.get("company"),
            "city": job.get("location"),
            "score": score,
            "url": job.get("url"),
            "filterId": f.id,
            "filterName": f.name,
        }))
    return alerts


def send_alerts(alerts, conn_str, post=requests.post, now=None):
    """Send each (user_id, payload) to hub HUB, target TARGET. Returns how many were accepted.

    Alerts are best effort: a failure is logged and never raised, so a
    SignalR hiccup does not make the queue retry an already-saved job.
    """
    if not alerts:
        return 0
    endpoint, key = parse_connection_string(conn_str)
    sent = 0
    for user_id, payload in alerts:
        url = f"{endpoint}/api/v1/hubs/{HUB}/users/{quote(str(user_id), safe='')}"
        try:
            resp = post(
                url,
                json={"target": TARGET, "arguments": [payload]},
                headers={"Authorization": f"Bearer {make_token(url, key, now=now)}"},
                timeout=TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            sent += 1
        except Exception as exc:
            log.warning("SignalR alert to user %s for job %s failed: %s",
                        user_id, payload.get("jobId"), exc)
    return sent

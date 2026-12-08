"""Azure SignalR Service client tokens for live alerts.

Matches the worker (worker/processor/alerts.py): hub "alerts", target
"newMatch", and the user id in the token (nameid) is users.id as a string,
which is what the worker sends to. Built with the standard library instead
of the SignalR binding, because SWA managed functions run HTTP triggers only.
"""
import base64
import hashlib
import hmac
import json
import os
import time

HUB = "alerts"
CONNECTION_SETTING = "AzureSignalRConnectionString"
TOKEN_TTL_SECONDS = 3600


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


def make_token(audience, access_key, user_id, ttl=TOKEN_TTL_SECONDS, now=None):
    """HS256 JWT that Azure SignalR Service accepts from a client."""
    issued = int(now if now is not None else time.time())
    claims = {"aud": audience, "iat": issued, "exp": issued + ttl, "nameid": str(user_id)}
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64url(json.dumps(claims, separators=(",", ":")).encode())
    signing_input = f"{header}.{body}".encode("ascii")
    signature = hmac.new(access_key.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{body}.{_b64url(signature)}"


def connection_info(user_id, now=None):
    """{url, accessToken} for the browser, or None if SignalR isn't configured."""
    conn_str = os.environ.get(CONNECTION_SETTING)
    if not conn_str:
        return None
    endpoint, key = parse_connection_string(conn_str)
    url = f"{endpoint}/client/?hub={HUB}"
    return {"url": url, "accessToken": make_token(url, key, user_id, now=now)}

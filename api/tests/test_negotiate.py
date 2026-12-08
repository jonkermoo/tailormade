import base64
import hashlib
import hmac
import json

import negotiate_api
from shared import signalr
from tests.conftest import body_of, make_request

CONN = "Endpoint=https://tailormade-signalr.service.signalr.net;AccessKey=secret-key;Version=1.0;"


def _decode(part):
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


def test_negotiate_returns_token_for_my_user(fake_db, monkeypatch):
    monkeypatch.setenv("AzureSignalRConnectionString", CONN)
    res = negotiate_api.negotiate(make_request("POST"))
    assert res.status_code == 200
    body = body_of(res)
    assert body["url"] == "https://tailormade-signalr.service.signalr.net/client/?hub=alerts"
    header, claims, sig = body["accessToken"].split(".")
    assert _decode(header) == {"alg": "HS256", "typ": "JWT"}
    data = _decode(claims)
    assert data["aud"] == body["url"]
    assert data["nameid"] == "7"          # users.id, what the worker sends to
    assert data["exp"] - data["iat"] == 3600
    expected = hmac.new(b"secret-key", f"{header}.{claims}".encode(), hashlib.sha256).digest()
    assert base64.urlsafe_b64encode(expected).rstrip(b"=").decode() == sig


def test_negotiate_without_signalr_is_503(fake_db, monkeypatch):
    monkeypatch.delenv("AzureSignalRConnectionString", raising=False)
    assert negotiate_api.negotiate(make_request("POST")).status_code == 503


def test_negotiate_bad_connection_string_is_503(fake_db, monkeypatch):
    monkeypatch.setenv("AzureSignalRConnectionString", "Endpoint=https://x")
    assert negotiate_api.negotiate(make_request("POST")).status_code == 503


def test_negotiate_needs_sign_in(fake_db, monkeypatch):
    monkeypatch.delenv("DEV_AUTH_USER_ID", raising=False)
    monkeypatch.delenv("AZURE_FUNCTIONS_ENVIRONMENT", raising=False)
    monkeypatch.setenv("AzureSignalRConnectionString", CONN)
    assert negotiate_api.negotiate(make_request("POST", signed_in=False)).status_code == 401


def test_port_in_connection_string():
    endpoint, key = signalr.parse_connection_string("Endpoint=http://localhost;Port=8888;AccessKey=k;")
    assert endpoint == "http://localhost:8888" and key == "k"

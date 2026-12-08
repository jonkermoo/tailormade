"""Who is calling: the Static Web Apps sign-in, turned into a users.id.

After sign-in, SWA adds an x-ms-client-principal header to every /api call:
base64 of JSON like
    {"identityProvider": "github", "userId": "d75b...", "userDetails": "octocat",
     "userRoles": ["anonymous", "authenticated"]}

Locally (func start, no SWA in front) there is no header, so the API falls
back to a fixed dev user. That fallback is only on when the Functions host
says it is running in Development, or when DEV_AUTH_USER_ID is set, so on
Azure a request without the header gets a 401.
"""
import base64
import binascii
import json
import os
from dataclasses import dataclass

from .db import is_unique_violation
from .http import ApiError

PRINCIPAL_HEADER = "x-ms-client-principal"
DEFAULT_DEV_USER = "local-dev-user"


@dataclass
class Principal:
    auth_user_id: str
    user_details: str = ""
    identity_provider: str = ""


def decode_principal(header_value):
    """Decode the header, or return None if it is missing or unusable."""
    if not header_value:
        return None
    try:
        padded = header_value + "=" * (-len(header_value) % 4)
        data = json.loads(base64.b64decode(padded).decode("utf-8"))
    except (binascii.Error, ValueError, UnicodeDecodeError):
        return None
    if not isinstance(data, dict) or not data.get("userId"):
        return None
    return Principal(
        auth_user_id=str(data["userId"]),
        user_details=str(data.get("userDetails") or ""),
        identity_provider=str(data.get("identityProvider") or ""),
    )


def _dev_user():
    configured = os.environ.get("DEV_AUTH_USER_ID")
    if configured:
        return Principal(configured, "dev", "local")
    if os.environ.get("AZURE_FUNCTIONS_ENVIRONMENT") == "Development":
        return Principal(DEFAULT_DEV_USER, "dev", "local")
    return None


def get_principal(req):
    """The caller, or a 401 ApiError if nobody is signed in."""
    principal = decode_principal(req.headers.get(PRINCIPAL_HEADER))
    if principal is None:
        principal = _dev_user()
    if principal is None:
        raise ApiError(401, "Please sign in")
    return principal


def ensure_user(db, principal):
    """Return users.id for this principal, creating the row on first visit."""
    user_id = db.scalar("SELECT id FROM users WHERE auth_user_id = ?",
                        (principal.auth_user_id,))
    if user_id is not None:
        return int(user_id)
    try:
        user_id = db.scalar(
            "INSERT INTO users (auth_user_id, display_name) OUTPUT INSERTED.id VALUES (?, ?)",
            (principal.auth_user_id, principal.user_details or None),
        )
    except Exception as exc:
        # Two first requests at once: the other one created the row
        if not is_unique_violation(exc):
            raise
        user_id = db.scalar("SELECT id FROM users WHERE auth_user_id = ?",
                            (principal.auth_user_id,))
    return int(user_id)


def current_user_id(req, db):
    """users.id of the signed-in caller (401 if not signed in)."""
    return ensure_user(db, get_principal(req))

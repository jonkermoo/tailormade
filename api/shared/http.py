"""Small helpers every endpoint uses: JSON responses, errors, input parsing."""
import json
import logging
from datetime import date, datetime, timezone
from decimal import Decimal

import azure.functions as func

log = logging.getLogger(__name__)


class ApiError(Exception):
    """Raise inside a handler to send {"error": message} with a status code."""

    def __init__(self, status_code, message):
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def _default(value):
    if isinstance(value, datetime):
        # Azure SQL stores UTC without a zone; say so explicitly
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    raise TypeError(f"{type(value).__name__} is not JSON serializable")


def json_response(body, status_code=200):
    return func.HttpResponse(
        json.dumps(body, default=_default),
        status_code=status_code,
        mimetype="application/json",
    )


def error_response(status_code, message):
    return json_response({"error": message}, status_code)


def handle_errors(handler):
    """Turn ApiError into its response and anything unexpected into a 500."""

    def wrapper(req: func.HttpRequest) -> func.HttpResponse:
        try:
            return handler(req)
        except ApiError as exc:
            return error_response(exc.status_code, exc.message)
        except Exception:
            log.exception("Unhandled error in %s", handler.__name__)
            return error_response(500, "Something went wrong on our side")

    wrapper.__name__ = handler.__name__
    wrapper.__doc__ = handler.__doc__
    return wrapper


def read_json(req):
    """The request body as a dict, or a 400."""
    try:
        body = req.get_json()
    except ValueError:
        raise ApiError(400, "Request body must be JSON")
    if not isinstance(body, dict):
        raise ApiError(400, "Request body must be a JSON object")
    return body


def int_param(value, name, default=None, minimum=None, maximum=None):
    """Parse an int from a query string or route value, or a 400."""
    if value is None or value == "":
        return default
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ApiError(400, f"{name} must be a whole number")
    if minimum is not None and number < minimum:
        raise ApiError(400, f"{name} must be at least {minimum}")
    if maximum is not None and number > maximum:
        raise ApiError(400, f"{name} must be at most {maximum}")
    return number


def bool_param(value, name, default=None):
    if value is None or value == "":
        return default
    if isinstance(value, bool):
        return value
    lowered = str(value).strip().lower()
    if lowered in ("true", "1", "yes"):
        return True
    if lowered in ("false", "0", "no"):
        return False
    raise ApiError(400, f"{name} must be true or false")

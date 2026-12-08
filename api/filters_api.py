"""/api/filters: the signed-in user's saved job filters (table saved_filters)."""
import azure.functions as func

from shared import db as dbmod
from shared.auth import current_user_id
from shared.http import (ApiError, bool_param, handle_errors, int_param, json_response,
                         read_json)
from shared.scoring import DEFAULT_MIN_SCORE, split_csv

bp = func.Blueprint()

_COLUMNS = "id, name, keywords, locations, remote_only, min_score, alerts_enabled, created_at"
# field -> (max length for text fields, kind)
_FIELDS = {
    "name": (100, "text"),
    "keywords": (500, "csv"),
    "locations": (500, "csv"),
    "remote_only": (None, "bool"),
    "min_score": (None, "score"),
    "alerts_enabled": (None, "bool"),
}


def _clean(body, partial):
    """Validate a create (partial=False) or update (partial=True) body."""
    values = {}
    for field, (max_len, kind) in _FIELDS.items():
        if field not in body:
            continue
        raw = body[field]
        if kind == "text":
            value = str(raw or "").strip()
            if not value:
                raise ApiError(400, f"{field} can't be empty")
        elif kind == "csv":
            # Accept "a,b" or ["a", "b"]; store comma separated like the worker reads it
            value = ",".join(split_csv(raw)) or None
        elif kind == "bool":
            value = bool_param(raw, field)
            if value is None:
                raise ApiError(400, f"{field} must be true or false")
        else:
            value = int_param(raw, field, minimum=0, maximum=100)
            if value is None:
                raise ApiError(400, f"{field} must be a number from 0 to 100")
        if max_len and value and len(value) > max_len:
            raise ApiError(400, f"{field} must be at most {max_len} characters")
        values[field] = value
    if not partial and "name" not in values:
        raise ApiError(400, "name is required")
    if partial and not values:
        raise ApiError(400, "Nothing to update. Send one of: " + ", ".join(_FIELDS))
    return values


def _shape(row):
    row["remote_only"] = bool(row["remote_only"])
    row["alerts_enabled"] = bool(row["alerts_enabled"])
    return row


def _get_owned(db, filter_id, user_id):
    row = db.one(f"SELECT {_COLUMNS} FROM saved_filters WHERE id = ? AND user_id = ?",
                 (filter_id, user_id))
    if row is None:
        raise ApiError(404, f"Filter {filter_id} not found")
    return _shape(row)


@bp.route(route="filters", methods=["GET", "POST"])
@handle_errors
def filters(req: func.HttpRequest) -> func.HttpResponse:
    if req.method == "POST":
        values = _clean(read_json(req), partial=False)
        with dbmod.open_db() as db:
            user_id = current_user_id(req, db)
            new_id = db.scalar(
                "INSERT INTO saved_filters "
                "(user_id, name, keywords, locations, remote_only, min_score, alerts_enabled) "
                "OUTPUT INSERTED.id VALUES (?, ?, ?, ?, ?, ?, ?)",
                (user_id, values["name"], values.get("keywords"), values.get("locations"),
                 1 if values.get("remote_only") else 0,
                 values.get("min_score", DEFAULT_MIN_SCORE),
                 0 if values.get("alerts_enabled") is False else 1),
            )
            created = _get_owned(db, int(new_id), user_id)
        return json_response(created, 201)

    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
        rows = db.all(f"SELECT {_COLUMNS} FROM saved_filters WHERE user_id = ? "
                      "ORDER BY created_at, id", (user_id,))
    return json_response({"filters": [_shape(r) for r in rows]})


@bp.route(route="filters/{id}", methods=["GET", "PUT", "PATCH", "DELETE"])
@handle_errors
def filter_by_id(req: func.HttpRequest) -> func.HttpResponse:
    filter_id = int_param(req.route_params.get("id"), "id", minimum=1)

    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)

        if req.method == "GET":
            return json_response(_get_owned(db, filter_id, user_id))

        if req.method == "DELETE":
            deleted = db.execute("DELETE FROM saved_filters WHERE id = ? AND user_id = ?",
                                 (filter_id, user_id))
            if not deleted:
                raise ApiError(404, f"Filter {filter_id} not found")
            return json_response({"deleted": filter_id})

        # PUT and PATCH both take only the fields that change
        values = _clean(read_json(req), partial=True)
        _get_owned(db, filter_id, user_id)
        for key in ("remote_only", "alerts_enabled"):
            if key in values:
                values[key] = 1 if values[key] else 0
        assignments = ", ".join(f"{field} = ?" for field in values)  # names from _FIELDS only
        db.execute(f"UPDATE saved_filters SET {assignments} WHERE id = ? AND user_id = ?",
                   list(values.values()) + [filter_id, user_id])
        return json_response(_get_owned(db, filter_id, user_id))

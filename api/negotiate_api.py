"""POST /api/negotiate: connection info for live job alerts (SignalR).

The browser's SignalR client calls this first:
    new signalR.HubConnectionBuilder().withUrl("/api").build()
and gets back {url, accessToken} for hub "alerts", scoped to the signed-in
user, so each user only receives their own "newMatch" messages.
"""
import logging

import azure.functions as func

from shared import db as dbmod
from shared import signalr
from shared.auth import current_user_id
from shared.http import ApiError, handle_errors, json_response

log = logging.getLogger(__name__)
bp = func.Blueprint()


@bp.route(route="negotiate", methods=["GET", "POST"])
@handle_errors
def negotiate(req: func.HttpRequest) -> func.HttpResponse:
    with dbmod.open_db() as db:
        user_id = current_user_id(req, db)
    try:
        info = signalr.connection_info(user_id)
    except ValueError:
        log.error("%s is not a valid SignalR connection string", signalr.CONNECTION_SETTING)
        info = None
    if info is None:
        raise ApiError(503, "Live alerts are not configured")
    return json_response(info)

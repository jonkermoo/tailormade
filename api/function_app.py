"""User-facing HTTP API, deployed as the Static Web Apps managed API.

Each group of endpoints lives in its own module as a Blueprint; this file
only registers them. See docs/api.md for the request and response shapes.
"""
from datetime import datetime, timezone

import azure.functions as func

from applications_api import bp as applications_bp
from filters_api import bp as filters_bp
from jobs_api import bp as jobs_bp
from negotiate_api import bp as negotiate_bp
from resumes_api import bp as resumes_bp
from shared.http import json_response
from tailor_api import bp as tailor_bp

app = func.FunctionApp(http_auth_level=func.AuthLevel.ANONYMOUS)
app.register_functions(jobs_bp)
app.register_functions(filters_bp)
app.register_functions(applications_bp)
app.register_functions(tailor_bp)
app.register_functions(negotiate_bp)
app.register_functions(resumes_bp)


@app.route(route="health", methods=["GET"])
def health(req: func.HttpRequest) -> func.HttpResponse:
    body = {"status": "ok", "time": datetime.now(timezone.utc).isoformat()}
    return json_response(body)

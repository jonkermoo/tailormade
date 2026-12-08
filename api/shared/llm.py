"""Chat-completion call for the tailor, over plain HTTPS (no SDK).

App settings (names from Dylan's SWA setup):
    AZURE_OPENAI_ENDPOINT    e.g. https://tailormade-openai.openai.azure.com/
    AZURE_OPENAI_KEY         the key (never logged)
    AZURE_OPENAI_DEPLOYMENT  the deployment name, e.g. gpt-4o-mini
    AZURE_OPENAI_API_VERSION optional, default below

If the endpoint is not an Azure OpenAI / AI Services host (for example the
GitHub Models fallback, https://models.inference.ai.azure.com), the call is
sent OpenAI-style instead: POST {endpoint}/chat/completions with a Bearer
token and "model" = AZURE_OPENAI_DEPLOYMENT.
"""
import os

import requests

from .http import ApiError

DEFAULT_API_VERSION = "2024-10-21"
_AZURE_HOSTS = (".openai.azure.com", ".cognitiveservices.azure.com", ".services.ai.azure.com")


def settings():
    endpoint = (os.environ.get("AZURE_OPENAI_ENDPOINT") or "").strip().rstrip("/")
    key = os.environ.get("AZURE_OPENAI_KEY") or ""
    deployment = (os.environ.get("AZURE_OPENAI_DEPLOYMENT") or "").strip()
    if not (endpoint and key and deployment):
        raise ApiError(503, "Tailoring is not configured yet (AZURE_OPENAI_* settings)")
    return endpoint, key, deployment


def _is_azure(endpoint):
    host = endpoint.split("://", 1)[-1].split("/", 1)[0].lower()
    return host.endswith(_AZURE_HOSTS)


def chat_json(system, user, timeout=25, temperature=0.2, max_tokens=1500, post=requests.post):
    """Send one system + user message, ask for a JSON object, return the reply text."""
    endpoint, key, deployment = settings()
    body = {
        "messages": [{"role": "system", "content": system},
                     {"role": "user", "content": user}],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "response_format": {"type": "json_object"},
    }
    if _is_azure(endpoint):
        version = os.environ.get("AZURE_OPENAI_API_VERSION") or DEFAULT_API_VERSION
        url = f"{endpoint}/openai/deployments/{deployment}/chat/completions?api-version={version}"
        headers = {"api-key": key}
    else:
        url = f"{endpoint}/chat/completions"
        headers = {"Authorization": f"Bearer {key}"}
        body["model"] = deployment

    try:
        res = post(url, json=body, headers=headers, timeout=timeout)
    except requests.RequestException as exc:
        raise ApiError(502, f"The AI model did not answer ({type(exc).__name__})")
    if res.status_code == 429:
        raise ApiError(503, "The AI model is busy. Try again in a minute.")
    if res.status_code >= 400:
        raise ApiError(502, f"The AI model returned an error ({res.status_code})")
    try:
        return res.json()["choices"][0]["message"]["content"] or ""
    except (ValueError, KeyError, IndexError, TypeError):
        raise ApiError(502, "The AI model sent an unexpected reply")

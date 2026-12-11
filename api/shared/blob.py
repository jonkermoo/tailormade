"""Tailored resume PDFs in Blob Storage.

The container (BLOB_RESUMES_CONTAINER, default "resumes") is private. The
API hands out a read-only SAS link that expires, signed with the account key
from BLOB_CONNECTION_STRING.
"""
import os
from datetime import datetime, timedelta, timezone

LINK_HOURS = 24


def _container():
    return os.environ.get("BLOB_RESUMES_CONTAINER") or "resumes"


def _service():
    conn_str = os.environ.get("BLOB_CONNECTION_STRING")
    if not conn_str:
        raise RuntimeError("BLOB_CONNECTION_STRING is not set")
    from azure.storage.blob import BlobServiceClient  # only loaded when used

    return BlobServiceClient.from_connection_string(conn_str)


def upload_file(blob_path, data, content_type):
    from azure.storage.blob import ContentSettings

    client = _service().get_blob_client(_container(), blob_path)
    client.upload_blob(data, overwrite=True,
                       content_settings=ContentSettings(content_type=content_type))


def upload_pdf(blob_path, data):
    upload_file(blob_path, data, "application/pdf")


def pdf_url(blob_path, now=None):
    """A read-only link to the PDF, valid for LINK_HOURS, or None."""
    if not blob_path:
        return None
    from azure.storage.blob import BlobSasPermissions, generate_blob_sas

    service = _service()
    now = now or datetime.now(timezone.utc)
    token = generate_blob_sas(
        account_name=service.account_name,
        container_name=_container(),
        blob_name=blob_path,
        account_key=service.credential.account_key,
        permission=BlobSasPermissions(read=True),
        start=now - timedelta(minutes=5),
        expiry=now + timedelta(hours=LINK_HOURS),
    )
    return f"{service.get_blob_client(_container(), blob_path).url}?{token}"

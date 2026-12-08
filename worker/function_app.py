"""Background worker: the crawler pipeline.

crawl_jobs (timer, once a day at 13:00 UTC)
    -> raw snapshot JSON to Blob Storage (container: raw-crawls)
    -> one message per job to Queue Storage (queue: jobs-to-process)
process_job (queue trigger)
    -> dedupe hash -> upsert into Azure SQL -> score against saved filters
    -> live alert over SignalR (hub "alerts", target "newMatch") when a job
       newly reaches a filter's min_score (see processor/alerts.py)
"""
import json
import os
import typing
import logging

import azure.functions as func

from crawler.run import crawl
from processor import alerts, db, pipeline

app = func.FunctionApp()


@app.timer_trigger(arg_name="timer", schedule="0 0 13 * * *", run_on_startup=False)
@app.blob_output(arg_name="snapshot",
                 path="raw-crawls/{DateTime}.json",
                 connection="AzureWebJobsStorage")
@app.queue_output(arg_name="outbox",
                  queue_name="jobs-to-process",
                  connection="AzureWebJobsStorage")
def crawl_jobs(timer: func.TimerRequest,
               snapshot: func.Out[str],
               outbox: func.Out[typing.List[str]]) -> None:
    raw, jobs = crawl()
    snapshot.set(json.dumps(raw))
    outbox.set([json.dumps(job) for job in jobs])
    logging.info("Crawl finished: %d jobs queued, %d source errors",
                 len(jobs), len(raw["errors"]))


@app.queue_trigger(arg_name="msg",
                   queue_name="jobs-to-process",
                   connection="AzureWebJobsStorage")
def process_job(msg: func.QueueMessage) -> None:
    job = json.loads(msg.get_body().decode("utf-8"))
    repo = db.connect()
    try:
        filters = pipeline.load_filters(repo)
        result = pipeline.process_job(repo, job, filters)
        repo.commit()
    except Exception:
        repo.rollback()
        raise  # the message is retried, then moved to the poison queue
    finally:
        repo.close()
    logging.info("%s job %d: %s | %s | %s (best score %s)",
                 result.status, result.job_id, job["company"], job["title"],
                 job["location"], result.best_score)

    # After the commit, so an alert never points at a job that was rolled back
    matches = alerts.build_alerts(result, filters)
    if not matches:
        return
    conn_str = os.environ.get(alerts.CONNECTION_SETTING)
    if not conn_str:
        logging.info("%d alert(s) not sent: %s not set", len(matches), alerts.CONNECTION_SETTING)
        return
    sent = alerts.send_alerts(matches, conn_str)
    logging.info("Sent %d/%d SignalR alert(s) for job %d", sent, len(matches), result.job_id)

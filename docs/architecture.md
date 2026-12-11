# Architecture

## As built (December 2026)

```mermaid
flowchart LR
    user([Browser])
    gh[GitHub repo<br/>jonkermoo/tailormade]

    subgraph actions[GitHub Actions]
        swawf[swa.yml<br/>build on PR, deploy on main]
        wkwf[worker.yml<br/>pytest, deploy on main]
    end

    subgraph swa[Static Web App tailormade-swa · Free · centralus]
        react[React app<br/>frontend/ → dist]
        api[Managed API, Python<br/>api/ : jobs, filters,<br/>applications, tailor]
        auth[GitHub sign-in<br/>/.auth/login/github]
    end

    subgraph worker[Function App tailormadefunction · Flex Consumption · belgiumcentral]
        crawl[crawl_jobs<br/>timer, daily]
        proc[process_job<br/>queue trigger]
    end

    subgraph storage[Storage tailormadeblob]
        raw[(Blob raw-crawls)]
        resumes[(Blob resumes)]
        queue[[Queue jobs-to-process]]
    end

    sql[(Azure SQL tailormade-db<br/>free offer, serverless · centralus)]
    openai[Azure OpenAI tailormade-openai<br/>centralus]
    signalr[SignalR Service tailormade-signalr<br/>Free, serverless · centralus]
    sources[Greenhouse · Lever APIs<br/>Adzuna, USAJobs: code ready,<br/>waiting on API keys]
    mi[Managed identity<br/>tailormade-gh-deploy<br/>OIDC, worker only]

    user -->|HTTPS| react
    user --> auth
    react -->|/api/*, signed in| api
    api --> sql
    api -->|tailor prompt| openai
    api -->|resume PDF| resumes
    user -. live alerts .- signalr

    crawl --> sources
    crawl --> raw
    crawl --> queue
    queue --> proc
    proc --> sql
    proc -->|score ≥ 70| signalr

    gh --> swawf
    gh --> wkwf
    swawf -->|deployment token, no OIDC| swa
    wkwf -->|azure/login| mi
    mi -->|Website Contributor| worker
```

Everything is in resource group `tailormade` on the Azure for Students subscription. Storage and the worker are in belgiumcentral; SQL, the Static Web App, OpenAI, SignalR and the deploy identity are in centralus. `infra/main.bicep` describes the same resources; it is documentation and must not be deployed as is (see the warning at the top of that file).

What runs live today, and what is built but not yet run live:
- **Live:** the daily crawl of Greenhouse and Lever boards, the queue processor (dedupe, score, save to SQL), the job feed, saved filters and GitHub sign-in. Known issue: saving a filter with Min score left blank fails, because the frontend sends `min_score: null` and the API rejects it.
- **Built and tested, not yet run live:** live alerts through SignalR, the resume tailor (Azure OpenAI and the PDF in Blob `resumes`) and the application tracker. Unit tests cover them; none has been run end to end on the deployed site.
- **Code ready, waiting on API keys:** the Adzuna and USAJobs fetchers in `worker/crawler/sources.py`.
- Greenhouse postings are stored without a description (the crawler doesn't request it), so their keyword match uses the title only and Tailor has no posting text to work from. Lever postings include one.

Deploys: `swa.yml` deploys the React app and the managed API with the SWA deployment token. Only `worker.yml` signs in to Azure with OIDC, through `tailormade-gh-deploy`.

Sign-in: `/api/*` needs the `authenticated` role (GitHub login) except `/api/health`. The API reads the user from the `x-ms-client-principal` header that Static Web Apps adds.

## Original design

![Architecture diagram](architecture/tailormade-architecture.png)

## Following one job through the system

1. **Crawl.** The worker's timer function `crawl_jobs` runs once a day (13:00 UTC). Each run wakes the free-tier Azure SQL database, so a more frequent schedule would use up its monthly free compute. It calls the Greenhouse and Lever public job board APIs for a configured list of companies, plus Adzuna search when a key is set.
2. **Snapshot.** The raw responses from that run are saved as one JSON file in Blob Storage (`raw-crawls/`). This lets us debug a bad run or replay it without calling the APIs again.
3. **Queue.** Each job is normalized into a common shape and put on the `jobs-to-process` queue as its own message, so one bad posting can't break the whole run and the processor can scale out.
4. **Process.** `process_job` computes the dedupe hash: SHA-256 of normalized company, title and city. The `jobs` table has a UNIQUE index on that hash, so the same posting found on two sites becomes one job with two rows in `job_sources`.
5. **Score and alert.** The job is scored against every user's saved filters. A score of 70 or higher sends a SignalR message, and the dashboard shows a live toast.
6. **Tailor.** In the dashboard the user clicks **Tailor** on a job. The API sends the user's profile and the job description to Azure OpenAI, which returns rewritten resume bullets, a match score and missing skills. The PDF is saved to Blob Storage and a `resume_versions` row links it to the application.

## Why these services

| Choice | Reason |
|---|---|
| Azure Functions (consumption) | We only pay while the crawler or an API call runs. Timer and queue triggers are built in. |
| Static Web Apps (Free) | Hosts the React build, includes managed API functions and sign-in with no extra code. |
| Azure SQL Database (free offer) | Relational data and filter queries; the free offer does not expire after 12 months like the Postgres free tier. |
| Queue Storage | Cheapest Azure queue; enough for our volume. |
| Blob Storage | Raw snapshots, uploaded resumes and generated PDFs. |
| SignalR Service (Free) | Real-time alerts in the browser; replaces SMS based on instructor feedback. |
| Azure OpenAI | Resume tailoring is our differentiator; keeps the whole stack on Azure. |
| Key Vault | Secrets stay out of code and app settings use managed identity. |

## Job sources

We only use official, public APIs. LinkedIn, Glassdoor and Handshake forbid scraping in their terms, so they are out.

| Source | Auth | Notes |
|---|---|---|
| Greenhouse job boards | None | Many tech companies; direct company postings |
| Lever postings | None | Same idea as Greenhouse |
| Adzuna | Free app id and key | Broad search across employers, limited daily calls |

## Estimated monthly cost

| Service | Estimate |
|---|---|
| Static Web Apps (Free) | $0 |
| Functions (consumption free grant) | $0 |
| Azure SQL Database (free offer) | $0 |
| Storage (blobs + queue) | under $1 |
| SignalR Service (Free) | $0 |
| Azure OpenAI (gpt-4o-mini) | $1–4 |
| Key Vault, Application Insights | under $1 |
| **Total** | **about $1–5** |

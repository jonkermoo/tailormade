# TailorMade

Find jobs, see how well you fit each one, and send a resume tailored to it, all in one place.

Job seekers bounce between LinkedIn, Handshake, company career pages and spreadsheets, and lose track of what they applied to and which resume they sent. TailorMade pulls postings from public job board APIs into one feed, scores each one against your saved searches, and alerts you live when a strong match appears. On any job you can click **Tailor** to get a resume rewritten for that posting, with a match score and a list of skills the posting asks for that you don't list. The application tracker keeps the exact resume version you sent with each application.

## Features

**In scope this semester**

- Job feed built from Greenhouse, Lever and Adzuna (official APIs only, no scraping)
- Duplicate detection across sources
- Saved filters and a match score for each job
- Live in-app alerts for high matches (Azure SignalR)
- Application tracker board: Saved, Applied, Interview, Offer
- Resume tailoring with Azure OpenAI, exported to PDF and linked to the application

**Future work**

- Browser extension for one-click tracking
- Email digest
- Interview prep notes per application

## Architecture

![Architecture diagram](docs/architecture/tailormade-architecture.png)

| Part        | Azure service                           | What it does                                         |
| ----------- | --------------------------------------- | ---------------------------------------------------- |
| `frontend/` | Static Web Apps (Free)                  | React dashboard, built-in sign-in                    |
| `api/`      | SWA managed Functions (Python)          | Jobs, filters, tracker and tailoring endpoints       |
| `worker/`   | Function App (Python, Flex Consumption) | Timer crawler once a day, queue processor            |
| `db/`       | Azure SQL Database (free offer)         | Jobs, users, filters, applications, resume versions  |
|             | Blob Storage                            | Raw crawl snapshots, uploaded resumes, tailored PDFs |
|             | Queue Storage                           | Hands each crawled job to the processor              |
|             | SignalR Service (Free)                  | Pushes live alerts to the dashboard                  |
|             | Azure OpenAI                            | Resume tailoring and skill-gap analysis              |
|             | Key Vault, Application Insights         | Secrets and monitoring                               |
| `.github/`  | GitHub Actions                          | Build, test and deploy                               |

More detail: [docs/architecture.md](docs/architecture.md). The editable diagram is [docs/architecture/tailormade-architecture.drawio](docs/architecture/tailormade-architecture.drawio).

## Repository layout

```
frontend/   React + Vite app
api/        User-facing HTTP API (Azure Functions, Python)
worker/     Crawler and job processor (Azure Functions, Python)
db/         SQL schema
infra/      Bicep templates for Azure resources
docs/       Architecture notes, diagram, branching strategy
.github/    Workflows, PR and issue templates
```

## Team

| Name             | Role                | Owns                                                                               |
| ---------------- | ------------------- | ---------------------------------------------------------------------------------- |
| Johnny Zhu       | Backend developer   | Worker: crawler, queue processing, dedupe, scoring, live alerts. Azure deployment. |
| Lina Romero      | Backend developer   | API: jobs and filter endpoints, tracker, resume tailoring                          |
| Ebulo Mejia      | Database developer  | Schema, indexes, seed data, filter queries                                         |
| Ayomide Ogunbode | Front-end developer | Job feed, tracker board, resume builder UI, live alerts                            |
| Joshua Okeke     | Cloud architect     | Job source APIs and terms, tailoring prompts, cost estimate, testing               |
| Dylan Wu         | Flex                | CI/CD, infrastructure templates, diagram, presentation                             |

## Local setup

**Quick start (site + API with local sign-in).** One script sets everything up, another runs it. Both tell you what to install if a tool is missing.

| | Set up once | Run |
|---|---|---|
| macOS | `./setup.sh` | `./start.sh` |
| Windows | `powershell -ExecutionPolicy Bypass -File .\setup.ps1` | `powershell -ExecutionPolicy Bypass -File .\start.ps1` |

Then put the `local.settings.json` you were sent into `api/` and open http://localhost:4280. The Static Web Apps CLI (configured in `swa-cli.config.json`) sits in front of the API (port 7071) and the site (port 5173), and imitates GitHub sign-in: click Sign in and type any username. The API needs ODBC Driver 18 for SQL Server, and the database firewall must allow your IP.

The steps below do the same by hand, plus the worker.

You need Git, Node.js 20+, Python 3.11+, [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local) and [Azurite](https://learn.microsoft.com/azure/storage/common/storage-use-azurite) (the local storage emulator).

```bash
git clone <repo-url>
cd tailormade
```

**Frontend**

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

**API**

```bash
cd api
python -m venv .venv
.venv/Scripts/activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp local.settings.example.json local.settings.json
func start                      # http://localhost:7071/api/health
```

**Worker**

```bash
cd worker
python -m venv .venv
.venv/Scripts/activate
pip install -r requirements-dev.txt
cp local.settings.example.json local.settings.json
pytest                          # unit tests
python -m crawler.run           # one crawl, prints what it found
python -m processor.demo        # sample crawl -> dedupe -> database -> scores
azurite --silent --location .azurite   # in a second terminal
func start                      # runs the timer and queue functions
```

To trigger the crawler without waiting for the timer while `func start` is running:

```bash
curl -X POST http://localhost:7071/admin/functions/crawl_jobs -H "Content-Type: application/json" -d "{}"
```

How the queue processor handles each job (`worker/processor/`):

1. Recomputes the dedupe hash (normalized company + title + city, SHA-256).
2. Upserts into `jobs` and `job_sources` from `db/schema.sql`. A job already in `jobs` (same hash) is not inserted again; the new site is added as another `job_sources` row.
3. Scores the job 0 to 100 against each saved filter with alerts on: keywords 40, location/remote 25, posting recency 20, seniority 15. The weights are explained in `processor/scoring.py`.

**Database:** set `SQL_CONNECTION_STRING` in `local.settings.json` (or the Function App settings) to use Azure SQL. If it is empty, the worker falls back to a local SQLite file at `worker/.local/tailormade.db` (override with `LOCAL_SQLITE_PATH`) with the same tables, so everything runs before Azure SQL is provisioned. `python -m processor.demo` always starts a fresh `worker/.local/demo.db` unless the connection string is set. Use `--live` to crawl the real APIs instead of the bundled sample.

Secrets (Adzuna key, SQL connection string) go only in `local.settings.json`, which is gitignored. Never commit real keys.

## Branching strategy

- `main` is protected: no direct pushes, every change comes through a pull request with at least one review.
- Branch names: `feature/<name>-<thing>`, for example `feature/johnny-crawler`. Use `fix/` for bug fixes.
- Keep branches short-lived and pull from `main` often.
- Progress is tracked on the GitHub Projects board; link each PR to its issue.

Details: [docs/branching.md](docs/branching.md).

## Our team

| Name            | Role                                   |
| --------------- | -------------------------------------- |
| Johnny Zhu      | Azure host (owns the resource group), repo owner |
| Ebulo Mejia     | Collaborator, Contributor on the resource group  |
| Dylan Wu        | Collaborator, Contributor on the resource group  |
| Joshua Okeke    | Collaborator, Contributor on the resource group  |
| Lina Romero     | Collaborator, Contributor on the resource group  |
| Ayomide Ogunbode | Collaborator, Contributor on the resource group |

## Pipeline starter (`counter/`)

`counter/` holds the course's counter starter app, used to set up our GitHub Actions to Azure pipeline before the real project code moves onto it. `counter/frontend/` deploys to an App Service Web App and `counter/api/` deploys to a Function App backed by Cosmos DB. Each folder has its own workflow in `.github/workflows/` that runs only when that folder changes. See [counter/README.md](counter/README.md).

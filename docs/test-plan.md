# Test plan

Owner: Joshua Okeke

How we check TailorMade works before the Dec 13 demo. There are three layers:

1. **Unit tests** for the worker logic, which run in CI, and for the API (`api/tests`), which run locally with `pytest` (CI only checks that the API imports).
2. **API checks** for each endpoint, run by hand against the local Functions host and then the deployed Static Web App.
3. **An end-to-end checklist** on the live site, run once everything is merged.

The last section lists what we deliberately don't test, and why.

## 1. Unit tests (worker)

The worker has a pytest suite in `worker/tests/`. GitHub Actions runs it on every PR and push that touches `worker/` (`.github/workflows/worker.yml`, Python 3.11).

Run it locally:

```bash
cd worker
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
pytest -q
```

| File | What it covers |
|---|---|
| `test_normalize.py` | Company suffixes dropped ("Inc", "LLC"); titles compared without case or punctuation; city-only locations; the same job on two sites gets the same SHA-256 dedupe hash, and a different city gets a different hash; Greenhouse and Lever payload parsing |
| `test_scoring.py` | Score always 0–100; a perfect match scores 100; an empty filter gives full points; a title keyword beats a description keyword; remote-only rejects onsite jobs; a remote job gets partial credit for a city filter; older postings score lower; an unknown date gets some credit; seniority one level off gets half; a saved-filter row becomes a filter |
| `test_upsert.py` | First sighting inserts a job plus its source; the same job on another site adds only a source; a recrawl only bumps `last_seen_at`; the same title in another city is a different job; each job is scored against each filter; the SQLite repository runs the same flow; a unique-key race is recorded as a duplicate, and other insert errors are not swallowed |
| `test_db.py` | Retries while the serverless database wakes up; does not retry a wrong password; gives up after the last attempt |

**Pass bar:** all green in CI on the PR before merge. New sources (USAJobs) come with a parsing test in `test_normalize.py` in the same style.

Also worth a manual run: `python -m processor.demo` processes the sample crawl end to end into a local SQLite file. Expect 10 postings to become 8 jobs, with 2 duplicates merged.

## 2. API tests (per endpoint)

Run each case twice:

- **locally:** `func start` in `api/` with the Vite proxy, using a fake `x-ms-client-principal` header;
- **deployed:** on the SWA URL while signed in, using the browser dev tools or the app itself.

Every error must come back as `{"error": "..."}` with the right status code (see `docs/api.md`).

To fake a signed-in user locally, base64-encode a principal and send it as a header:

```bash
P=$(printf '{"identityProvider":"github","userId":"test-user-1","userDetails":"testuser","userRoles":["authenticated"]}' | base64)
curl -s -H "x-ms-client-principal: $P" http://localhost:7071/api/applications
```

| Endpoint | Happy path | Edge and error cases |
|---|---|---|
| `GET /api/health` | 200, `status: ok` and a time | none |
| `GET /api/jobs` | 200, `count` equals the length of `jobs`, newest first; each job has `id, company, title, location, is_remote, posted_at, url` | `?q=engineer` only returns titles containing it (case-insensitive); `?location=`, `?remote=true`, `?filterId=` narrow the list; an unknown `filterId` gives 404; no matches gives `count: 0`, not an error |
| `GET /api/jobs/{id}` | 200 with `description` | unknown id gives 404; a non-numeric id gives 400 |
| `GET /api/filters` | 200, only the caller's filters | no principal header gives 401; another user's filters never appear |
| `POST /api/filters` | 201, returns the filter with `id`; defaults `min_score` 70 when the key is left out, `alerts_enabled` true | missing `name` gives 400; `min_score` outside 0–100 gives 400; `min_score: null` gives 400. **Known issue:** the frontend sends `null` when Min score is left blank, so saving from the app with a blank Min score fails |
| `GET /api/applications` | 200, the caller's applications with the nested `job` | empty board gives `applications: []`; another user's cards never appear |
| `POST /api/applications` | `{job_id}` gives 201, status `saved` | the same job twice gives 409; an unknown job gives 404; missing `job_id` gives 400 |
| `PATCH /api/applications/{id}` | changing `status` returns the updated row; moving to `applied` fills `applied_at`; `notes` save | an invalid status gives 400; someone else's application gives 404 (not 403, so ids aren't leaked) |
| `GET` / `PUT /api/profile` | `PUT` then `GET` round-trips the profile JSON | a body that isn't JSON gives 400 |
| `POST /api/tailor/{jobId}` | 200 with `resume_version_id`, `missing_skills`, the tailored text and a `pdf_url` that opens a one-page PDF; a `resume_versions` row exists and the application links to it | no profile gives 400 with a clear message; unknown job gives 404; the model returns broken JSON twice gives 502 (simulate by pointing at a bad deployment name locally) |

### Checks on the tailor output

Run the tailor on the demo user against three different jobs:

- **Every employer, title and date** in the PDF appears exactly in the base resume. Nothing is invented.
- **No new numbers:** no metric shows up that the resume doesn't have.
- **`missing_skills` makes sense:** it names things the posting asks for and the resume lacks, and none of them also appear under Skills.
- **The PDF fits on one page,** and characters like `&`, `<` and accents display correctly.

## 3. End-to-end checklist (deployed SWA)

Run on the production SWA URL in a private window, after all PRs are merged. Do a full pass the night before the demo and again on the morning of Dec 13. Tick each item and note anything broken in the group chat.

| # | Step | Expected |
|---|---|---|
| 1 | Open the site signed out | Landing page loads; `/api/*` calls are refused (401) or the page asks you to sign in |
| 2 | Click **Sign in with GitHub** | GitHub consent, then back on the site with your name shown |
| 3 | Open the job feed | Real jobs from SQL (not the sample data), from Greenhouse and Lever, newest first. Cards show a score only once a Min score is set (step 4) |
| 4 | Filter: keyword + location + remote, then set a Min score | Without a Min score the list narrows. With one, jobs are ranked by score and keyword/location add points instead of hiding jobs. Clearing the filter brings jobs back |
| 5 | Save the filter **with a Min score filled in**, reload the page, load it | The saved filter comes back after reload (a blank Min score fails, see the known issue above) |
| 6 | Click **Save** on a job | The card appears in **Saved** on the tracker |
| 7 | Drag or move the card to **Applied**, then **Interview** | The status persists after a reload; the applied date is set |
| 8 | Click **Tailor** on that job (use a Lever job: Greenhouse jobs are stored without a description) | Within about 20 s: tailored summary/bullets and a missing-skills list appear |
| 9 | Open the PDF link | A one-page PDF downloads from Blob, with the tailored content and no invented employers |
| 10 | Check the tracker card | It shows the tailored resume version |
| 11 | Trigger an alert: run the crawler (or drop a seeded posting on the queue) for a job that scores ≥ 70 on your saved filter | An alert toast appears live without reloading |
| 12 | Sign out | Name disappears; API calls fail again |
| 13 | Sign in as a second GitHub user | None of the first user's filters, applications or resumes are visible |

Also check, once:

- The GitHub Actions run for the last merge to `main` is green, and it deployed both the SWA and the worker.
- The SWA app settings and the worker settings hold no secret in plain text that should be a Key Vault reference (if Key Vault shipped).
- Application Insights shows the crawler's last timer run (daily, 13:00 UTC) without errors.

## 4. What we deliberately don't test

| Not tested | Why |
|---|---|
| Automated UI/browser tests (Playwright, Cypress) | Five-week class project; the manual checklist above covers the demo paths, and the UI changes too often to keep scripts green |
| Load and performance | Free tiers (SWA Free, SignalR Free at 20 connections, serverless SQL) are the real limit, not our code; a demo has a handful of users |
| API unit tests in CI | `api/tests` exists and passes locally, but `swa.yml` only checks that the API imports; adding `pytest` there is future work |
| Quality of the LLM's writing | We can't assert good writing. We only check the hard rules: valid JSON, no invented facts, one page |
| Live third-party job APIs in CI | Adzuna and USAJobs need keys and have quotas; tests use saved sample payloads instead |
| Azure outages and region failover | Out of our control; the demo script has a fallback (recorded video) |
| Accessibility and cross-browser beyond Chrome and Safari | Not a course requirement; noted as future work |
| Security testing beyond "users can only see their own data" | Auth is SWA's built-in GitHub login; we test isolation (step 13), not the login provider |

# Demo script (Dec 13)

Owner: Joshua Okeke. Target length: **6.5 minutes** (hard stop at 7).

One laptop drives the whole demo; each speaker tells the driver what to click. Dylan drives, since Dylan set up most of the Azure portal tabs.

## Before we start (T−15 min)

- [ ] Signed in on the production SWA URL in Chrome as the **demo GitHub user**. That user has the seeded base resume and a saved filter, **"Junior backend"**, with alerts on and `min_score` 70. Type 70 in Min score when you save it: saving with Min score left blank fails (the frontend sends `min_score: null` and the API rejects it).
- [ ] The tracker already has a card in every column (seed data), so it doesn't look empty.
- [ ] Tabs open, in this order:
  1. the SWA app;
  2. the architecture diagram (`docs/architecture/tailormade-architecture.png`);
  3. the Azure portal resource group `tailormade`;
  4. SQL query editor (signed in) with `db/queries.sql` pasted;
  5. Storage account → container `resumes`;
  6. Function App (worker) → Functions list;
  7. GitHub repo → Pull requests (closed) and Actions.
- [ ] One **Tailor** run done in the last 10 minutes, on a **Lever** job (Spotify, Palantir), to warm up the API and the model. The serverless SQL also wakes up from this. Don't tailor a Greenhouse job (Stripe, Discord): those are stored without a description, so the model has no posting to tailor to.
- [ ] **Not yet run live** (as of Dec 11): Tailor, the tracker save and the alert toast are built and unit-tested but have never been run on the deployed site. Run each one on Dec 12. Cut any that fails (see Cut rules).
- [ ] Backup video (recorded after the final end-to-end test) open in a second window, paused at 0:00.
- [ ] Phone hotspot ready in case the room Wi-Fi blocks GitHub login.
- [ ] Do Not Disturb on; browser zoom 125%.

## Run-through

| Time | Speaker | Requirement | What happens on screen | What they say (key points, not a script to read) |
|---|---|---|---|---|
| 0:00–0:40 | **Dylan** | Overview | Architecture diagram | Job hunting is scattered: postings on five sites, a spreadsheet of applications, one resume for everything. TailorMade puts the feed, tracker and tailored resumes in one place. Walk the diagram left to right: React app → API → SQL / Blob / OpenAI; worker → queue → SQL → SignalR. |
| 0:40–1:30 | **Ayomide** | **3.4 React on Static Web Apps** | SWA app: sign in with GitHub, job feed | React + Vite on Static Web Apps Free. Sign-in is SWA's built-in GitHub auth, and the API only sees requests from signed-in users. Show the feed: real jobs from Greenhouse and Lever. Apply the saved filter "Junior backend": with a Min score set, each card shows its match score and the list is ranked by it. Keyword and location add points there; they don't hide jobs. |
| 1:30–2:30 | **Johnny** (+ Joshua 15 s) | **3.1 Azure Functions**, **3.6 automation** | Function App → `crawl_jobs` (timer) and `process_job` (queue) → Monitor tab, last run | Two Function Apps: the SWA-managed API, and the worker. A timer trigger crawls daily at 13:00 UTC and puts each posting on a Storage queue. A queue trigger normalizes it, dedupes it across sources with a SHA-256 of company, title and city, and scores it 0–100 against every saved filter. **Joshua:** we only use official APIs, within their terms. Greenhouse and Lever are live; Adzuna and USAJobs are coded and waiting on API keys. Details are in `docs/sources.md`. |
| 2:30–3:20 | **Ebulo** | **3.2 Azure SQL** | Query editor: run the job-filter query, then `SELECT` from `applications` | Azure SQL serverless free offer. Eight tables: users, jobs, job_sources, saved_filters, job_scores, resumes, resume_versions, applications. One job row can have many sources, so duplicates collapse. Indexes on the feed and the tracker. Run the filter query live; the results match what the app showed. |
| 3:20–4:00 | **Ayomide** | 3.2 (via the app) | SWA app: **Save** a job, then move the card Saved → Applied → Interview, then reload | The tracker writes through the API to SQL. Reload, and the card stays where it was, with the applied date filled in. |
| 4:00–5:10 | **Lina** | **3.7 Azure OpenAI**, **3.3 Blob Storage** | Click **Tailor** on the same job (a Lever job) → tailored summary, bullets and missing skills → open the PDF → Storage `resumes` container shows the new blob | `POST /api/tailor` sends the base resume and the posting to Azure OpenAI with our prompt, which returns strict JSON. Guardrail: it can only reword what's in the resume; it never invents an employer, degree or date. What the job wants and you lack becomes "missing skills". The JSON fills an HTML template, xhtml2pdf turns it into a PDF, and the PDF lands in Blob. The tracker card now links that exact version. |
| 5:10–5:50 | **Johnny** | **3.8 SignalR** | Run the crawler (Function App → `crawl_jobs` → Test/Run), or drop the prepared high-match posting on the queue → toast appears in the app | When a job scores 70 or more on a saved filter with alerts on, the worker pushes a message through Azure SignalR (Free), and the dashboard shows a toast live, with no refresh. |
| 5:50–6:30 | **Dylan** | **3.5 GitHub**, **3.6 automation** | GitHub: closed PRs list, branch protection, Actions runs | Everyone worked on `feature/<name>-<thing>` branches. `main` needs one approving review on a PR, but admins can still merge without one, so don't say every change was reviewed. On PRs, GitHub Actions runs the worker's pytest suite (when `worker/` changes) and builds the frontend and checks the API imports (when `frontend/` or `api/` change). On merge to `main` it deploys both: the worker signs in with OIDC (no stored publish profile), and the SWA deploys with its deployment token. |
| 6:30–6:50 | **Joshua** | Wrap-up | Back to the app | Testing: unit tests in CI, per-endpoint API checks, and an end-to-end checklist (`docs/test-plan.md`). Next: email digest, browser extension. Thanks, questions. |

Each speaker hands off with the next speaker's name ("Ebulo will show where that lives"), so there's no dead air.

## Fallbacks (if something live fails)

**Rule:** if a step doesn't respond within **10 seconds**, say "we'll show the recorded run", jump to that step in the backup video, then go back to live for the next step. Never debug on stage.

| What breaks | Fallback |
|---|---|
| Room Wi-Fi blocks GitHub sign-in | Switch to the phone hotspot (already paired). If it still fails, play the video from 0:40, then go live from the Azure portal tabs (already signed in) |
| SQL is cold and the feed spins | Talk through the diagram for 15 s while it wakes up (serverless resumes within about a minute). If it's still down, use the video for 0:40–1:30 and Ebulo shows the query editor (which also wakes it) |
| Tailor times out or returns an error | Show the PDF from the warm-up run (already in the `resumes` container), and Lina explains the flow on it. If Azure OpenAI is down, use the video. `api/shared/llm.py` can talk to GitHub Models if the endpoint setting is switched, but that has never been tried live, so don't switch it on stage |
| No alert toast within 10 s | Show the worker's Monitor log line for the SignalR send, then the toast in the video. SignalR is built but the toast hasn't been seen live yet: if it doesn't work in the Dec 12 run, **cut this step** and give the 40 s to Lina |
| Azure portal is slow | Use screenshots in the slide deck (one per resource) |
| Projector or laptop failure | Second laptop with the same tabs (Ebulo's), or play the full backup video from a phone |

## Cut rules

Only show what works live. If a feature doesn't work on the deployed site in the Dec 12 run (for example Tailor, the tracker or SignalR toasts), take it out of this script and the slides. Adzuna and USAJobs are not live, so name them only as "code ready, waiting on API keys". Don't mention it as "almost done". Re-time the demo after cuts so it stays between 5 and 7 minutes.

## Rehearsal

- Dec 12: one full timed run with the backup video, and every speaker present.
- Dec 13: one run with the end-to-end checklist (`docs/test-plan.md`, section 3) an hour before class.

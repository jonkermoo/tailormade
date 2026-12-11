# TailorMade API design

Owner: Lina Romero (backend API)

This doc lists every endpoint the frontend talks to, what it takes, and what it sends back. The goal is for the frontend and backend to agree on the shapes **before** we build them, so Ayomide can build screens without waiting on finished code.

Status key: ✅ built · 🛠 planned

## Basics

- **Base URL:** `/api` (locally `http://localhost:7071/api`; the Vite dev server forwards `/api` there, so the frontend can just call `/api/...`)
- **Format:** JSON in, JSON out
- **Who's calling:** Static Web Apps handles login. Every request after sign-in carries the user in the `x-ms-client-principal` header (base64 JSON with `userId`), and the API uses that to find, or on the first visit create, the row in `users` (`users.auth_user_id`). Users only ever see their own filters, applications and resumes. Without the header the API answers `401`, except locally: under `func start` (or with `DEV_AUTH_USER_ID` set) it uses a fixed dev user.
- **Database:** Azure SQL through `pyodbc` and ODBC Driver 18 (preinstalled on the Functions Python 3.11 Linux image that SWA managed functions run on). App setting `SQL_CONNECTION_STRING`. If the serverless database is still waking up, the API answers `503` with `"The database is waking up. Try again in a minute."`
- **Field names** match the columns in `db/schema.sql` (snake_case).
- **Errors** always look like this, with a matching status code (400, 401, 404, 409, 500, 502, 503):
  ```json
  { "error": "Job 42 not found" }
  ```

## Endpoints at a glance

| Method | Path | What it does | Sprint | Status |
|---|---|---|---|---|
| GET | `/api/health` | Check the API is up | 0 | ✅ |
| GET | `/api/jobs` | Job feed, with search, filters and paging | 0–1 | ✅ |
| GET | `/api/jobs/{id}` | One job, with full description | 1 | ✅ |
| GET | `/api/filters` | List my saved filters | 2 | ✅ |
| POST | `/api/filters` | Save a new filter | 2 | ✅ |
| GET · PATCH · DELETE | `/api/filters/{id}` | One saved filter: read, change, delete | 2 | ✅ |
| GET | `/api/applications` | My tracker board | 2 | ✅ |
| POST | `/api/applications` | Add a job to my board | 2 | ✅ |
| GET · PATCH · DELETE | `/api/applications/{id}` | One card: read, move / edit notes, remove | 2 | ✅ |
| GET | `/api/profile` | My base resume and profile | 3 | ✅ |
| PUT | `/api/profile` | Save my base resume and profile | 3 | ✅ |
| POST | `/api/profile/upload` | Read an uploaded PDF/Word resume into the form | 3 | ✅ |
| POST | `/api/tailor` | Tailor my resume to a job (text + PDF) | 3 | ✅ |
| GET | `/api/resume-versions/{id}` | One tailored version, with a fresh PDF link | 3 | ✅ |
| GET · POST | `/api/resumes` | My named resumes: list, create (blank, from an upload, or a copy for a job) | 4 | ✅ |
| GET · PATCH · DELETE | `/api/resumes/{id}` | One resume: read, rename / edit / make Main, delete | 4 | ✅ |
| POST | `/api/resumes/{id}/pdf` | Render that resume as a PDF, get a link | 4 | ✅ |
| GET | `/api/resumes/{id}/original` | Link to the file that was uploaded | 4 | ✅ |
| POST | `/api/resumes/{id}/suggest` | AI suggestions: line rewrites, saved as a list on the resume | 4 | ✅ |
| PATCH · DELETE | `/api/resumes/{id}/suggestions/{listId}` | Mark a suggestion kept / dismissed / open, or delete a list | 4 | ✅ |
| POST | `/api/negotiate` | Connect to live job alerts (SignalR) | 3 | ✅ |

## Jobs

### `GET /api/jobs` ✅

The main feed, read from Azure SQL (`jobs` joined to the first row in `job_sources`). Newest first.

| Query param | Example | Meaning |
|---|---|---|
| `q` | `data engineer` | Every word must appear in the title or company (case-insensitive) |
| `location` | `Seattle` | Location contains this |
| `remote` | `true` | `true` = remote jobs only, `false` = on-site only |
| `source` | `greenhouse,lever` | Found on one of these sources |
| `minScore` | `70` | Score each job 0–100 and keep only jobs at or above this (see below) |
| `filterId` | `3` | Score against one of my saved filters, using its `min_score` unless `minScore` is given |
| `page` | `1` | Page number, from 1 (default 1) |
| `pageSize` | `20` | Jobs per page, 1–100 (default 20) |

Response:
```json
{
  "count": 1,
  "total": 214,
  "page": 1,
  "pageSize": 20,
  "jobs": [
    {
      "id": 3,
      "company": "GitLab",
      "title": "Backend Engineer (Python)",
      "location": "Remote, US",
      "is_remote": true,
      "posted_at": "2026-10-29T17:15:00Z",
      "source": "greenhouse",
      "url": "https://boards.greenhouse.io/gitlab/jobs/123"
    }
  ]
}
```

- `count` is the number of jobs on this page; `total` is how many match across all pages.
- `posted_at` falls back to when we first saw the job if the source gave no date.
- `url` and `source` come from `job_sources` (the first place we found the job).

**Scoring.** With `minScore` or `filterId`, each job also has a `score` (0–100), and the list is sorted best match first. The score uses the same weights as the worker's alerts: keywords 40, location 25, recency 20, seniority 15. Without a saved filter, the keywords are the words in `q` and the location is `location`; in this mode `q` and `location` rank jobs instead of excluding them. The newest 500 jobs (after `source` and remote filters) are scored.

### `GET /api/jobs/{id}` ✅

Same fields as above, plus `description` (the full posting text the tailor needs) and `sources`, every place we found the job:
```json
{ "id": 3, "...": "...", "description": "We are looking for...",
  "sources": [ { "source": "greenhouse", "url": "https://..." }, { "source": "adzuna", "url": "https://..." } ] }
```

## Saved filters

Stored in the `saved_filters` table. The worker reads the same rows to send alerts when a new job scores at least `min_score`. A user only ever sees and changes their own filters; someone else's filter id returns `404`.

A filter looks like this:
```json
{
  "id": 1,
  "name": "Junior backend",
  "keywords": "backend,python",
  "locations": "Seattle,Remote",
  "remote_only": false,
  "min_score": 70,
  "alerts_enabled": true,
  "created_at": "2026-12-07T23:00:00Z"
}
```

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/filters` | – | `{ "filters": [ filter, ... ] }`, oldest first |
| POST | `/api/filters` | filter fields without `id`; only `name` is required | the new filter, `201` |
| GET | `/api/filters/{id}` | – | the filter |
| PATCH (or PUT) | `/api/filters/{id}` | only the fields that change | the updated filter |
| DELETE | `/api/filters/{id}` | – | `{ "deleted": 1 }` |

- `keywords` and `locations` may be sent as a comma-separated string or as a list (`["backend", "python"]`); they always come back as a string.
- Defaults: `remote_only` false, `min_score` 70, `alerts_enabled` true.
- Limits: `name` 1–100 characters, `keywords`/`locations` up to 500, `min_score` 0–100.

## Application tracker

Board columns follow the `status` values in the schema: `saved` → `applied` → `interview` → `offer` (or `rejected`). A user only ever sees and changes their own applications; anyone else's id returns `404`.

An application looks like this (same shape everywhere below):
```json
{
  "id": 12,
  "status": "applied",
  "notes": "Referred by a friend",
  "applied_at": "2026-11-20T15:00:00Z",
  "updated_at": "2026-11-20T15:00:00Z",
  "resume_version_id": 5,
  "job": { "id": 3, "company": "GitLab", "title": "Backend Engineer (Python)" }
}
```

### `GET /api/applications` ✅

`{ "applications": [ application, ... ] }`, most recently changed first.

### `POST /api/applications` ✅

Body: `{ "job_id": 3 }`. It starts in `saved`. Returns the new application with a `201`.
- Adding the same job twice returns `409` (unique rule on user + job).
- A `job_id` that doesn't exist returns `404`.

### `GET /api/applications/{id}` ✅

One application.

### `PATCH /api/applications/{id}` ✅

Send only what changed (`PUT` works the same way):
```json
{ "status": "interview", "notes": "Phone screen Friday" }
```
- `status`: one of the five above, otherwise `400`.
- `notes`: up to 2000 characters; `null` or `""` clears them.
- `resume_version_id`: link one of my tailored resumes to the card (`null` unlinks). Someone else's version returns `404`.
- Moving to `applied` fills in `applied_at` the first time. Every change sets `updated_at`.

Returns the updated application.

### `DELETE /api/applications/{id}` ✅

Removes the card and returns `{ "deleted": 12 }`. Tailored resumes made for it stay in history (their link to the card is cleared).

## Profile and resume tailor

### `GET /api/profile` · `PUT /api/profile` ✅

The base resume the tailor starts from, in the sections of Jake's resume. Both parts are optional on `PUT`:
- `profile`: an object stored in `users.profile_json`:
  `{ "name", "email", "phone", "location", "links": [], "education": [{ "school", "degree", "location", "dates", "details" }], "experience": [{ "title", "company", "location", "dates", "bullets": [] }], "projects": [{ "name", "tech", "dates", "bullets": [] }], "skills": { "languages", "frameworks", "tools", "libraries" }, "upload"?: { "blob_path", "filename", "uploaded_at" } }`.
  The API trims and caps it (`shared/resume_profile.py`). When it has experience, projects or skills, the API also rewrites the plain-text copy in `resumes.content` from it.
- `resume`: plain text for `resumes.content`, one base resume per user. That's what the model reads. Older clients sent this; if both are sent, this text wins.

```json
PUT /api/profile
{ "profile": { "name": "Sam Rivera", "email": "sam@umd.edu", "experience": [{ "title": "Data Intern", "company": "Greenway Foods", "dates": "2024", "bullets": ["Wrote SQL reports"] }] } }
```
Both methods return `{ "profile": {...} | null, "resume": { "id", "title", "content", "updated_at" } | null }`.

### `POST /api/profile/upload` ✅

Reads an uploaded resume into the `profile` sections above. **Nothing is saved:** the My resume form shows the result, and the user saves it with `PUT /api/profile`.
- Body: the raw file, a PDF or a Word `.docx`, at most 2 MB. The type is checked from the file's first bytes. Query: `filename` (optional, shown back).
- Steps:
  1. Pull out the text (`pypdf` or `python-docx`).
  2. Keep the original in the private `resumes` container at `{userId}/uploads/{timestamp}.pdf|docx` (best effort).
  3. One model call with `api/tailor/extract.md` splits the text into sections.
  4. Drop any job or project whose name isn't in the file's text.
- `200 { "profile": {...}, "upload": { "blob_path", "filename", "uploaded_at" } | null, "kind": "pdf" | "docx" }`.
- `400` for an empty, too large, wrong-type, locked or text-less (scanned) file, with a message that says to use the form instead. `502` if the model's reply can't be used twice in a row. `503` if the model isn't configured.

### `POST /api/tailor` ✅

Body: `{ "jobId": 3, "applicationId": 12 }`. `applicationId` is optional: if it is left out and the job is already on my board, the new version is linked to that card anyway. `POST /api/tailor/3` with the same body (minus `jobId`) also works.

What happens:
1. The API loads the job and my base resume (`resumes.content`, or `profile_json` if there is no text resume).
2. It fills Joshua's prompt (`api/tailor/prompt.md`) and calls Azure OpenAI (`AZURE_OPENAI_DEPLOYMENT`, JSON mode, temperature 0.2).
3. It checks the reply (four keys, right types). A bad reply gets one retry, then a `502`.
4. It inserts a `resume_versions` row (the tailored JSON goes in `tailored_text`, the gaps in `missing_skills`) and sets the card's `resume_version_id`.
5. It renders `api/tailor/template.html` with Jinja2, turns it into a PDF with xhtml2pdf, and uploads it to the private Blob container `resumes` as `<user_id>/<version_id>.pdf`.

Response, `201`:
```json
{
  "versionId": 55,
  "jobId": 3,
  "applicationId": 12,
  "text": "SUMMARY\nInformation Science student...\n\nSKILLS\nPython, SQL\n\nEXPERIENCE\nData Intern, Greenway Foods (Jun 2024 - Aug 2024)\n- Wrote SQL queries powering weekly sales reports",
  "pdfUrl": "https://tailormadeblob.blob.core.windows.net/resumes/7/55.pdf?<read-only SAS, 24 h>",
  "missingSkills": ["Docker", "Kubernetes"],
  "summary": "Information Science student...",
  "skills": ["Python", "SQL"],
  "experience": [ { "title": "Data Intern", "company": "Greenway Foods", "dates": "Jun 2024 - Aug 2024", "bullets": ["..."] } ],
  "missing_skills": ["Docker", "Kubernetes"],
  "tailored": {
    "summary": "Information Science student...",
    "skills": ["Python", "SQL"],
    "experience": [ { "title": "Data Intern", "company": "Greenway Foods", "dates": "Jun 2024 - Aug 2024", "bullets": ["..."] } ],
    "missing_skills": ["Docker", "Kubernetes"]
  }
}
```

- `summary`, `skills`, `experience` and `missing_skills` are at the top level (what the frontend reads) and also inside `tailored`.
- **The text always comes back.** If the PDF or the upload fails, `pdfUrl` is `null` and everything else is still saved and returned.
- **Guardrail:** the prompt only lets the model reword facts from the resume. On top of that, the API drops any experience entry whose company isn't in the resume text, so a made-up employer can't reach the PDF. Skills the job wants that the resume lacks go in `missingSkills` (not printed on the PDF).
- Errors: `400` no base resume yet / bad `jobId`; `404` job or application not found (or not mine); `502` the model failed or sent unusable JSON twice; `503` the model isn't configured or is rate limited.
- It takes 5–20 seconds; show a spinner.

### `GET /api/resume-versions/{id}` ✅

One of my tailored versions: `versionId, jobId, applicationId, text, pdfUrl, missingSkills, tailored, created_at` (the tailored fields are only inside `tailored` here), with a fresh 24-hour `pdfUrl`. Use it for the tracker card's `resume_version_id`.

## My resumes

Several named resumes per user ("Main resume", "Stripe resume", …). The
**Main** one (`isMain`) is what `POST /api/tailor` and `/api/profile` use;
saving it also updates the profile. Needs `db/migrations/002_named_resumes.sql`
and `003_suggestion_lists.sql`.

An uploaded resume is never rewritten: the app shows the original file, and
AI fix / "Tailor for a job" save lists of suggested rewrites for the user to
copy into their own file. Only resumes built in the app (`source: "form"`)
are edited on the page.

A resume in a list:

```json
{"id": 4, "title": "Stripe resume", "source": "tailored", "isMain": false,
 "job": {"id": 91, "company": "Stripe", "title": "Backend Engineer"},
 "upload": null, "suggestionLists": [{"id": "a1b2c3d4e5f6", "job": {"id": 91, "company": "Stripe",
 "title": "Backend Engineer"}, "createdAt": "…", "count": 6, "open": 4}],
 "created_at": "…", "updated_at": "…"}
```

`source` is `upload`, `form` or `tailored`. `upload` is `{filename, uploaded_at}`
for an uploaded resume. `GET /api/resumes/{id}` adds `profile` (the sections,
same shape as `/api/profile`) and the full `suggestionLists` (see below).

### `GET /api/resumes` · `POST /api/resumes` ✅

POST body, one of:
- `{title, profile, source: "upload"|"form"}`: a new resume. To upload, call
  `POST /api/profile/upload` first and send its `profile` here.
- `{fromId, jobId?, title?}`: a copy of resume `fromId`. With `jobId` it is a
  copy for that job, titled "{company} resume" unless you send one. A copy of
  an uploaded resume points at the same original file (still `source: "upload"`).

A user's first resume becomes Main. Up to 30 per user. Returns 201 with the
full resume.

### `GET` · `PATCH` · `DELETE /api/resumes/{id}` ✅

PATCH any of `{title, profile, isMain: true}`. Deleting Main promotes the most
recently edited resume. 404 for someone else's resume.

### `POST /api/resumes/{id}/pdf` ✅

Renders the resume with the tailor's Jake's-format template → `{pdfUrl}` (24-hour link).

### `GET /api/resumes/{id}/original` ✅

`{url, filename}` for an uploaded resume's original file; 404 otherwise.

### `POST /api/resumes/{id}/suggest` ✅

Body `{jobId?, ask?}`. A tailored copy uses its own job when `jobId` is left
out. Prompt: `api/tailor/suggest.md`. Returns up to 8 suggestions and saves
them on the resume as a new list (newest first, 20 lists kept). The resume
itself is not changed. `list` is `null` when there were no suggestions.

```json
{"jobId": 91, "suggestions": [
  {"id": "e0.1", "section": "experience", "entry": 0, "bullet": 1,
   "from": "Helped clean sales data", "to": "Cleaned [number] months of sales data in Excel",
   "why": "Lead with what you did; add the number if you have it"}],
 "list": {"id": "a1b2c3d4e5f6", "job": {"id": 91, "company": "Stripe", "title": "Backend Engineer"},
          "ask": null, "createdAt": "2026-12-11T15:00:00Z",
          "items": [{"id": "e0.1", "…": "…", "status": "open"}]}}
```

The code drops comments on lines that don't exist, unchanged lines, and any
that name the hiring company when the resume never did.

### `PATCH` · `DELETE /api/resumes/{id}/suggestions/{listId}` ✅

PATCH `{itemId, status}` with status `open`, `kept` or `dismissed` → the list.
DELETE removes the whole list. 404 for an unknown list or suggestion.

## Live alerts

### `POST /api/negotiate` ✅

The SignalR client calls this by itself when you point it at `/api`:
```js
const connection = new signalR.HubConnectionBuilder().withUrl('/api').withAutomaticReconnect().build()
connection.on('newMatch', (alert) => showToast(alert))
await connection.start()
```
It returns `{ "url": "https://tailormade-signalr.service.signalr.net/client/?hub=alerts", "accessToken": "..." }`, a one-hour token for hub `alerts` tied to my `users.id`. So I only get my own alerts. `503` if SignalR isn't configured.

The worker sends target `newMatch` with one object (see `worker/processor/alerts.py`):
```json
{ "jobId": 123, "title": "Software Engineer", "company": "Stripe", "city": "Seattle, WA",
  "score": 84, "url": "https://...", "filterId": 7, "filterName": "New grad backend" }
```

## Running it locally

```bash
cd api
python3.11 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp local.settings.example.json local.settings.json   # fill in SQL_CONNECTION_STRING
func start          # http://localhost:7071/api, signed in as the dev user
pytest              # tests use a fake database, no SQL server needed
```

On macOS, pyodbc needs `brew install unixodbc msodbcsql18` to reach Azure SQL. The tests don't.

## App settings the API reads

| Setting | Used by |
|---|---|
| `SQL_CONNECTION_STRING` | everything except health (ODBC Driver 18 format) |
| `BLOB_CONNECTION_STRING`, `BLOB_RESUMES_CONTAINER` (default `resumes`) | tailor PDFs and their links |
| `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_KEY`, `AZURE_OPENAI_DEPLOYMENT`, `AZURE_OPENAI_API_VERSION` (default `2024-10-21`) | tailor |
| `AzureSignalRConnectionString` | negotiate (same value the worker uses) |
| `DEV_AUTH_USER_ID` | local only: pretend to be this user. Never set it on Azure. |

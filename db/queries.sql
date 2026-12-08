-- Queries for the API (Lina). pyodbc style: each "?" is one positional parameter,
-- in the order listed above each query. Each query copies its parameters into
-- named variables first, so pass every value once and pass None for "no filter".
-- Every query that touches user data takes @user_id = users.id (see GET USER).
-- Run each block as one cursor.execute(); SET NOCOUNT ON keeps the result set first.

-- ============================================================================
-- USERS
-- ============================================================================

-- name: get_or_create_user
-- params: auth_user_id (SWA principal userId), email, display_name
SET NOCOUNT ON;
DECLARE @auth NVARCHAR(200) = ?, @email NVARCHAR(320) = ?, @name NVARCHAR(200) = ?;
IF NOT EXISTS (SELECT 1 FROM users WHERE auth_user_id = @auth)
    INSERT INTO users (auth_user_id, email, display_name) VALUES (@auth, @email, @name);
SELECT id, auth_user_id, email, display_name, created_at FROM users WHERE auth_user_id = @auth;

-- ============================================================================
-- JOB FEED  (GET /api/jobs)
-- ============================================================================

-- name: job_feed
-- params: user_id, q, location, remote (1/0/None), min_score, source, offset, page_size
--   q         title OR company contains (case-insensitive under the default collation)
--   min_score best score this job got against any of the user's saved filters;
--             jobs with no score are left out only when min_score is given
--   source    'greenhouse' | 'lever' | 'adzuna' | ...
-- Returns one page, newest first. total_count is the same on every row (for paging).
SET NOCOUNT ON;
DECLARE @user_id INT = ?, @q NVARCHAR(200) = ?, @location NVARCHAR(200) = ?,
        @remote BIT = ?, @min_score INT = ?, @source NVARCHAR(50) = ?,
        @offset INT = ?, @page_size INT = ?;
WITH scored AS (
    SELECT s.job_id, MAX(s.score) AS score
    FROM job_scores s
    JOIN saved_filters f ON f.id = s.filter_id AND f.user_id = @user_id
    GROUP BY s.job_id
)
SELECT j.id, j.company, j.title, j.location, j.is_remote, j.posted_at, j.first_seen_at,
       sc.score,
       src.source, src.url,
       COUNT(*) OVER () AS total_count
FROM jobs j
LEFT JOIN scored sc ON sc.job_id = j.id
OUTER APPLY (SELECT TOP 1 js.source, js.url FROM job_sources js
             WHERE js.job_id = j.id ORDER BY js.fetched_at, js.id) src
WHERE (@q IS NULL OR j.title LIKE '%' + @q + '%' OR j.company LIKE '%' + @q + '%')
  AND (@location IS NULL OR j.location LIKE '%' + @location + '%')
  AND (@remote IS NULL OR @remote = 0 OR j.is_remote = 1)
  AND (@min_score IS NULL OR sc.score >= @min_score)
  AND (@source IS NULL OR EXISTS (SELECT 1 FROM job_sources js2
                                  WHERE js2.job_id = j.id AND js2.source = @source))
ORDER BY COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC
OFFSET COALESCE(@offset, 0) ROWS FETCH NEXT COALESCE(@page_size, 25) ROWS ONLY;

-- name: job_by_id  (GET /api/jobs/{id})
-- params: job_id
SELECT j.id, j.company, j.title, j.location, j.is_remote, j.description, j.posted_at,
       src.source, src.url
FROM jobs j
OUTER APPLY (SELECT TOP 1 js.source, js.url FROM job_sources js
             WHERE js.job_id = j.id ORDER BY js.fetched_at, js.id) src
WHERE j.id = ?;

-- name: job_sources_list  (values for a "source" dropdown)
SELECT source, COUNT(DISTINCT job_id) AS jobs FROM job_sources GROUP BY source ORDER BY source;

-- ============================================================================
-- SAVED FILTERS  (/api/filters)
-- ============================================================================

-- name: list_filters
-- params: user_id
SELECT id, name, keywords, locations, remote_only, min_score, alerts_enabled, created_at
FROM saved_filters WHERE user_id = ? ORDER BY created_at DESC;

-- name: get_filter  (for GET /api/jobs?filterId=; keywords/locations are comma separated)
-- params: filter_id, user_id
SELECT id, name, keywords, locations, remote_only, min_score, alerts_enabled
FROM saved_filters WHERE id = ? AND user_id = ?;

-- name: create_filter
-- params: user_id, name, keywords, locations, remote_only, min_score, alerts_enabled
--   pass None for remote_only / min_score / alerts_enabled to get the defaults (0, 70, 1)
INSERT INTO saved_filters (user_id, name, keywords, locations, remote_only, min_score, alerts_enabled)
OUTPUT INSERTED.id, INSERTED.name, INSERTED.keywords, INSERTED.locations,
       INSERTED.remote_only, INSERTED.min_score, INSERTED.alerts_enabled, INSERTED.created_at
SELECT ?, ?, ?, ?, COALESCE(v.r, 0), COALESCE(v.m, 70), COALESCE(v.a, 1)
FROM (SELECT CAST(? AS BIT) AS r, CAST(? AS TINYINT) AS m, CAST(? AS BIT) AS a) v;

-- name: delete_filter  (its job_scores rows go first; no FK cascade on that path)
-- params: filter_id, user_id
SET NOCOUNT ON;
DECLARE @fid INT = ?, @uid INT = ?;
DELETE s FROM job_scores s JOIN saved_filters f ON f.id = s.filter_id
WHERE f.id = @fid AND f.user_id = @uid;
DELETE FROM saved_filters WHERE id = @fid AND user_id = @uid;
SELECT @@ROWCOUNT AS deleted;

-- ============================================================================
-- APPLICATION TRACKER  (/api/applications, shapes as in docs/api.md)
-- ============================================================================

-- name: list_applications
-- params: user_id
-- Build { ..., "job": {id, company, title} } from the job_* columns.
SELECT a.id, a.status, a.notes, a.applied_at, a.updated_at, a.resume_version_id,
       j.id AS job_id, j.company AS job_company, j.title AS job_title
FROM applications a
JOIN jobs j ON j.id = a.job_id
WHERE a.user_id = ?
ORDER BY a.updated_at DESC;

-- name: get_application
-- params: application_id, user_id
SELECT a.id, a.status, a.notes, a.applied_at, a.updated_at, a.resume_version_id,
       j.id AS job_id, j.company AS job_company, j.title AS job_title
FROM applications a
JOIN jobs j ON j.id = a.job_id
WHERE a.id = ? AND a.user_id = ?;

-- name: create_application  (POST; starts in 'saved')
-- params: user_id, job_id
-- A duplicate raises error 2627 (uq_applications_user_job) -> return 409.
-- A job_id that doesn't exist raises 547 (FK) -> return 404.
-- Then run get_application for the nested "job" object.
INSERT INTO applications (user_id, job_id)
OUTPUT INSERTED.id, INSERTED.status, INSERTED.notes, INSERTED.applied_at,
       INSERTED.updated_at, INSERTED.resume_version_id, INSERTED.job_id
VALUES (?, ?);

-- name: update_application  (PATCH; send only what changed, None = leave alone)
-- params: status, notes, resume_version_id, application_id, user_id
--   Moving to 'applied' fills applied_at if it was empty. A bad status raises 547 (CHECK) -> 400.
--   To clear notes, send '' (None means "unchanged").
UPDATE applications
SET status            = COALESCE(v.status, applications.status),
    notes             = COALESCE(v.notes, applications.notes),
    resume_version_id = COALESCE(v.rv, applications.resume_version_id),
    applied_at        = CASE WHEN v.status = 'applied' AND applications.applied_at IS NULL
                             THEN SYSUTCDATETIME() ELSE applications.applied_at END,
    updated_at        = SYSUTCDATETIME()
OUTPUT INSERTED.id, INSERTED.status, INSERTED.notes, INSERTED.applied_at,
       INSERTED.updated_at, INSERTED.resume_version_id, INSERTED.job_id
FROM (SELECT CAST(? AS NVARCHAR(20)) AS status, CAST(? AS NVARCHAR(2000)) AS notes,
             CAST(? AS INT) AS rv) v
WHERE applications.id = ? AND applications.user_id = ?;

-- name: delete_application  (not in docs/api.md yet; resume_versions keep the history)
-- params: application_id, user_id
SET NOCOUNT ON;
DECLARE @aid INT = ?, @auid INT = ?;
UPDATE resume_versions SET application_id = NULL
WHERE application_id = @aid AND user_id = @auid;
DELETE FROM applications WHERE id = @aid AND user_id = @auid;
SELECT @@ROWCOUNT AS deleted;

-- name: board_counts  (column headers)
-- params: user_id
SELECT status, COUNT(*) AS n FROM applications WHERE user_id = ? GROUP BY status;

-- ============================================================================
-- RESUMES + TAILOR  (/api/profile, POST /api/tailor/{jobId})
-- ============================================================================

-- name: get_base_resume
-- params: user_id
SELECT id, title, content, updated_at FROM resumes WHERE user_id = ? AND is_base = 1;

-- name: upsert_base_resume
-- params: user_id, title, content
SET NOCOUNT ON;
DECLARE @ru INT = ?, @rt NVARCHAR(200) = ?, @rc NVARCHAR(MAX) = ?;
UPDATE resumes SET title = COALESCE(@rt, title), content = @rc, updated_at = SYSUTCDATETIME()
WHERE user_id = @ru AND is_base = 1;
IF @@ROWCOUNT = 0
    INSERT INTO resumes (user_id, title, content, is_base)
    VALUES (@ru, COALESCE(@rt, 'Base resume'), @rc, 1);
SELECT id, title, content, updated_at FROM resumes WHERE user_id = @ru AND is_base = 1;

-- name: create_resume_version  (after the model call; blob_path may be None, then set later)
-- params: user_id, job_id, application_id (None if the job isn't on the board),
--         resume_id, blob_path, match_score, missing_skills (comma separated), tailored_text
-- Also links the version to the application's card when application_id is given.
SET NOCOUNT ON;
DECLARE @v TABLE (id INT, created_at DATETIME2);
DECLARE @vu INT = ?, @vj BIGINT = ?, @va INT = ?, @vr INT = ?, @vb NVARCHAR(500) = ?,
        @vs TINYINT = ?, @vm NVARCHAR(1000) = ?, @vt NVARCHAR(MAX) = ?;
INSERT INTO resume_versions (user_id, job_id, application_id, resume_id, blob_path,
                             match_score, missing_skills, tailored_text)
OUTPUT INSERTED.id, INSERTED.created_at INTO @v
VALUES (@vu, @vj, @va, @vr, @vb, @vs, @vm, @vt);
IF @va IS NOT NULL
    UPDATE applications SET resume_version_id = (SELECT id FROM @v), updated_at = SYSUTCDATETIME()
    WHERE id = @va AND user_id = @vu;
SELECT id, created_at FROM @v;

-- name: set_resume_version_blob  (once the PDF is uploaded)
-- params: blob_path, resume_version_id, user_id
UPDATE resume_versions SET blob_path = ? WHERE id = ? AND user_id = ?;

-- name: latest_resume_version_for_application
-- params: application_id, user_id
SELECT TOP 1 rv.id, rv.job_id, rv.application_id, rv.blob_path, rv.match_score,
       rv.missing_skills, rv.tailored_text, rv.created_at
FROM resume_versions rv
WHERE rv.application_id = ? AND rv.user_id = ?
ORDER BY rv.created_at DESC, rv.id DESC;

-- name: latest_resume_version_per_application  (whole board at once)
-- params: user_id
SELECT application_id, id, job_id, blob_path, match_score, missing_skills, tailored_text, created_at
FROM (
    SELECT rv.*, ROW_NUMBER() OVER (PARTITION BY rv.application_id
                                    ORDER BY rv.created_at DESC, rv.id DESC) AS rn
    FROM resume_versions rv
    WHERE rv.user_id = ? AND rv.application_id IS NOT NULL
) x
WHERE rn = 1;

-- name: latest_resume_version_for_job  (Tailor done from the feed, before the job is on the board)
-- params: job_id, user_id
SELECT TOP 1 id, application_id, blob_path, match_score, missing_skills, tailored_text, created_at
FROM resume_versions WHERE job_id = ? AND user_id = ?
ORDER BY created_at DESC, id DESC;

-- 002: several named resumes per user (My resumes dashboard).
-- Safe to run more than once. Only adds columns and copies data; drops nothing.
--
-- resumes already allows many rows per user with a title; is_base marks the
-- "Main" one (still unique per user). New columns:
--   profile_json  the resume's sections (same shape as users.profile_json)
--   source        'upload' | 'form' | 'tailored'
--   job_id        the job a tailored copy was made for (no FK: jobs may be cleaned up)

IF COL_LENGTH('dbo.resumes', 'profile_json') IS NULL
    ALTER TABLE resumes ADD profile_json NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH('dbo.resumes', 'source') IS NULL
    ALTER TABLE resumes ADD source NVARCHAR(20) NOT NULL
        CONSTRAINT df_resumes_source DEFAULT 'form';
GO

IF COL_LENGTH('dbo.resumes', 'job_id') IS NULL
    ALTER TABLE resumes ADD job_id BIGINT NULL;
GO

-- The existing base resume takes the user's sections
UPDATE r
SET profile_json = u.profile_json,
    source = CASE WHEN u.profile_json LIKE '%"upload":%{%' THEN 'upload' ELSE 'form' END
FROM resumes r
JOIN users u ON u.id = r.user_id
WHERE r.is_base = 1 AND r.profile_json IS NULL AND u.profile_json IS NOT NULL;
GO

-- Users who saved sections but never got a resumes row
INSERT INTO resumes (user_id, title, content, is_base, profile_json, source)
SELECT u.id, 'Main resume', '', 1, u.profile_json,
       CASE WHEN u.profile_json LIKE '%"upload":%{%' THEN 'upload' ELSE 'form' END
FROM users u
WHERE u.profile_json IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM resumes r WHERE r.user_id = u.id);
GO

-- Rename the default title so the dashboard reads well
UPDATE resumes SET title = 'Main resume' WHERE title = 'Base resume';
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_resumes_user')
    CREATE INDEX ix_resumes_user ON resumes (user_id, updated_at DESC);
GO

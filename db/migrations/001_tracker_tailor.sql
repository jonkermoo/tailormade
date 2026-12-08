-- 001: tracker + tailor tables on top of the worker's tables.
-- Safe to run more than once: every step checks before it creates or alters.
-- Only adds tables, columns and indexes; drops nothing and changes no worker data.

-- users (the API inserts a row the first time a signed-in user calls it)
IF OBJECT_ID('dbo.users') IS NULL
CREATE TABLE users (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    auth_user_id    NVARCHAR(200) NOT NULL UNIQUE,   -- SWA x-ms-client-principal userId
    email           NVARCHAR(320) NULL,
    display_name    NVARCHAR(200) NULL,
    profile_json    NVARCHAR(MAX) NULL,
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- saved_filters (backs /api/filters; the worker reads it for alerts)
IF OBJECT_ID('dbo.saved_filters') IS NULL
CREATE TABLE saved_filters (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            NVARCHAR(100) NOT NULL,
    keywords        NVARCHAR(500) NULL,
    locations       NVARCHAR(500) NULL,
    remote_only     BIT NOT NULL DEFAULT 0,
    min_score       TINYINT NOT NULL DEFAULT 70,
    alerts_enabled  BIT NOT NULL DEFAULT 1,
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- job_scores: one score per job per saved filter (feed "min score")
IF OBJECT_ID('dbo.job_scores') IS NULL
CREATE TABLE job_scores (
    job_id          BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    filter_id       INT NOT NULL
        CONSTRAINT fk_job_scores_filter REFERENCES saved_filters(id) ON DELETE CASCADE,
    score           TINYINT NOT NULL CHECK (score <= 100),
    scored_at       DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_job_scores PRIMARY KEY (job_id, filter_id)
);
GO
-- If job_scores already existed with a filter FK that doesn't cascade, swap just
-- that constraint (whatever it is named) so deleting a saved filter works.
-- Drops no table and deletes no rows.
DECLARE @fk SYSNAME = (
    SELECT TOP 1 fk.name
    FROM sys.foreign_keys fk
    JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
    WHERE fk.parent_object_id = OBJECT_ID('dbo.job_scores')
      AND fk.referenced_object_id = OBJECT_ID('dbo.saved_filters')
      AND COL_NAME(fkc.parent_object_id, fkc.parent_column_id) = 'filter_id'
      AND fk.delete_referential_action <> 1);   -- 1 = CASCADE
DECLARE @sql NVARCHAR(400) = N'ALTER TABLE dbo.job_scores DROP CONSTRAINT ' + QUOTENAME(@fk);
IF @fk IS NOT NULL
    EXEC (@sql);
IF OBJECT_ID('dbo.job_scores') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM sys.foreign_keys
    WHERE parent_object_id = OBJECT_ID('dbo.job_scores')
      AND referenced_object_id = OBJECT_ID('dbo.saved_filters'))
    ALTER TABLE dbo.job_scores ADD CONSTRAINT fk_job_scores_filter
        FOREIGN KEY (filter_id) REFERENCES saved_filters(id) ON DELETE CASCADE;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_job_scores_filter')
CREATE INDEX ix_job_scores_filter ON job_scores (filter_id, score DESC);
GO

-- resumes: the user's base resume, read by the Tailor endpoint
IF OBJECT_ID('dbo.resumes') IS NULL
CREATE TABLE resumes (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title           NVARCHAR(200) NOT NULL DEFAULT 'Base resume',
    content         NVARCHAR(MAX) NOT NULL,
    is_base         BIT NOT NULL DEFAULT 1,
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ux_resumes_one_base')
CREATE UNIQUE INDEX ux_resumes_one_base ON resumes (user_id) WHERE is_base = 1;
GO

-- resume_versions: tailored output; the PDF lives in Blob Storage
IF OBJECT_ID('dbo.resume_versions') IS NULL
CREATE TABLE resume_versions (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id          BIGINT NULL REFERENCES jobs(id),
    blob_path       NVARCHAR(500) NULL,
    match_score     TINYINT NULL,
    missing_skills  NVARCHAR(1000) NULL,
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF COL_LENGTH('dbo.resume_versions', 'blob_path') IS NOT NULL
   AND COLUMNPROPERTY(OBJECT_ID('dbo.resume_versions'), 'blob_path', 'AllowsNull') = 0
ALTER TABLE resume_versions ALTER COLUMN blob_path NVARCHAR(500) NULL;
GO
IF COL_LENGTH('dbo.resume_versions', 'tailored_text') IS NULL
ALTER TABLE resume_versions ADD tailored_text NVARCHAR(MAX) NULL;
GO
IF COL_LENGTH('dbo.resume_versions', 'resume_id') IS NULL
ALTER TABLE resume_versions ADD resume_id INT NULL REFERENCES resumes(id);
GO
IF COL_LENGTH('dbo.resume_versions', 'application_id') IS NULL
ALTER TABLE resume_versions ADD application_id INT NULL;
GO

-- applications: the tracker board
IF OBJECT_ID('dbo.applications') IS NULL
CREATE TABLE applications (
    id                  INT IDENTITY(1,1) PRIMARY KEY,
    user_id             INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id              BIGINT NOT NULL REFERENCES jobs(id),
    resume_version_id   INT NULL REFERENCES resume_versions(id),
    status              NVARCHAR(20) NOT NULL DEFAULT 'saved'
        CHECK (status IN ('saved', 'applied', 'interview', 'offer', 'rejected')),
    notes               NVARCHAR(2000) NULL,
    applied_at          DATETIME2 NULL,
    updated_at          DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT uq_applications_user_job UNIQUE (user_id, job_id)
);
GO
IF OBJECT_ID('dbo.fk_resume_versions_application') IS NULL
ALTER TABLE resume_versions ADD CONSTRAINT fk_resume_versions_application
    FOREIGN KEY (application_id) REFERENCES applications(id);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_resume_versions_application')
CREATE INDEX ix_resume_versions_application ON resume_versions (application_id, created_at DESC);
GO

-- PR #1 indexes
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_jobs_feed')
CREATE INDEX ix_jobs_feed ON jobs (posted_at DESC, is_remote, location);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_applications_user_status')
CREATE INDEX ix_applications_user_status ON applications (user_id, status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_job_sources_job')
CREATE INDEX ix_job_sources_job ON job_sources (job_id, fetched_at);
GO

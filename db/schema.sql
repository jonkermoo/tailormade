-- TailorMade schema (Azure SQL Database / T-SQL): the full target state.
-- A fresh database runs this file. The live database is brought up to it by
-- db/migrations/*.sql, which are idempotent and only add things.

CREATE TABLE users (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    auth_user_id    NVARCHAR(200) NOT NULL UNIQUE,   -- SWA x-ms-client-principal userId
    email           NVARCHAR(320) NULL,
    display_name    NVARCHAR(200) NULL,
    profile_json    NVARCHAR(MAX) NULL,              -- structured resume profile
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

-- One row per real-world job, no matter how many sites list it
CREATE TABLE jobs (
    id              BIGINT IDENTITY(1,1) PRIMARY KEY,
    dedupe_hash     CHAR(64) NOT NULL,               -- SHA-256 of company|title|city
    company         NVARCHAR(200) NOT NULL,
    title           NVARCHAR(300) NOT NULL,
    location        NVARCHAR(300) NULL,
    is_remote       BIT NOT NULL DEFAULT 0,
    description     NVARCHAR(MAX) NULL,
    posted_at       DATETIME2 NULL,
    first_seen_at   DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    last_seen_at    DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT uq_jobs_dedupe_hash UNIQUE (dedupe_hash)
);

CREATE INDEX ix_jobs_first_seen ON jobs (first_seen_at DESC);
CREATE INDEX ix_jobs_company ON jobs (company);

-- Every place a job was found (Greenhouse, Lever, Adzuna...)
CREATE TABLE job_sources (
    id              BIGINT IDENTITY(1,1) PRIMARY KEY,
    job_id          BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    source          NVARCHAR(50) NOT NULL,
    source_job_id   NVARCHAR(200) NOT NULL,
    url             NVARCHAR(1000) NOT NULL,
    fetched_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT uq_job_sources UNIQUE (source, source_job_id)
);

CREATE INDEX ix_job_sources_job ON job_sources (job_id, fetched_at);

CREATE TABLE saved_filters (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name            NVARCHAR(100) NOT NULL,
    keywords        NVARCHAR(500) NULL,              -- comma separated
    locations       NVARCHAR(500) NULL,
    remote_only     BIT NOT NULL DEFAULT 0,
    min_score       TINYINT NOT NULL DEFAULT 70,     -- alert threshold
    alerts_enabled  BIT NOT NULL DEFAULT 1,
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

-- One score per job per saved filter; the feed's "min score" uses MAX(score)
CREATE TABLE job_scores (
    job_id          BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    filter_id       INT NOT NULL
        CONSTRAINT fk_job_scores_filter REFERENCES saved_filters(id) ON DELETE CASCADE,
    score           TINYINT NOT NULL CHECK (score <= 100),
    scored_at       DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_job_scores PRIMARY KEY (job_id, filter_id)
);

CREATE INDEX ix_job_scores_filter ON job_scores (filter_id, score DESC);

-- The user's base resume; the Tailor endpoint reads the is_base row
CREATE TABLE resumes (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title           NVARCHAR(200) NOT NULL DEFAULT 'Main resume',
    content         NVARCHAR(MAX) NOT NULL,                -- plain-text copy the tailor reads
    is_base         BIT NOT NULL DEFAULT 1,                -- the "Main" resume
    profile_json    NVARCHAR(MAX) NULL,                    -- sections (migration 002)
    source          NVARCHAR(20) NOT NULL DEFAULT 'form',  -- upload | form | tailored
    job_id          BIGINT NULL,                           -- job a tailored copy is for
    suggestions_json NVARCHAR(MAX) NULL,                   -- saved AI suggestion lists (migration 003)
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);

CREATE UNIQUE INDEX ux_resumes_one_base ON resumes (user_id) WHERE is_base = 1;

-- Tailored resumes; the PDF itself lives in Blob Storage
CREATE TABLE resume_versions (
    id              INT IDENTITY(1,1) PRIMARY KEY,
    user_id         INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    job_id          BIGINT NULL REFERENCES jobs(id),
    blob_path       NVARCHAR(500) NULL,              -- path inside the container; NULL until the PDF exists
    match_score     TINYINT NULL,
    missing_skills  NVARCHAR(1000) NULL,
    created_at      DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    tailored_text   NVARCHAR(MAX) NULL,              -- model output (JSON: summary, bullets)
    resume_id       INT NULL REFERENCES resumes(id), -- base resume it was tailored from
    application_id  INT NULL                         -- FK added after applications exists
);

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

ALTER TABLE resume_versions ADD CONSTRAINT fk_resume_versions_application
    FOREIGN KEY (application_id) REFERENCES applications(id);

CREATE INDEX ix_resume_versions_application ON resume_versions (application_id, created_at DESC);

-- Index for filtering job listings
CREATE INDEX ix_jobs_feed
ON jobs (posted_at DESC, is_remote, location);

-- Index for tracking applications by user and status
CREATE INDEX ix_applications_user_status
ON applications (user_id, status);


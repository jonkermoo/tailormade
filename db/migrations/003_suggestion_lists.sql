-- 003: saved AI suggestion lists on each resume.
-- Safe to run more than once. Only adds a nullable column; drops nothing.
--
-- My resumes no longer rewrites uploaded resumes. AI fix and "Tailor for a
-- job" make a list of suggested rewrites that point at the resume's real
-- lines, saved here so the user can come back to them:
--   [{id, job: {id, company, title} | null, ask, createdAt,
--     items: [{id, section, entry, bullet, from, to, why, status}]}]
-- status is open | kept | dismissed.

IF COL_LENGTH('dbo.resumes', 'suggestions_json') IS NULL
    ALTER TABLE resumes ADD suggestions_json NVARCHAR(MAX) NULL;
GO

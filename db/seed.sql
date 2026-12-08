-- Demo data for the Dec 13 demo. Run after db/migrations/001_tracker_tailor.sql.
-- Idempotent: keyed on users.auth_user_id = 'demo-user'; it only inserts rows that
-- are missing and never changes jobs the worker wrote. It links to the five newest
-- real jobs, so it needs at least five rows in jobs.
SET NOCOUNT ON;

IF NOT EXISTS (SELECT 1 FROM users WHERE auth_user_id = 'demo-user')
INSERT INTO users (auth_user_id, email, display_name, profile_json)
VALUES ('demo-user', 'demo@tailormade.example', 'Demo Student',
N'{"name":"Demo Student","email":"demo@tailormade.example",
"education":[{"school":"University of Maryland","degree":"B.S. Information Science","year":2027}],
"experience":[{"title":"IT Support Intern","org":"UMD Division of IT","bullets":["Resolved 300+ help-desk tickets","Wrote Python scripts to automate laptop imaging"]},
{"title":"Teaching Assistant, INST326","org":"UMD iSchool","bullets":["Led weekly Python labs for 30 students","Graded projects and held office hours"]}],
"skills":["Python","SQL","JavaScript","React","Git","Azure"]}');

DECLARE @uid INT = (SELECT id FROM users WHERE auth_user_id = 'demo-user');

IF NOT EXISTS (SELECT 1 FROM resumes WHERE user_id = @uid AND is_base = 1)
INSERT INTO resumes (user_id, title, content, is_base) VALUES (@uid, 'Base resume',
N'Demo Student
demo@tailormade.example | College Park, MD

EDUCATION
University of Maryland, B.S. Information Science, expected May 2027

EXPERIENCE
IT Support Intern, UMD Division of IT (2025 - present)
- Resolved 300+ help-desk tickets for students and staff
- Wrote Python scripts to automate laptop imaging, saving about 5 hours a week

Teaching Assistant, INST326 Object-Oriented Programming, UMD iSchool (2025)
- Led weekly Python labs for 30 students
- Graded projects and held office hours

PROJECTS
TailorMade (INST347): job aggregator on Azure Functions, Azure SQL and React

SKILLS
Python, SQL, JavaScript, React, Git, Azure', 1);

IF NOT EXISTS (SELECT 1 FROM saved_filters WHERE user_id = @uid)
INSERT INTO saved_filters (user_id, name, keywords, locations, remote_only, min_score, alerts_enabled)
VALUES (@uid, 'Junior backend', 'backend,python,sql', 'Remote,Washington,Maryland', 0, 70, 1),
       (@uid, 'Remote data',    'data,analyst,sql',   NULL,                         1, 60, 0);

-- Five newest real jobs, one per board column
DECLARE @picks TABLE (rn INT, job_id BIGINT);
INSERT INTO @picks SELECT TOP 5 ROW_NUMBER() OVER (ORDER BY first_seen_at DESC, id DESC), id
FROM jobs ORDER BY first_seen_at DESC, id DESC;

INSERT INTO applications (user_id, job_id, status, notes, applied_at, updated_at)
SELECT @uid, p.job_id, v.status, v.notes,
       CASE WHEN v.status = 'saved' THEN NULL ELSE DATEADD(day, -v.days_ago, SYSUTCDATETIME()) END,
       DATEADD(day, -v.days_ago / 2, SYSUTCDATETIME())
FROM @picks p
JOIN (VALUES (1, 'saved',     'Looks like a good fit, apply this week', 0),
             (2, 'applied',   'Applied through the company site',       3),
             (3, 'interview', 'Phone screen Friday',                    8),
             (4, 'offer',     'Offer received, reply by Dec 20',        14),
             (5, 'rejected',  'Position filled internally',             10)
     ) v(rn, status, notes, days_ago) ON v.rn = p.rn
WHERE NOT EXISTS (SELECT 1 FROM applications a WHERE a.user_id = @uid AND a.job_id = p.job_id);

-- Demo scores against the first filter, so the feed's min-score filter has data
DECLARE @fid INT = (SELECT MIN(id) FROM saved_filters WHERE user_id = @uid);
INSERT INTO job_scores (job_id, filter_id, score)
SELECT j.id, @fid, 40 + ABS(CHECKSUM(j.dedupe_hash)) % 56
FROM jobs j
WHERE NOT EXISTS (SELECT 1 FROM job_scores s WHERE s.job_id = j.id AND s.filter_id = @fid);

-- One tailored version, attached to the 'applied' card
DECLARE @app INT = (SELECT id FROM applications WHERE user_id = @uid AND status = 'applied');
IF @app IS NOT NULL AND NOT EXISTS (SELECT 1 FROM resume_versions WHERE application_id = @app)
BEGIN
    INSERT INTO resume_versions (user_id, job_id, application_id, resume_id, blob_path,
                                 match_score, missing_skills, tailored_text)
    SELECT @uid, a.job_id, a.id, (SELECT id FROM resumes WHERE user_id = @uid AND is_base = 1),
           NULL, 78, 'Kubernetes,Go',
           N'{"summary":"Information Science student with hands-on Python and SQL experience.",
"bullets":["Wrote Python scripts to automate laptop imaging, saving about 5 hours a week",
"Built a job aggregator on Azure Functions and Azure SQL"],"missing_skills":["Kubernetes","Go"]}'
    FROM applications a WHERE a.id = @app;
    UPDATE applications SET resume_version_id = SCOPE_IDENTITY() WHERE id = @app;
END;

SELECT status, COUNT(*) AS n FROM applications WHERE user_id = @uid GROUP BY status;

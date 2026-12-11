// Resume tailor.
//   POST /api/tailor   { jobId, applicationId? }
//
// normalizeTailor() accepts both the camelCase brief shape and the snake_case
// shape in docs/api.md / Joshua's prompt (summary, skills, experience[].bullets,
// missing_skills, pdf_url, resume_version_id), so the panel works with either.
import { USE_MOCK, loadLocal, mockError, request } from './api.js'

export function normalizeTailor(data) {
  const experience = data.experience || []
  const projects = data.projects || []
  const bullets =
    data.bullets ||
    [...experience, ...projects].flatMap((item) => item.bullets || [])
  return {
    summary: data.summary || '',
    bullets,
    experience,
    projects,
    skills: data.skills || [],
    missingSkills: data.missingSkills || data.missing_skills || [],
    pdfUrl: data.pdfUrl || data.pdf_url || null,
    versionId: data.resumeVersionId ?? data.resume_version_id ?? data.versionId ?? null,
    version: data.version ?? data.version_number ?? null,
    matchScore: data.matchScore ?? data.match_score ?? null,
  }
}

async function mockTailor(jobId) {
  await new Promise((resolve) => setTimeout(resolve, 1200))
  // Same rule as the API: no base resume, no tailoring
  if (!loadLocal('tailormade.profile', {})?.resume?.content) {
    throw mockError('Add your base resume first (PUT /api/profile)', 400)
  }
  return {
    resume_version_id: 100 + Number(jobId),
    version: 1,
    match_score: 78,
    summary:
      'Information science student with hands-on experience building Python APIs and React dashboards on Azure.',
    experience: [
      {
        title: 'Student Developer',
        company: 'TailorMade (class project)',
        dates: 'Fall 2026',
        bullets: [
          'Built a REST API in Python serving job listings to a React dashboard',
          'Deployed the app to Azure Static Web Apps with a GitHub Actions pipeline',
        ],
      },
    ],
    missing_skills: ['Kubernetes', 'Go'],
    pdf_url: null,
  }
}

export async function tailorResume(jobId, applicationId) {
  const body = { jobId }
  if (applicationId != null) body.applicationId = applicationId
  const data = USE_MOCK
    ? await mockTailor(jobId)
    : await request('/api/tailor', { method: 'POST', body: JSON.stringify(body) })
  return normalizeTailor(data)
}

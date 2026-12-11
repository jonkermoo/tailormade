// Job search + saved filters.
//   GET  /api/jobs?q=&location=&minScore=&source=
//   GET  /api/filters
//   POST /api/filters   { name, keywords, locations, min_score, source }
//
// The feed form uses { q, location, minScore, source }; saved filters use the
// column names from docs/api.md. toSaved/fromSaved convert between the two.
import { USE_MOCK, loadLocal, request, saveLocal } from './api.js'

export const EMPTY_FILTERS = { q: '', location: '', minScore: '', source: '' }

export const SOURCES = [
  { value: '', label: 'Any source' },
  { value: 'adzuna', label: 'Adzuna' },
  { value: 'usajobs', label: 'USAJobs' },
  { value: 'greenhouse', label: 'Greenhouse' },
  { value: 'lever', label: 'Lever' },
]

export function jobsQuery(filters) {
  const params = new URLSearchParams()
  for (const key of Object.keys(EMPTY_FILTERS)) {
    const value = String(filters[key] ?? '').trim()
    if (value) params.set(key, value)
  }
  const qs = params.toString()
  return qs ? `/api/jobs?${qs}` : '/api/jobs'
}

const MOCK_JOBS = [
  { id: 1, company: 'GitLab', title: 'Backend Engineer (Python)', location: 'Remote, US', is_remote: true, score: 84, source: 'greenhouse', posted_at: '2026-12-01T17:15:00Z', url: 'https://about.gitlab.com/jobs' },
  { id: 2, company: 'NASA', title: 'IT Specialist (Data Management)', location: 'Greenbelt, MD', is_remote: false, score: 72, source: 'usajobs', posted_at: '2026-12-03T12:00:00Z', url: 'https://www.usajobs.gov' },
  { id: 3, company: 'Acme Analytics', title: 'Junior Data Analyst', location: 'Seattle, WA', is_remote: false, score: 55, source: 'adzuna', posted_at: '2026-12-05T09:30:00Z', url: 'https://www.adzuna.com' },
]

function mockJobs(filters) {
  const has = (text, part) => !part || (text || '').toLowerCase().includes(part.trim().toLowerCase())
  const jobs = MOCK_JOBS.filter(
    (job) =>
      has(job.title, filters.q) &&
      has(job.location, filters.location) &&
      (filters.minScore === '' || job.score >= Number(filters.minScore)) &&
      (!filters.source || job.source === filters.source),
  )
  return { count: jobs.length, jobs }
}

export function getJobs(filters) {
  return USE_MOCK ? Promise.resolve(mockJobs(filters)) : request(jobsQuery(filters))
}

// One job with its full description and every listing it was found on
export function getJob(id) {
  if (USE_MOCK) {
    const job = MOCK_JOBS.find((j) => j.id === id)
    return Promise.resolve(
      job && {
        ...job,
        description: 'Sample description for local testing. The real API sends the text from the job board, when the board provides one.',
        sources: [{ source: job.source, url: job.url }],
      },
    )
  }
  return request(`/api/jobs/${id}`)
}

function toSaved(name, filters) {
  return {
    name,
    keywords: filters.q.trim() || null,
    locations: filters.location.trim() || null,
    min_score: filters.minScore === '' ? null : Number(filters.minScore),
    source: filters.source || null,
  }
}

export function fromSaved(saved) {
  return {
    q: saved.keywords ?? saved.q ?? '',
    location: saved.locations ?? saved.location ?? '',
    minScore: saved.min_score ?? saved.minScore ?? '',
    source: saved.source ?? '',
  }
}

// ---------- Mock (VITE_USE_MOCK=true) ----------

const STORAGE_KEY = 'tailormade.filters'

const mock = {
  async list() {
    return { filters: loadLocal(STORAGE_KEY, []) }
  },
  async create(body) {
    const filters = loadLocal(STORAGE_KEY, [])
    const filter = { id: Math.max(0, ...filters.map((f) => f.id)) + 1, ...body }
    saveLocal(STORAGE_KEY, [...filters, filter])
    return filter
  },
}

// ---------- What the components use ----------

export async function getSavedFilters() {
  const data = USE_MOCK ? await mock.list() : await request('/api/filters')
  return data.filters || []
}

export function saveFilter(name, filters) {
  const body = toSaved(name, filters)
  return USE_MOCK
    ? mock.create(body)
    : request('/api/filters', { method: 'POST', body: JSON.stringify(body) })
}

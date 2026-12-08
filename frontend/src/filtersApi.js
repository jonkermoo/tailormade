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

export function getJobs(filters) {
  return request(jobsQuery(filters))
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

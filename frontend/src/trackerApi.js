// Talks to the application tracker endpoints from docs/api.md:
//   GET   /api/applications
//   POST  /api/applications        { job_id }
//   PATCH /api/applications/{id}   { status?, notes? }
//   DELETE /api/applications/{id}  (unsave)
//
// Uses the real API by default. Set VITE_USE_MOCK=true for local dev without
// the API: the board then keeps its data in the browser with the same shapes.
import { USE_MOCK, loadLocal, mockError, request, saveLocal } from './api.js'

export const STATUSES = ['saved', 'applied', 'interview', 'offer', 'rejected']

// ---------- Mock: same responses as the API, stored in localStorage ----------

const STORAGE_KEY = 'tailormade.applications'

function loadMock() {
  return loadLocal(STORAGE_KEY, [])
}

function saveMock(applications) {
  saveLocal(STORAGE_KEY, applications)
}

const mock = {
  async list() {
    return { applications: loadMock() }
  },

  async create(job) {
    const applications = loadMock()
    if (applications.some((app) => app.job.id === job.id)) {
      throw mockError('This job is already on your board', 409)
    }
    const now = new Date().toISOString()
    const application = {
      id: Math.max(0, ...applications.map((app) => app.id)) + 1,
      status: 'saved',
      notes: null,
      applied_at: null,
      updated_at: now,
      resume_version_id: null,
      job: { id: job.id, company: job.company, title: job.title },
    }
    saveMock([...applications, application])
    return application
  },

  async update(id, changes) {
    const applications = loadMock()
    const current = applications.find((app) => app.id === id)
    if (!current) {
      throw mockError(`Application ${id} not found`, 404)
    }
    const now = new Date().toISOString()
    const updated = { ...current, ...changes, updated_at: now }
    // Same rule as the API: moving to "applied" fills in applied_at
    if (changes.status === 'applied' && !current.applied_at) {
      updated.applied_at = now
    }
    saveMock(applications.map((app) => (app.id === id ? updated : app)))
    return updated
  },

  async remove(id) {
    saveMock(loadMock().filter((app) => app.id !== id))
    return {}
  },
}

// ---------- What the components use ----------

export function getApplications() {
  return USE_MOCK ? mock.list() : request('/api/applications')
}

export function addApplication(job) {
  return USE_MOCK
    ? mock.create(job)
    : request('/api/applications', {
        method: 'POST',
        body: JSON.stringify({ job_id: job.id }),
      })
}

export function updateApplication(id, changes) {
  return USE_MOCK
    ? mock.update(id, changes)
    : request(`/api/applications/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(changes),
      })
}

export function removeApplication(id) {
  return USE_MOCK ? mock.remove(id) : request(`/api/applications/${id}`, { method: 'DELETE' })
}

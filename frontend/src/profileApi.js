// Base resume the tailor starts from.
//   GET /api/profile → { profile: {...} | null, resume: { id, title, content, updated_at } | null }
//   PUT /api/profile   { resume?: "plain text", profile?: { name, email, phone, location, links[], education[] } }
// PUT returns the same shape as GET.
import { USE_MOCK, loadLocal, request, saveLocal } from './api.js'

export const MAX_RESUME_CHARS = 20000

const STORAGE_KEY = 'tailormade.profile'

const mock = {
  async get() {
    return loadLocal(STORAGE_KEY, { profile: null, resume: null })
  },
  async put(body) {
    const current = loadLocal(STORAGE_KEY, { profile: null, resume: null })
    const next = {
      profile: 'profile' in body ? body.profile : current.profile,
      resume:
        'resume' in body
          ? { id: 1, title: null, content: body.resume, updated_at: new Date().toISOString() }
          : current.resume,
    }
    saveLocal(STORAGE_KEY, next)
    return next
  },
}

export function getProfile() {
  return USE_MOCK ? mock.get() : request('/api/profile')
}

export function saveProfile(body) {
  return USE_MOCK
    ? mock.put(body)
    : request('/api/profile', { method: 'PUT', body: JSON.stringify(body) })
}

// The tailor's 400 when there's nothing to tailor from
export function isNoResumeError(status, message) {
  return status === 400 && /base resume/i.test(message || '')
}

// Base resume the tailor starts from, in the sections of Jake's resume.
//   GET  /api/profile → { profile: {...} | null, resume: { id, title, content, updated_at } | null }
//   PUT  /api/profile   { profile: { name, email, phone, location, links[], education[],
//                                    experience[], projects[], skills{}, upload? } }
//        (the API writes the plain-text copy the tailor reads; returns the same shape as GET)
//   POST /api/profile/upload?filename=…  body: the PDF or .docx file
//        → { profile, upload: { blob_path, filename, uploaded_at } | null }  (not saved yet)
import { USE_MOCK, loadLocal, request, saveLocal } from './api.js'

export const MAX_RESUME_CHARS = 20000
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024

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

const mockUpload = {
  name: 'Sam Rivera',
  email: 'sam@terpmail.umd.edu',
  phone: '301-555-0100',
  location: 'College Park, MD',
  links: ['github.com/samrivera'],
  education: [
    {
      school: 'University of Maryland',
      degree: 'B.S. Information Science',
      location: 'College Park, MD',
      dates: 'Aug 2022 – May 2026',
      details: '',
    },
  ],
  experience: [
    {
      title: 'Data Intern',
      company: 'Greenway Foods',
      location: 'Baltimore, MD',
      dates: 'Jun 2024 – Aug 2024',
      bullets: ['Wrote SQL queries for weekly sales reports', 'Cleaned sales data in Excel'],
    },
  ],
  projects: [
    { name: 'TailorMade', tech: 'React, Python, Azure', dates: 'Fall 2026', bullets: ['Built a job feed'] },
  ],
  skills: { languages: 'Python, SQL, JavaScript', frameworks: 'React, Flask', tools: 'Git, Azure', libraries: 'pandas' },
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

export async function uploadResume(file) {
  if (USE_MOCK) {
    await new Promise((resolve) => setTimeout(resolve, 800))
    const upload = { blob_path: 'mock/uploads/resume.pdf', filename: file.name, uploaded_at: new Date().toISOString() }
    return { profile: { ...mockUpload, upload }, upload }
  }
  return request(`/api/profile/upload?filename=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  })
}

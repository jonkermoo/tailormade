// My resumes: several named resumes per user. Shapes follow docs/api.md.
//   GET    /api/resumes                → { resumes: [{ id, title, source, isMain, job, upload, suggestionLists, updated_at }] }
//   POST   /api/resumes                  { title, profile, source } or { fromId, jobId?, title? }
//   GET    /api/resumes/{id}           → the resume with profile (its sections) and suggestionLists
//   PATCH  /api/resumes/{id}             { title?, profile?, isMain? }
//   DELETE /api/resumes/{id}
//   POST   /api/resumes/{id}/pdf       → { pdfUrl }
//   GET    /api/resumes/{id}/original  → { url, filename }
//   POST   /api/resumes/{id}/suggest     { jobId?, ask? } → { suggestions: [...], list }  (the list is saved on the resume)
//   PATCH  /api/resumes/{id}/suggestions/{listId}  { itemId, status: open | kept | dismissed } → the list
//   DELETE /api/resumes/{id}/suggestions/{listId}
// A saved list: { id, job: { id, company, title } | null, ask, createdAt,
//                 items: [{ id, section, entry, bullet, from, to, why, status }] }
import { USE_MOCK, loadLocal, mockError, request, saveLocal } from './api.js'

export function listResumes() {
  return USE_MOCK ? mock.list() : request('/api/resumes')
}

export function getResume(id) {
  return USE_MOCK ? mock.get(id) : request(`/api/resumes/${id}`)
}

export function createResume(body) {
  return USE_MOCK ? mock.create(body) : request('/api/resumes', { method: 'POST', body: JSON.stringify(body) })
}

export function updateResume(id, changes) {
  return USE_MOCK
    ? mock.update(id, changes)
    : request(`/api/resumes/${id}`, { method: 'PATCH', body: JSON.stringify(changes) })
}

export function deleteResume(id) {
  return USE_MOCK ? mock.remove(id) : request(`/api/resumes/${id}`, { method: 'DELETE' })
}

export function resumePdf(id) {
  return USE_MOCK ? mock.noFiles() : request(`/api/resumes/${id}/pdf`, { method: 'POST' })
}

export function resumeOriginal(id) {
  return USE_MOCK ? mock.original(id) : request(`/api/resumes/${id}/original`)
}

export function suggestEdits(id, { jobId, ask } = {}) {
  const body = {}
  if (jobId) body.jobId = jobId
  if (ask) body.ask = ask
  return USE_MOCK
    ? mock.suggest(id, body)
    : request(`/api/resumes/${id}/suggest`, { method: 'POST', body: JSON.stringify(body) })
}

export function markSuggestion(id, listId, itemId, status) {
  return USE_MOCK
    ? mock.mark(id, listId, itemId, status)
    : request(`/api/resumes/${id}/suggestions/${listId}`, { method: 'PATCH', body: JSON.stringify({ itemId, status }) })
}

export function deleteSuggestionList(id, listId) {
  return USE_MOCK
    ? mock.dropList(id, listId)
    : request(`/api/resumes/${id}/suggestions/${listId}`, { method: 'DELETE' })
}

// Bullet lines by id, the same way the API numbers them: e0.1 = experience 0, bullet 1
export function bulletAt(profile, suggestion) {
  return profile?.[suggestion.section]?.[suggestion.entry]?.bullets?.[suggestion.bullet]
}

// ---------- Mock (VITE_USE_MOCK=true) ----------

const KEY = 'tailormade.resumes'
const PROFILE_KEY = 'tailormade.profile' // what the Tailor button's mock reads

const now = () => new Date().toISOString()
const summary = ({ profile, suggestionLists = [], ...rest }) => ({ // eslint-disable-line no-unused-vars
  ...rest,
  suggestionLists: suggestionLists.map(({ items = [], ...l }) => ({
    id: l.id, job: l.job, createdAt: l.createdAt,
    count: items.length, open: items.filter((i) => i.status === 'open').length,
  })),
})

// A one-page PDF with a few lines of text, so "the original file" has something to show in mock mode
function mockPdf(lines) {
  const esc = (t) => t.replace(/[\\()]/g, (c) => `\\${c}`)
  const text = lines.map((t, i) => `BT /F1 ${i ? 11 : 20} Tf 72 ${740 - i * 22} Td (${esc(t)}) Tj ET`).join('\n')
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets = objs.map((o, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return URL.createObjectURL(new Blob([out], { type: 'application/pdf' }))
}

function profileText(p) {
  const lines = [p.name]
  for (const r of p.experience || []) lines.push(`${r.title}, ${r.company}`, ...(r.bullets || []).map((b) => `- ${b}`))
  for (const r of p.projects || []) lines.push(r.name, ...(r.bullets || []).map((b) => `- ${b}`))
  return lines.filter(Boolean).join('\n')
}

function load() {
  let list = loadLocal(KEY, null)
  if (!list) {
    // First visit: the old single-resume mock becomes the Main resume
    const old = loadLocal(PROFILE_KEY, {})?.profile
    list = old
      ? [{ id: 1, title: 'Main resume', source: old.upload ? 'upload' : 'form', isMain: true, job: null,
           profile: old, created_at: now(), updated_at: now() }]
      : []
    saveLocal(KEY, list)
  }
  return list
}

function store(list) {
  saveLocal(KEY, list)
  const main = list.find((r) => r.isMain)
  saveLocal(PROFILE_KEY, main
    ? { profile: main.profile, resume: { id: main.id, title: main.title, content: profileText(main.profile), updated_at: main.updated_at } }
    : { profile: null, resume: null })
}

function withUpload(r) {
  const u = r.profile?.upload
  return { ...r, upload: u ? { filename: u.filename, uploaded_at: u.uploaded_at } : null }
}

function find(list, id) {
  const r = list.find((x) => x.id === Number(id))
  if (!r) throw mockError(`Resume ${id} not found`, 404)
  return r
}

const MOCK_JOBS = {
  1: { id: 1, company: 'GitLab', title: 'Backend Engineer (Python)' },
  2: { id: 2, company: 'NASA', title: 'IT Specialist (Data Management)' },
  3: { id: 3, company: 'Acme Analytics', title: 'Junior Data Analyst' },
}

// Rewrites a few weak openings the way the real prompt asks: same facts, stronger verb
const VERBS = [
  [/^worked on\s+/i, 'Built '],
  [/^helped (to )?/i, ''],
  [/^made\s+/i, 'Built '],
  [/^responsible for\s+/i, 'Ran '],
  [/^did\s+/i, 'Completed '],
]

const mock = {
  async list() {
    const list = load()
    const sorted = [...list].sort((a, b) => (b.isMain - a.isMain) || b.updated_at.localeCompare(a.updated_at))
    return { resumes: sorted.map((r) => summary(withUpload(r))) }
  },
  async get(id) {
    return withUpload(find(load(), id))
  },
  async create(body) {
    await new Promise((r) => setTimeout(r, 200))
    const list = load()
    let profile = body.profile || {}
    let source = body.source || 'form'
    let job = null
    let title = body.title
    if (body.fromId) {
      const from = find(list, body.fromId)
      profile = structuredClone(from.profile)
      delete profile.upload
      job = body.jobId ? MOCK_JOBS[body.jobId] || { id: body.jobId, company: 'Company', title: 'Job' } : null
      source = job ? 'tailored' : 'form'
      title = title || (job ? `${job.company} resume` : `${from.title} (copy)`)
    }
    if (source === 'upload' && !profile.upload) source = 'form'
    const resume = {
      id: Math.max(0, ...list.map((r) => r.id)) + 1,
      title: (title || 'Untitled resume').trim(),
      source, job, isMain: list.length === 0, profile,
      created_at: now(), updated_at: now(),
    }
    store([...list, resume])
    return withUpload(resume)
  },
  async update(id, changes) {
    await new Promise((r) => setTimeout(r, 150))
    let list = load()
    const r = find(list, id)
    const next = { ...r, updated_at: now() }
    if ('title' in changes) {
      if (!changes.title?.trim()) throw mockError('title must be some text', 400)
      next.title = changes.title.trim()
    }
    if ('profile' in changes) next.profile = { ...changes.profile, ...(r.profile.upload ? { upload: r.profile.upload } : {}) }
    if (changes.isMain) list = list.map((x) => ({ ...x, isMain: false }))
    if (changes.isMain) next.isMain = true
    store(list.map((x) => (x.id === r.id ? next : x)))
    return withUpload(next)
  },
  async remove(id) {
    const list = load()
    const r = find(list, id)
    let rest = list.filter((x) => x !== r)
    if (r.isMain && rest.length) {
      const newest = [...rest].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0]
      rest = rest.map((x) => (x === newest ? { ...x, isMain: true } : x))
    }
    store(rest)
    return { deleted: r.id }
  },
  async original(id) {
    const r = find(load(), id)
    if (!r.profile?.upload) throw mockError("This resume wasn't uploaded as a file", 404)
    const p = r.profile
    const lines = [p.name || 'Your name', '(Mock mode: a stand-in for your uploaded file.)']
    for (const e of p.experience || []) lines.push('', `${e.title}, ${e.company}`, ...(e.bullets || []).map((b) => `- ${b}`))
    for (const e of p.projects || []) lines.push('', e.name, ...(e.bullets || []).map((b) => `- ${b}`))
    return { url: mockPdf(lines), filename: r.profile.upload.filename }
  },
  async mark(id, listId, itemId, status) {
    const list = load()
    const r = find(list, id)
    const lst = (r.suggestionLists || []).find((l) => l.id === listId)
    const item = lst?.items.find((i) => i.id === itemId)
    if (!item) throw mockError("That suggestion wasn't found", 404)
    item.status = status
    saveLocal(KEY, list)
    return lst
  },
  async dropList(id, listId) {
    const list = load()
    const r = find(list, id)
    r.suggestionLists = (r.suggestionLists || []).filter((l) => l.id !== listId)
    saveLocal(KEY, list)
    return { deleted: listId }
  },
  async noFiles() {
    throw mockError('PDFs and original files need the live API (they live in Blob Storage).', 501)
  },
  async suggest(id, body) {
    await new Promise((r) => setTimeout(r, 900))
    const r = find(load(), id)
    const out = []
    for (const section of ['experience', 'projects']) {
      ;(r.profile[section] || []).forEach((entry, i) => {
        ;(entry.bullets || []).forEach((line, j) => {
          if (out.length >= 6) return
          let to = line
          for (const [pattern, verb] of VERBS) to = to.replace(pattern, verb)
          to = to.charAt(0).toUpperCase() + to.slice(1)
          let why = 'Start with a strong verb'
          if (to === line && !/\d|\[number\]/.test(line)) {
            to = `${line} for [number] people`
            why = 'Add a number if you have one'
          }
          if (to !== line) out.push({ id: `${section[0]}${i}.${j}`, section, entry: i, bullet: j, from: line, to, why })
        })
      })
    }
    const jobId = body.jobId || r.job?.id
    if (jobId && out[0]) out[0].why = `Matches what ${MOCK_JOBS[jobId]?.company || 'the job'} asks for`
    if (body.ask) out.splice(3)
    let saved = null
    if (out.length) {
      const all = load()
      const target = find(all, id)
      saved = {
        id: Math.random().toString(36).slice(2, 14),
        job: jobId ? MOCK_JOBS[jobId] || { id: jobId, company: 'Company', title: 'Job' } : null,
        ask: body.ask || null,
        createdAt: now(),
        items: out.map((s) => ({ ...s, status: 'open' })),
      }
      target.suggestionLists = [saved, ...(target.suggestionLists || [])].slice(0, 20)
      saveLocal(KEY, all)
    }
    return { suggestions: out, jobId: jobId || null, list: saved }
  },
}

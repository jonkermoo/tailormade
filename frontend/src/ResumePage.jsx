import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_UPLOAD_BYTES, getProfile, saveProfile, uploadResume } from './profileApi.js'

// The base resume, in the sections of Jake's resume. Two ways to fill it:
// upload a PDF or Word file (the API reads it into these sections), or type it in.
const CONTACT_FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'phone', label: 'Phone', type: 'tel' },
  { key: 'location', label: 'Location', type: 'text' },
]

const SECTIONS = [
  {
    key: 'education',
    title: 'Education',
    add: 'Add school',
    fields: [
      { key: 'school', label: 'School' },
      { key: 'location', label: 'Location' },
      { key: 'degree', label: 'Degree' },
      { key: 'dates', label: 'Dates', placeholder: 'Aug 2022 – May 2026' },
      { key: 'details', label: 'Details', placeholder: 'GPA, honors, coursework', wide: true },
    ],
  },
  {
    key: 'experience',
    title: 'Experience',
    add: 'Add job',
    bullets: true,
    fields: [
      { key: 'title', label: 'Title' },
      { key: 'dates', label: 'Dates', placeholder: 'Jun 2024 – Aug 2024' },
      { key: 'company', label: 'Company' },
      { key: 'location', label: 'Location' },
    ],
  },
  {
    key: 'projects',
    title: 'Projects',
    add: 'Add project',
    bullets: true,
    fields: [
      { key: 'name', label: 'Project name' },
      { key: 'dates', label: 'Dates' },
      { key: 'tech', label: 'Technologies', placeholder: 'Python, Flask, React', wide: true },
    ],
  },
]

const SKILL_FIELDS = [
  { key: 'languages', label: 'Languages', placeholder: 'Python, SQL, JavaScript' },
  { key: 'frameworks', label: 'Frameworks', placeholder: 'React, Flask' },
  { key: 'tools', label: 'Developer tools', placeholder: 'Git, VS Code, Azure' },
  { key: 'libraries', label: 'Libraries', placeholder: 'pandas, NumPy' },
]

function emptyEntry(section) {
  const entry = Object.fromEntries(section.fields.map((f) => [f.key, '']))
  if (section.bullets) entry.bullets = ''
  return entry
}

const str = (v) => (v == null ? '' : String(v))

// API profile → form state (bullets as one line each in a textarea)
function formFromProfile(profile) {
  const p = profile || {}
  const contact = p.contact && typeof p.contact === 'object' ? p.contact : p
  const form = {
    name: str(contact.name),
    email: str(contact.email),
    phone: str(contact.phone),
    location: str(contact.location),
    links: (Array.isArray(contact.links) ? contact.links : []).join('\n'),
    skills: Object.fromEntries(SKILL_FIELDS.map((f) => [f.key, str(p.skills?.[f.key])])),
    upload: p.upload || null,
  }
  for (const section of SECTIONS) {
    form[section.key] = (Array.isArray(p[section.key]) ? p[section.key] : []).map((item) => {
      const entry = emptyEntry(section)
      for (const f of section.fields) entry[f.key] = str(item[f.key] ?? (f.key === 'dates' ? item.year : ''))
      if (section.bullets) entry.bullets = (Array.isArray(item.bullets) ? item.bullets : []).join('\n')
      return entry
    })
  }
  return form
}

// Form state → API profile; keeps profile keys this form doesn't know about
function profileFromForm(form, original) {
  const rest = { ...(original || {}) }
  delete rest.contact
  const profile = {
    ...rest,
    name: form.name.trim(),
    email: form.email.trim(),
    phone: form.phone.trim(),
    location: form.location.trim(),
    links: form.links
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    skills: Object.fromEntries(SKILL_FIELDS.map((f) => [f.key, form.skills[f.key].trim()])),
  }
  if (form.upload) profile.upload = form.upload
  for (const section of SECTIONS) {
    profile[section.key] = form[section.key]
      .map((entry) => {
        const item = Object.fromEntries(section.fields.map((f) => [f.key, entry[f.key].trim()]))
        if (section.bullets) {
          item.bullets = entry.bullets
            .split('\n')
            .map((b) => b.replace(/^[•\-*·]\s*/, '').trim())
            .filter(Boolean)
        }
        return item
      })
      .filter((item) => section.fields.some((f) => item[f.key]))
  }
  return profile
}

function hasSections(profile) {
  const p = profile || {}
  return Boolean(
    p.experience?.length || p.projects?.length || Object.values(p.skills || {}).some(Boolean),
  )
}

function formatDateTime(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function UploadBox({ onUploaded, disabled }) {
  const inputRef = useRef(null)
  const [state, setState] = useState({ status: 'idle', message: null }) // idle | reading | done | error

  async function handleFile(file) {
    if (!file) return
    if (file.size > MAX_UPLOAD_BYTES) {
      setState({ status: 'error', message: 'That file is over 2 MB. Upload a smaller PDF or Word file.' })
      return
    }
    if (!/\.(pdf|docx)$/i.test(file.name)) {
      setState({ status: 'error', message: 'Upload a PDF or a Word (.docx) file.' })
      return
    }
    setState({ status: 'reading', message: null })
    try {
      const result = await uploadResume(file)
      onUploaded(result.profile)
      setState({
        status: 'done',
        message: `Filled in from ${file.name}. Check each section below, then click Save resume.`,
      })
    } catch (err) {
      setState({ status: 'error', message: `Couldn't read that file: ${err.message}` })
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const reading = state.status === 'reading'
  return (
    <section className="upload-box">
      <h3>Upload your resume</h3>
      <p className="job-meta">
        PDF or Word (.docx), up to 2 MB. We read it into the sections below so you can check it
        before saving. Tailored versions come out in Jake's resume format.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="visually-hidden"
        id="resume-file"
        onChange={(e) => handleFile(e.target.files?.[0])}
        disabled={reading || disabled}
      />
      <label htmlFor="resume-file" className={`upload-button${reading || disabled ? ' disabled' : ''}`}>
        {reading ? 'Reading your resume…' : 'Choose a file'}
      </label>
      {reading && (
        <p className="job-meta" role="status">
          This takes about 10–20 seconds.
        </p>
      )}
      {state.status === 'done' && (
        <p className="saved-note" role="status">
          {state.message}
        </p>
      )}
      {state.status === 'error' && (
        <p className="error" role="alert">
          {state.message}
        </p>
      )}
    </section>
  )
}

function EntrySection({ section, items, onChange }) {
  function updateEntry(index, key, value) {
    onChange(items.map((item, i) => (i === index ? { ...item, [key]: value } : item)))
  }

  return (
    <fieldset>
      <legend>{section.title}</legend>
      {items.length === 0 && <p className="job-meta">Nothing added yet.</p>}
      {items.map((item, i) => (
        <div key={i} className="entry-row">
          <div className="field-grid">
            {section.fields.map((f) => (
              <label key={f.key} className={`field${f.wide ? ' wide' : ''}`}>
                {f.label}
                <input
                  value={item[f.key]}
                  placeholder={f.placeholder}
                  onChange={(e) => updateEntry(i, f.key, e.target.value)}
                />
              </label>
            ))}
          </div>
          {section.bullets && (
            <label className="field">
              Bullet points (one per line)
              <textarea
                rows={3}
                value={item.bullets}
                onChange={(e) => updateEntry(i, 'bullets', e.target.value)}
              />
            </label>
          )}
          <button
            type="button"
            className="link-button"
            onClick={() => onChange(items.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="secondary" onClick={() => onChange([...items, emptyEntry(section)])}>
        {section.add}
      </button>
    </fieldset>
  )
}

function ResumePage() {
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [loadError, setLoadError] = useState(null)
  const [data, setData] = useState(null)
  const [form, setForm] = useState(formFromProfile(null))
  const [saveState, setSaveState] = useState({ status: 'idle', error: null }) // idle | saving | saved | error

  const load = useCallback(() => {
    setStatus('loading')
    getProfile()
      .then((result) => {
        setData(result)
        setForm(formFromProfile(result.profile))
        setStatus('ready')
      })
      .catch((err) => {
        setLoadError(err.message)
        setStatus('error')
      })
  }, [])

  useEffect(load, [load])

  function update(key, value) {
    setForm((f) => ({ ...f, [key]: value }))
    if (saveState.status !== 'saving') setSaveState({ status: 'idle', error: null })
  }

  function onUploaded(profile) {
    setForm(formFromProfile(profile))
    setSaveState({ status: 'idle', error: null })
  }

  async function submit(e) {
    e.preventDefault()
    const profile = profileFromForm(form, data?.profile)
    if (!profile.name) {
      setSaveState({ status: 'error', error: 'Add your name. It goes at the top of the PDF.' })
      return
    }
    if (!hasSections(profile)) {
      setSaveState({
        status: 'error',
        error: 'Add at least one job, project or skill first. The tailor needs something to work from.',
      })
      return
    }
    setSaveState({ status: 'saving', error: null })
    try {
      const result = await saveProfile({ profile })
      setData(result)
      setForm(formFromProfile(result.profile))
      setSaveState({ status: 'saved', error: null })
    } catch (err) {
      setSaveState({ status: 'error', error: `Couldn't save: ${err.message}` })
    }
  }

  if (status === 'loading') return <p className="job-meta">Loading your resume…</p>
  if (status === 'error') {
    return (
      <div className="error">
        Couldn't load your resume: {loadError}{' '}
        <button className="link-button" onClick={load}>
          Try again
        </button>
      </div>
    )
  }

  const saving = saveState.status === 'saving'
  const pastedOnly = data?.resume?.content && !hasSections(data?.profile)

  return (
    <div className="resume-page">
      <div className="resume-intro">
        <h2>My resume</h2>
        <p className="job-meta">
          This is the base resume every tailored version starts from. The tailor only rewords
          what's here; it never adds jobs, degrees or skills you don't list.
        </p>
        {!data?.resume && (
          <p className="notice">You haven't added a resume yet. Tailor needs one to work.</p>
        )}
        {pastedOnly && (
          <p className="notice">
            Your resume is saved as pasted text. Upload a file or fill in the sections below to
            switch to the new format; until then, Tailor keeps using the pasted text.
          </p>
        )}
      </div>

      <UploadBox onUploaded={onUploaded} disabled={saving} />

      <p className="or-divider">
        <span>or fill it in yourself</span>
      </p>

      <form className="resume-form" onSubmit={submit}>
        <fieldset>
          <legend>Contact (printed at the top of the PDF)</legend>
          <div className="field-grid">
            {CONTACT_FIELDS.map(({ key, label, type }) => (
              <label key={key} className="field">
                {label}
                <input type={type} value={form[key]} onChange={(e) => update(key, e.target.value)} />
              </label>
            ))}
          </div>
          <label className="field">
            Links (one per line)
            <textarea
              value={form.links}
              onChange={(e) => update('links', e.target.value)}
              rows={2}
              placeholder="github.com/you"
            />
          </label>
        </fieldset>

        {SECTIONS.map((section) => (
          <EntrySection
            key={section.key}
            section={section}
            items={form[section.key]}
            onChange={(items) => update(section.key, items)}
          />
        ))}

        <fieldset>
          <legend>Technical skills</legend>
          <div className="field-grid">
            {SKILL_FIELDS.map((f) => (
              <label key={f.key} className="field">
                {f.label}
                <input
                  value={form.skills[f.key]}
                  placeholder={f.placeholder}
                  onChange={(e) => update('skills', { ...form.skills, [f.key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </fieldset>

        <div className="resume-actions">
          <button type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save resume'}
          </button>
          {saveState.status === 'saved' && (
            <span className="saved-note" role="status">
              Saved.
            </span>
          )}
          {data?.resume?.updated_at && saveState.status !== 'saved' && (
            <span className="job-meta">Last saved {formatDateTime(data.resume.updated_at)}</span>
          )}
        </div>
        {saveState.status === 'error' && (
          <p className="error" role="alert">
            {saveState.error}
          </p>
        )}
      </form>
    </div>
  )
}

export default ResumePage

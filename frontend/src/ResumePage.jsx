import { useCallback, useEffect, useState } from 'react'
import { MAX_RESUME_CHARS, getProfile, saveProfile } from './profileApi.js'

const EMPTY_EDUCATION = { degree: '', school: '', dates: '', details: '' }
const CONTACT_FIELDS = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'email', label: 'Email', type: 'email' },
  { key: 'phone', label: 'Phone', type: 'tel' },
  { key: 'location', label: 'Location', type: 'text' },
]

function formFromData(data) {
  const profile = data?.profile || {}
  const contact = profile.contact && typeof profile.contact === 'object' ? profile.contact : profile
  return {
    resume: data?.resume?.content || '',
    name: contact.name || '',
    email: contact.email || '',
    phone: contact.phone || '',
    location: contact.location || '',
    links: (Array.isArray(contact.links) ? contact.links : []).join('\n'),
    education: (Array.isArray(profile.education) ? profile.education : []).map((ed) => ({
      degree: ed.degree || '',
      school: ed.school || '',
      dates: ed.dates || (ed.year != null ? String(ed.year) : ''),
      details: ed.details || '',
    })),
  }
}

// Keep any profile keys this form doesn't know about; write contact fields flat
function profileFromForm(form, original) {
  const rest = { ...(original || {}) }
  delete rest.contact
  return {
    ...rest,
    name: form.name.trim(),
    email: form.email.trim(),
    phone: form.phone.trim(),
    location: form.location.trim(),
    links: form.links
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    education: form.education
      .map((ed) => ({
        degree: ed.degree.trim(),
        school: ed.school.trim(),
        dates: ed.dates.trim(),
        details: ed.details.trim(),
      }))
      .filter((ed) => ed.degree || ed.school),
  }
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

function ResumePage() {
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [loadError, setLoadError] = useState(null)
  const [data, setData] = useState(null)
  const [form, setForm] = useState(formFromData(null))
  const [saveState, setSaveState] = useState({ status: 'idle', error: null }) // idle | saving | saved | error

  const load = useCallback(() => {
    setStatus('loading')
    getProfile()
      .then((result) => {
        setData(result)
        setForm(formFromData(result))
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

  function updateEducation(index, key, value) {
    update(
      'education',
      form.education.map((ed, i) => (i === index ? { ...ed, [key]: value } : ed)),
    )
  }

  async function submit(e) {
    e.preventDefault()
    if (!form.resume.trim()) {
      setSaveState({ status: 'error', error: 'Paste your resume text first. The tailor needs it.' })
      return
    }
    setSaveState({ status: 'saving', error: null })
    try {
      const result = await saveProfile({
        resume: form.resume,
        profile: profileFromForm(form, data?.profile),
      })
      setData(result)
      setForm(formFromData(result))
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

  return (
    <form className="resume-form" onSubmit={submit}>
      <div className="resume-intro">
        <h2>My resume</h2>
        <p className="job-meta">
          This is the base resume every tailored version starts from. The tailor only rewords
          what's here; it never adds jobs, degrees or skills you don't list.
        </p>
        {!data?.resume && (
          <p className="notice">You haven't added a resume yet. Tailor needs one to work.</p>
        )}
      </div>

      <label className="field">
        <span>
          Resume text <span className="required">required</span>
        </span>
        <textarea
          value={form.resume}
          onChange={(e) => update('resume', e.target.value)}
          rows={16}
          maxLength={MAX_RESUME_CHARS}
          placeholder={'Paste your whole resume here: experience with bullets, skills, projects…'}
        />
        <span className="job-meta char-count">
          {form.resume.length.toLocaleString()} / {MAX_RESUME_CHARS.toLocaleString()} characters
          {data?.resume?.updated_at && ` · last saved ${formatDateTime(data.resume.updated_at)}`}
        </span>
      </label>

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
            placeholder="https://github.com/you"
          />
        </label>
      </fieldset>

      <fieldset>
        <legend>Education</legend>
        {form.education.length === 0 && <p className="job-meta">No education added.</p>}
        {form.education.map((ed, i) => (
          <div key={i} className="education-row">
            <div className="field-grid">
              <label className="field">
                Degree
                <input value={ed.degree} onChange={(e) => updateEducation(i, 'degree', e.target.value)} />
              </label>
              <label className="field">
                School
                <input value={ed.school} onChange={(e) => updateEducation(i, 'school', e.target.value)} />
              </label>
              <label className="field">
                Dates
                <input
                  value={ed.dates}
                  onChange={(e) => updateEducation(i, 'dates', e.target.value)}
                  placeholder="2023 – 2027"
                />
              </label>
              <label className="field">
                Details
                <input
                  value={ed.details}
                  onChange={(e) => updateEducation(i, 'details', e.target.value)}
                  placeholder="GPA, honors, coursework"
                />
              </label>
            </div>
            <button
              type="button"
              className="link-button"
              onClick={() => update('education', form.education.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
        ))}
        <button
          type="button"
          className="secondary"
          onClick={() => update('education', [...form.education, { ...EMPTY_EDUCATION }])}
        >
          Add education
        </button>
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
      </div>
      {saveState.status === 'error' && (
        <p className="error" role="alert">
          {saveState.error}
        </p>
      )}
    </form>
  )
}

export default ResumePage

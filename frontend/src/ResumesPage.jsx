import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  bulletAt,
  createResume,
  deleteResume,
  getResume,
  listResumes,
  resumeOriginal,
  resumePdf,
  suggestEdits,
  updateResume,
} from './resumesApi.js'
import { MAX_UPLOAD_BYTES, uploadResume } from './profileApi.js'
import { getApplications } from './trackerApi.js'
import { CompanyLogo } from './jobBits.jsx'
import { formatDate } from './jobUtils.js'
import './resumes.css'

// My resumes: a dashboard of named resumes ("Main resume", "Stripe resume"…).
// Open one to edit it right on the page; AI comments sit in the margin and
// change nothing until you approve them and press Save.
function ResumesPage() {
  const [open, setOpen] = useState(null) // { id, suggest } | null

  if (open) {
    return (
      <ResumeEditor
        key={open.id}
        id={open.id}
        suggestOnOpen={open.suggest}
        onBack={() => setOpen(null)}
        onOpen={(id, suggest = false) => setOpen({ id, suggest })}
      />
    )
  }
  return <Dashboard onOpen={(id) => setOpen({ id, suggest: false })} />
}

// ---------- Dashboard ----------

function Dashboard({ onOpen }) {
  const [resumes, setResumes] = useState([])
  const [status, setStatus] = useState('loading')
  const [error, setError] = useState(null)
  const [renaming, setRenaming] = useState(null)

  const load = useCallback(() => {
    setStatus('loading')
    listResumes()
      .then((data) => {
        setResumes(data.resumes || [])
        setStatus('ready')
      })
      .catch((err) => {
        setError(err.message)
        setStatus('error')
      })
  }, [])

  useEffect(load, [load])

  async function rename(resume, title) {
    setRenaming(null)
    const clean = title.trim()
    if (!clean || clean === resume.title) return
    setResumes((list) => list.map((r) => (r.id === resume.id ? { ...r, title: clean } : r)))
    try {
      await updateResume(resume.id, { title: clean })
    } catch (err) {
      setResumes((list) => list.map((r) => (r.id === resume.id ? resume : r)))
      setError(`Couldn't rename: ${err.message}`)
    }
  }

  async function remove(resume) {
    const extra = resume.isMain ? ' It is your Main resume; the most recently edited one becomes Main.' : ''
    if (!window.confirm(`Delete "${resume.title}"? This can't be undone.${extra}`)) return
    setError(null)
    try {
      await deleteResume(resume.id)
      load()
    } catch (err) {
      setError(`Couldn't delete: ${err.message}`)
    }
  }

  async function pdf(resume) {
    setError(null)
    const err = await openFile(() => resumePdf(resume.id).then((d) => d.pdfUrl))
    if (err) setError(err)
  }

  if (status === 'loading') return <p className="job-meta">Loading your resumes…</p>
  if (status === 'error' && !resumes.length) {
    return (
      <div className="error">
        Couldn't load your resumes: {error}{' '}
        <button className="link-button" onClick={load}>
          Try again
        </button>
      </div>
    )
  }

  return (
    <section className="resumes">
      <div className="res-head">
        <h2>My resumes</h2>
        <span className="job-meta">
          {resumes.length} {resumes.length === 1 ? 'resume' : 'resumes'}
        </span>
      </div>
      <p className="job-meta res-intro">
        Keep one resume per kind of job. <strong>Main</strong> is the one the Tailor buttons on the Jobs and
        Tracker tabs use.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="res-grid">
        <NewResumeCard onCreated={onOpen} onError={setError} />
        {resumes.map((r) => (
          <ResumeCard
            key={r.id}
            resume={r}
            renaming={renaming === r.id}
            onOpen={() => onOpen(r.id)}
            onRenameStart={() => setRenaming(r.id)}
            onRename={(title) => rename(r, title)}
            onRenameCancel={() => setRenaming(null)}
            onPdf={() => pdf(r)}
            onDelete={() => remove(r)}
          />
        ))}
      </div>
    </section>
  )
}

const UPLOAD_TYPES = /\.(pdf|docx)$/i

function NewResumeCard({ onCreated, onError }) {
  const [busy, setBusy] = useState(null) // 'reading' | 'blank' | null
  const inputRef = useRef(null)

  async function upload(file) {
    if (!file) return
    onError(null)
    if (file.size > MAX_UPLOAD_BYTES) return onError('That file is over 2 MB. Upload a smaller PDF or Word file.')
    if (!UPLOAD_TYPES.test(file.name)) return onError('Upload a PDF or a Word (.docx) file.')
    setBusy('reading')
    try {
      const { profile } = await uploadResume(file)
      const title = file.name.replace(UPLOAD_TYPES, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded resume'
      const created = await createResume({ title, profile, source: 'upload' })
      onCreated(created.id)
    } catch (err) {
      onError(`Couldn't read that file: ${err.message}`)
      setBusy(null)
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  async function blank() {
    onError(null)
    setBusy('blank')
    try {
      const created = await createResume({ title: 'Untitled resume', profile: {}, source: 'form' })
      onCreated(created.id)
    } catch (err) {
      onError(`Couldn't start a resume: ${err.message}`)
      setBusy(null)
    }
  }

  return (
    <div
      className="res-new"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (!busy) upload(e.dataTransfer.files?.[0])
      }}
    >
      <h3>New resume</h3>
      <input
        ref={inputRef}
        id="resume-upload"
        type="file"
        className="visually-hidden"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(e) => upload(e.target.files?.[0])}
        disabled={!!busy}
      />
      <label htmlFor="resume-upload" className={`res-drop ${busy ? 'disabled' : ''}`}>
        {busy === 'reading' ? (
          <>
            <span className="spinner" aria-hidden="true" /> Reading your resume…
            <small>About 10–20 seconds</small>
          </>
        ) : (
          <>
            Upload a PDF or Word file
            <small>Drop it here or click to choose · up to 2 MB</small>
          </>
        )}
      </label>
      <button className="btn-secondary" onClick={blank} disabled={!!busy}>
        {busy === 'blank' ? 'Starting…' : 'Start from a blank page'}
      </button>
    </div>
  )
}

function SourceChip({ resume }) {
  if (resume.source === 'tailored' && resume.job) {
    return (
      <span className="chip chip-tailored">
        For {resume.job.company} · {resume.job.title}
      </span>
    )
  }
  if (resume.source === 'upload') {
    return <span className="chip plain">Uploaded{resume.upload?.filename ? ` · ${resume.upload.filename}` : ''}</span>
  }
  return <span className="chip plain">{resume.source === 'tailored' ? 'Tailored copy' : 'Built here'}</span>
}

function ResumeCard({ resume, renaming, onOpen, onRenameStart, onRename, onRenameCancel, onPdf, onDelete }) {
  const [draft, setDraft] = useState(resume.title)
  const isControl = (el) => el.closest('button, input, a')
  return (
    <article
      className="res-card"
      tabIndex={0}
      aria-label={`${resume.title}. Open`}
      onClick={(e) => !renaming && !isControl(e.target) && onOpen()}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="res-thumb" aria-hidden="true">
        <MiniPage company={resume.job?.company} />
      </div>
      <div className="res-body">
        <div className="res-name">
          {renaming ? (
            <input
              autoFocus
              value={draft}
              maxLength={120}
              aria-label="Resume name"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => onRename(draft)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onRename(draft)
                if (e.key === 'Escape') {
                  setDraft(resume.title)
                  onRenameCancel()
                }
              }}
            />
          ) : (
            <>
              <span>{resume.title}</span>
              <button
                className="icon-button"
                title="Rename"
                aria-label={`Rename ${resume.title}`}
                onClick={() => {
                  setDraft(resume.title)
                  onRenameStart()
                }}
              >
                ✎
              </button>
            </>
          )}
        </div>
        <div className="chips">
          {resume.isMain && <span className="chip chip-main">★ Main</span>}
          <SourceChip resume={resume} />
        </div>
        <div className="job-meta">Edited {formatDate(resume.updated_at)}</div>
        <div className="res-actions">
          <button className="btn-secondary" onClick={onOpen}>
            Open
          </button>
          <button className="btn-secondary" onClick={onPdf}>
            PDF
          </button>
          <button className="btn-remove" onClick={onDelete} aria-label={`Delete ${resume.title}`}>
            Delete
          </button>
        </div>
      </div>
    </article>
  )
}

function MiniPage({ company }) {
  return (
    <div className="mini-page">
      {company && (
        <div className="mini-logo">
          <CompanyLogo company={company} size={22} />
        </div>
      )}
      <i className="h" />
      <i style={{ width: '80%', margin: '0 auto' }} />
      {[0, 1, 2].map((k) => (
        <span key={k}>
          <i className="r" />
          <i />
          <i style={{ width: '85%' }} />
          <i style={{ width: '65%' }} />
        </span>
      ))}
    </div>
  )
}

// Opens a link from an async call without the browser blocking it as a pop-up:
// the tab opens on the click, then goes to the link once it's ready.
async function openFile(getUrl) {
  const tab = window.open('', '_blank')
  try {
    const url = await getUrl()
    if (!url) throw new Error('No link came back')
    if (tab) tab.location.href = url
    else window.location.assign(url)
    return null
  } catch (err) {
    tab?.close()
    return err.message
  }
}

// ---------- Editor ----------

const SKILLS = [
  ['languages', 'Languages'],
  ['frameworks', 'Frameworks'],
  ['tools', 'Developer Tools'],
  ['libraries', 'Libraries'],
]
const BLANK = {
  education: { school: '', location: '', degree: '', dates: '', details: '' },
  experience: { title: '', dates: '', company: '', location: '', bullets: [''] },
  projects: { name: '', tech: '', dates: '', bullets: [''] },
}

function asDraft(p) {
  const s = (v) => (v == null ? '' : String(v))
  const list = (v) => (Array.isArray(v) ? v : [])
  return {
    ...p,
    name: s(p?.name),
    email: s(p?.email),
    phone: s(p?.phone),
    location: s(p?.location),
    links: list(p?.links).map(s),
    education: list(p?.education).map((e) => ({ ...BLANK.education, ...e, dates: s(e.dates ?? e.year) })),
    experience: list(p?.experience).map((e) => ({ ...BLANK.experience, ...e, bullets: list(e.bullets).map(s) })),
    projects: list(p?.projects).map((e) => ({ ...BLANK.projects, ...e, bullets: list(e.bullets).map(s) })),
    skills: Object.fromEntries(SKILLS.map(([k]) => [k, s(p?.skills?.[k])])),
  }
}

// Drop empty bullets and entries before saving
function cleaned(d) {
  const keep = (e, keys) => keys.some((k) => String(e[k] || '').trim())
  const bullets = (e) => ({ ...e, bullets: e.bullets.map((b) => b.trim()).filter(Boolean) })
  return {
    ...d,
    links: d.links.map((l) => l.trim()).filter(Boolean),
    education: d.education.filter((e) => keep(e, ['school', 'degree'])),
    experience: d.experience.map(bullets).filter((e) => keep(e, ['title', 'company'])),
    projects: d.projects.map(bullets).filter((e) => keep(e, ['name'])),
  }
}

const lineId = (section, i, j) => `${section[0]}${i}.${j}`

function ResumeEditor({ id, suggestOnOpen, onBack, onOpen }) {
  const [resume, setResume] = useState(null)
  const [draft, setDraft] = useState(null)
  const [title, setTitle] = useState('')
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState('loading') // loading | ready | saving | error
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [suggestions, setSuggestions] = useState([])
  const [ai, setAi] = useState('idle') // idle | thinking
  const [hot, setHot] = useState(null)
  const [tailorOpen, setTailorOpen] = useState(false)
  const askedOnOpen = useRef(false)

  useEffect(() => {
    getResume(id)
      .then((r) => {
        setResume(r)
        setDraft(asDraft(r.profile))
        setTitle(r.title)
        setStatus('ready')
      })
      .catch((err) => {
        setError(err.message)
        setStatus('error')
      })
  }, [id])

  // Warn before closing the tab with unsaved edits
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const edit = (fn) => {
    setDraft((d) => fn(structuredClone(d)))
    setDirty(true)
  }

  async function save() {
    if (!dirty && title === resume.title) return resume
    setStatus('saving')
    setError(null)
    try {
      const updated = await updateResume(id, { title: title.trim() || resume.title, profile: cleaned(draft) })
      setResume(updated)
      setTitle(updated.title)
      setDraft(asDraft(updated.profile))
      setDirty(false)
      setStatus('ready')
      return updated
    } catch (err) {
      setError(`Couldn't save: ${err.message}`)
      setStatus('ready')
      return null
    }
  }

  const runAi = useCallback(
    async (ask) => {
      setError(null)
      setNotice(null)
      setAi('thinking')
      try {
        const data = await suggestEdits(id, { ask })
        setSuggestions(data.suggestions || [])
        if (!data.suggestions?.length) setNotice('No changes suggested. Your lines already read well.')
      } catch (err) {
        setError(`AI comments failed: ${err.message}`)
      } finally {
        setAi('idle')
      }
    },
    [id],
  )

  // A fresh tailored copy asks for its job-specific comments straight away
  useEffect(() => {
    if (status === 'ready' && suggestOnOpen && !askedOnOpen.current) {
      askedOnOpen.current = true
      runAi()
    }
  }, [status, suggestOnOpen, runAi])

  async function askAi(ask) {
    // The API reads the saved resume, so save edits first
    if (dirty && !(await save())) return
    runAi(ask)
  }

  function resolve(s, approve) {
    setSuggestions((list) => list.filter((x) => x.id !== s.id))
    if (!approve) return
    if (bulletAt(draft, s) !== s.from) {
      setNotice('That line changed since the comment was made, so it was skipped.')
      return
    }
    edit((d) => {
      d[s.section][s.entry].bullets[s.bullet] = s.to
      return d
    })
  }

  function resolveAll(approve) {
    const current = suggestions.filter((s) => bulletAt(draft, s) === s.from)
    setSuggestions([])
    if (!approve || !current.length) return
    edit((d) => {
      for (const s of current) d[s.section][s.entry].bullets[s.bullet] = s.to
      return d
    })
  }

  async function file(kind) {
    setError(null)
    if (kind === 'pdf' && dirty && !(await save())) return
    const err = await openFile(() =>
      kind === 'pdf' ? resumePdf(id).then((d) => d.pdfUrl) : resumeOriginal(id).then((d) => d.url),
    )
    if (err) setError(err)
  }

  async function makeMain() {
    setError(null)
    try {
      setResume(await updateResume(id, { isMain: true }))
      setNotice('This is now your Main resume. The Tailor buttons use it.')
    } catch (err) {
      setError(`Couldn't make it Main: ${err.message}`)
    }
  }

  async function tailorFor(job, newTitle) {
    if (dirty && !(await save())) return
    try {
      const copy = await createResume({ fromId: id, jobId: job.id, title: newTitle })
      setTailorOpen(false)
      onOpen(copy.id, true)
    } catch (err) {
      setError(`Couldn't make the copy: ${err.message}`)
    }
  }

  function back() {
    if ((dirty || title !== resume?.title) && !window.confirm('Leave without saving your changes?')) return
    onBack()
  }

  if (status === 'loading') return <p className="job-meta">Opening your resume…</p>
  if (status === 'error') {
    return (
      <div className="error">
        Couldn't open that resume: {error}{' '}
        <button className="link-button" onClick={onBack}>
          Back to My resumes
        </button>
      </div>
    )
  }

  const changed = dirty || title !== resume.title
  const live = suggestions.filter((s) => bulletAt(draft, s) === s.from)
  const marked = Object.fromEntries(live.map((s) => [s.id, s]))

  return (
    <section className="res-editor">
      <div className="res-tool">
        <button className="btn-secondary" onClick={back}>
          ← My resumes
        </button>
        <input
          className="res-title"
          value={title}
          maxLength={120}
          aria-label="Resume name"
          onChange={(e) => setTitle(e.target.value)}
        />
        {resume.isMain ? (
          <span className="chip chip-main">★ Main</span>
        ) : (
          <button className="link-button" onClick={makeMain}>
            Make Main
          </button>
        )}
        <span className="res-spacer" />
        {resume.source === 'upload' && resume.upload && (
          <button className="btn-secondary" onClick={() => file('original')}>
            View original
          </button>
        )}
        <button className="btn-secondary" onClick={() => file('pdf')}>
          Download PDF
        </button>
        <button className="btn-primary" onClick={save} disabled={!changed || status === 'saving'}>
          {status === 'saving' ? 'Saving…' : changed ? 'Save' : 'Saved'}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="moved" role="status">
          {notice}
        </p>
      )}
      <p className="job-meta res-tip">
        Click any line to edit it. Enter adds a bullet; Backspace on an empty bullet removes it.
        {changed && <strong className="unsaved"> Unsaved changes.</strong>}
      </p>

      <div className="res-layout">
        <Paper draft={draft} edit={edit} marked={marked} hot={hot} setHot={setHot} />
        <aside className="res-margin" aria-label="AI comments">
          {resume.job && (
            <div className="res-jobtag">
              <CompanyLogo company={resume.job.company} size={28} />
              <span>
                Tailored for <strong>{resume.job.company}</strong> · {resume.job.title}
              </span>
            </div>
          )}
          <div className="res-ai-buttons">
            <button className="btn-ai" onClick={() => askAi()} disabled={ai === 'thinking'}>
              ✦ AI fix
            </button>
            <button className="btn-primary" onClick={() => setTailorOpen(true)}>
              Tailor for a job…
            </button>
          </div>
          <div className="res-mhead">
            <h3>AI comments</h3>
            {live.length > 0 && <span className="pill pill-pending">{live.length} to review</span>}
          </div>
          {ai === 'thinking' && (
            <p className="res-thinking" role="status">
              <span className="spinner" aria-hidden="true" /> Reading your resume…
            </p>
          )}
          {ai !== 'thinking' && live.length === 0 && (
            <p className="job-meta">
              {resume.job
                ? `Press AI fix for comments aimed at ${resume.job.company}.`
                : 'Press AI fix for comments on your bullets, or Tailor for a job to make a copy aimed at one posting.'}{' '}
              Nothing changes until you approve it.
            </p>
          )}
          {live.length > 1 && (
            <div className="res-all">
              <button className="btn-offer" onClick={() => resolveAll(true)}>
                Approve all
              </button>
              <button className="btn-reject" onClick={() => resolveAll(false)}>
                Deny all
              </button>
            </div>
          )}
          {live.map((s, k) => (
            <div
              key={s.id}
              className={`res-sug ${hot === s.id ? 'hot' : ''}`}
              onMouseEnter={() => setHot(s.id)}
              onMouseLeave={() => setHot(null)}
            >
              <div className="why">
                {k + 1}. {s.why || 'Suggested rewrite'}
              </div>
              <del>{s.from}</del>
              <ins>{s.to}</ins>
              <div className="res-all">
                <button className="btn-offer" onClick={() => resolve(s, true)}>
                  ✓ Approve
                </button>
                <button className="btn-reject" onClick={() => resolve(s, false)}>
                  ✕ Deny
                </button>
              </div>
            </div>
          ))}
          {live.length > 0 && <p className="job-meta">Approved changes show on the page. Press Save to keep them.</p>}
          <AskBox disabled={ai === 'thinking'} onAsk={askAi} />
        </aside>
      </div>

      {tailorOpen && (
        <TailorDialog from={title || resume.title} onClose={() => setTailorOpen(false)} onMake={tailorFor} />
      )}
    </section>
  )
}

function AskBox({ disabled, onAsk }) {
  const [text, setText] = useState('')
  return (
    <form
      className="res-ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        onAsk(text.trim())
        setText('')
      }}
    >
      <input
        value={text}
        maxLength={300}
        onChange={(e) => setText(e.target.value)}
        placeholder="Ask AI, e.g. make my project bullets punchier"
        aria-label="Ask AI about this resume"
      />
      <button className="btn-secondary" disabled={disabled || !text.trim()}>
        Ask
      </button>
    </form>
  )
}

function TailorDialog({ from, onClose, onMake }) {
  const [jobs, setJobs] = useState(null)
  const [pick, setPick] = useState(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    getApplications()
      .then((data) => {
        const seen = new Set()
        const list = (data.applications || [])
          .map((a) => a.job)
          .filter((j) => j && !seen.has(j.id) && seen.add(j.id))
        setJobs(list)
        if (list[0]) {
          setPick(list[0].id)
          setName(`${list[0].company} resume`)
        }
      })
      .catch(() => setJobs([]))
  }, [])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const job = jobs?.find((j) => j.id === pick)
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form
        className="dialog res-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Tailor for a job"
        onClick={(e) => e.stopPropagation()}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!job) return
          setBusy(true)
          await onMake(job, name.trim() || `${job.company} resume`)
          setBusy(false)
        }}
      >
        <h3>Tailor for a job</h3>
        <p className="job-meta">
          Pick one posting. You get a <strong>new copy</strong> of "{from}" with AI comments aimed at that job; this
          one stays as it is.
        </p>
        {jobs === null && <p className="job-meta">Loading your saved jobs…</p>}
        {jobs?.length === 0 && (
          <p className="empty">
            No saved jobs yet. Click <strong>Save</strong> on a job in the Jobs tab, then come back.
          </p>
        )}
        {jobs?.length > 0 && (
          <div className="res-jobs" role="radiogroup" aria-label="Saved jobs">
            {jobs.map((j) => (
              <label key={j.id} className={pick === j.id ? 'on' : ''}>
                <input
                  type="radio"
                  name="tailor-job"
                  checked={pick === j.id}
                  onChange={() => {
                    setPick(j.id)
                    setName(`${j.company} resume`)
                  }}
                />
                <CompanyLogo company={j.company} size={30} />
                <span>
                  <strong>{j.company}</strong>
                  <br />
                  <span className="job-meta">{j.title}</span>
                </span>
              </label>
            ))}
          </div>
        )}
        {job && (
          <label className="res-field">
            Name of the new resume
            <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={!job || busy}>
            {busy ? 'Making the copy…' : 'Make the copy'}
          </button>
        </div>
      </form>
    </div>
  )
}

// ---------- The page itself, in Jake's resume layout ----------

// A borderless text box that grows with its text, so the page reads like paper
function Field({ value, onChange, placeholder, label, className = '', onKeyDown, line }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      rows={1}
      className={`pf ${className}`}
      value={value}
      placeholder={placeholder}
      aria-label={label || placeholder}
      data-line={line}
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))}
      onKeyDown={(e) => {
        if (onKeyDown) onKeyDown(e)
        if (e.key === 'Enter' && !e.defaultPrevented) e.preventDefault()
      }}
    />
  )
}

// A short inline box sized to its text (contact line)
function Inline({ value, onChange, placeholder, label }) {
  return (
    <input
      className="pf-inline"
      value={value}
      placeholder={placeholder}
      aria-label={label || placeholder}
      size={Math.max(4, (value || placeholder).length)}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}

function focusLine(id) {
  requestAnimationFrame(() => document.querySelector(`[data-line="${id}"]`)?.focus())
}

function Paper({ draft, edit, marked, hot, setHot }) {
  const set = (key) => (v) =>
    edit((d) => {
      d[key] = v
      return d
    })
  const setIn = (section, i, key) => (v) =>
    edit((d) => {
      d[section][i][key] = v
      return d
    })
  const addEntry = (section) =>
    edit((d) => {
      d[section].push(structuredClone(BLANK[section]))
      return d
    })
  const removeEntry = (section, i) =>
    edit((d) => {
      d[section].splice(i, 1)
      return d
    })

  function bullets(section, i) {
    const list = draft[section][i].bullets
    return (
      <ul className="pf-bullets">
        {list.map((b, j) => {
          const id = lineId(section, i, j)
          const s = marked[id]
          return (
            <li
              key={j}
              className={`${s ? 'has' : ''} ${s && hot === s.id ? 'hot' : ''}`}
              onMouseEnter={() => s && setHot(s.id)}
              onMouseLeave={() => s && setHot(null)}
            >
              <Field
                value={b}
                line={id}
                placeholder="What you did, and what came of it"
                label={`Bullet ${j + 1}`}
                onChange={(v) =>
                  edit((d) => {
                    d[section][i].bullets[j] = v
                    return d
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    edit((d) => {
                      d[section][i].bullets.splice(j + 1, 0, '')
                      return d
                    })
                    focusLine(lineId(section, i, j + 1))
                  } else if (e.key === 'Backspace' && !b && list.length > 1) {
                    e.preventDefault()
                    edit((d) => {
                      d[section][i].bullets.splice(j, 1)
                      return d
                    })
                    focusLine(lineId(section, i, Math.max(0, j - 1)))
                  }
                }}
              />
              {s && (
                <span className="pf-mark" aria-label="Has an AI comment">
                  ✦
                </span>
              )}
            </li>
          )
        })}
        <li className="pf-add-bullet">
          <button
            className="pf-add"
            onClick={() => {
              edit((d) => {
                d[section][i].bullets.push('')
                return d
              })
              focusLine(lineId(section, i, list.length))
            }}
          >
            + bullet
          </button>
        </li>
      </ul>
    )
  }

  const remove = (section, i, what) => (
    <button className="pf-x" title={`Remove this ${what}`} aria-label={`Remove this ${what}`} onClick={() => removeEntry(section, i)}>
      ×
    </button>
  )

  return (
    <div className="paper">
      <Field className="pf-name" value={draft.name} onChange={set('name')} placeholder="Your name" label="Name" />
      <div className="pf-contact">
        <Inline value={draft.phone} onChange={set('phone')} placeholder="phone" />
        <span>|</span>
        <Inline value={draft.email} onChange={set('email')} placeholder="email" />
        <span>|</span>
        <Inline value={draft.location} onChange={set('location')} placeholder="City, ST" label="Location" />
        {draft.links.map((l, k) => (
          <span key={k} className="pf-link">
            <span>|</span>
            <Inline
              value={l}
              placeholder="link"
              label={`Link ${k + 1}`}
              onChange={(v) =>
                edit((d) => {
                  d.links[k] = v
                  return d
                })
              }
            />
          </span>
        ))}
        <button
          className="pf-add"
          onClick={() =>
            edit((d) => {
              d.links.push('')
              return d
            })
          }
        >
          + link
        </button>
      </div>

      <h4>Education</h4>
      {draft.education.map((e, i) => (
        <div key={i} className="pf-entry">
          {remove('education', i, 'school')}
          <div className="pf-row">
            <Field className="b" value={e.school} onChange={setIn('education', i, 'school')} placeholder="School" />
            <Field className="r" value={e.location} onChange={setIn('education', i, 'location')} placeholder="City, ST" label="School location" />
          </div>
          <div className="pf-row i">
            <Field value={e.degree} onChange={setIn('education', i, 'degree')} placeholder="Degree" />
            <Field className="r" value={e.dates} onChange={setIn('education', i, 'dates')} placeholder="Aug 2022 – May 2026" label="School dates" />
          </div>
          <Field className="pf-small" value={e.details} onChange={setIn('education', i, 'details')} placeholder="GPA, honors, coursework (optional)" label="Education details" />
        </div>
      ))}
      <button className={`pf-add ${draft.education.length ? '' : 'show'}`} onClick={() => addEntry('education')}>
        + school
      </button>

      <h4>Experience</h4>
      {draft.experience.map((e, i) => (
        <div key={i} className="pf-entry">
          {remove('experience', i, 'job')}
          <div className="pf-row">
            <Field className="b" value={e.title} onChange={setIn('experience', i, 'title')} placeholder="Job title" />
            <Field className="r" value={e.dates} onChange={setIn('experience', i, 'dates')} placeholder="Jun 2024 – Aug 2024" label="Job dates" />
          </div>
          <div className="pf-row i">
            <Field value={e.company} onChange={setIn('experience', i, 'company')} placeholder="Company" />
            <Field className="r" value={e.location} onChange={setIn('experience', i, 'location')} placeholder="City, ST" label="Job location" />
          </div>
          {bullets('experience', i)}
        </div>
      ))}
      <button className={`pf-add ${draft.experience.length ? '' : 'show'}`} onClick={() => addEntry('experience')}>
        + job
      </button>

      <h4>Projects</h4>
      {draft.projects.map((e, i) => (
        <div key={i} className="pf-entry">
          {remove('projects', i, 'project')}
          <div className="pf-row">
            <span className="pf-proj">
              <Field className="b" value={e.name} onChange={setIn('projects', i, 'name')} placeholder="Project name" />
              <span>|</span>
              <Field className="i" value={e.tech} onChange={setIn('projects', i, 'tech')} placeholder="Python, React, Azure" label="Technologies" />
            </span>
            <Field className="r" value={e.dates} onChange={setIn('projects', i, 'dates')} placeholder="Fall 2026" label="Project dates" />
          </div>
          {bullets('projects', i)}
        </div>
      ))}
      <button className={`pf-add ${draft.projects.length ? '' : 'show'}`} onClick={() => addEntry('projects')}>
        + project
      </button>

      <h4>Technical skills</h4>
      {SKILLS.map(([key, label]) => (
        <div key={key} className="pf-skill">
          <strong>{label}:</strong>
          <Field
            value={draft.skills[key]}
            placeholder="comma-separated"
            label={label}
            onChange={(v) =>
              edit((d) => {
                d.skills[key] = v
                return d
              })
            }
          />
        </div>
      ))}
    </div>
  )
}

export default ResumesPage

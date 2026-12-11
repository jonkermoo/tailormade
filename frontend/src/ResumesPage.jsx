import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  bulletAt,
  createResume,
  deleteResume,
  deleteSuggestionList,
  getResume,
  listResumes,
  markSuggestion,
  resumeOriginal,
  resumePdf,
  suggestEdits,
  updateResume,
} from './resumesApi.js'
import { MAX_UPLOAD_BYTES, uploadResume } from './profileApi.js'
import { getApplications } from './trackerApi.js'
import { CompanyLogo } from './jobBits.jsx'
import { TailorChoice } from './Tailor.jsx'
import { formatDate } from './jobUtils.js'
import './resumes.css'

// My resumes: a dashboard of named resumes ("Main resume", "Design resume"…).
// An uploaded resume is shown exactly as the file is and never rewritten: AI
// fix and "Tailor for a job" save lists of suggested rewrites next to it, for
// the user to copy into their own file. A resume started from a blank page is
// edited right here in Jake's layout, and its suggestions can be applied.
function ResumesPage() {
  // #resume/12 (from the Tailor panel on a job) opens resume 12 straight away
  const [openId, setOpenId] = useState(() => Number(window.location.hash.split('/')[1]) || null)

  function show(id) {
    setOpenId(id)
    window.history.replaceState(null, '', id ? `#resume/${id}` : '#resume')
  }

  if (openId) return <ResumeEditor key={openId} id={openId} onBack={() => show(null)} onOpen={show} />
  return <Dashboard onOpen={show} />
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

  async function download(resume) {
    setError(null)
    const isFile = resume.source === 'upload' && resume.upload
    const err = await openFile(() =>
      isFile ? resumeOriginal(resume.id).then((d) => d.url) : resumePdf(resume.id).then((d) => d.pdfUrl),
    )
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
        Upload your resume and it stays exactly as you made it. AI fix and Tailor give you suggestions to copy into
        your own file. <strong>Main</strong> is the one Tailor on the Jobs and Tracker tabs reads.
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
            onDownload={() => download(r)}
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
  if (resume.job) {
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

function ResumeCard({ resume, renaming, onOpen, onRenameStart, onRename, onRenameCancel, onDownload, onDelete }) {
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
          {(resume.suggestionLists || [])
            .filter((l) => l.job)
            .slice(0, 3)
            .map((l) => (
              <span key={l.id} className="chip plain" title={l.job.title}>
                {l.job.company} · {l.count} suggestion{l.count === 1 ? '' : 's'}
              </span>
            ))}
        </div>
        <div className="job-meta">Edited {formatDate(resume.updated_at)}</div>
        <div className="res-actions">
          <button className="btn-secondary" onClick={onOpen}>
            Open
          </button>
          <button className="btn-secondary" onClick={onDownload}>
            {resume.source === 'upload' && resume.upload ? 'File' : 'PDF'}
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

function ResumeEditor({ id, onBack, onOpen }) {
  const [resume, setResume] = useState(null)
  const [draft, setDraft] = useState(null)
  const [title, setTitle] = useState('')
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState('loading') // loading | ready | saving | error
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [lists, setLists] = useState([])
  const [ai, setAi] = useState('idle') // idle | thinking
  const [hot, setHot] = useState(null)
  const [tailorOpen, setTailorOpen] = useState(false)

  useEffect(() => {
    getResume(id)
      .then((r) => {
        setResume(r)
        setDraft(asDraft(r.profile))
        setTitle(r.title)
        setLists(r.suggestionLists || [])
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

  // An uploaded resume is the user's own file: shown as it is, never rewritten here
  const isFile = resume?.source === 'upload' && Boolean(resume?.upload)

  const edit = (fn) => {
    setDraft((d) => fn(structuredClone(d)))
    setDirty(true)
  }

  async function save() {
    if (!dirty && title === resume.title) return resume
    setStatus('saving')
    setError(null)
    try {
      const changes = { title: title.trim() || resume.title }
      if (!isFile) changes.profile = cleaned(draft)
      const updated = await updateResume(id, changes)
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

  // "Tailor for a job" can put the suggestions on a new copy instead of this resume
  async function tailorAsCopy(job, copyTitle) {
    if (dirty && !(await save())) return
    setError(null)
    setAi('thinking')
    try {
      const copy = await createResume({ fromId: id, jobId: job.id, title: copyTitle })
      await suggestEdits(copy.id, { jobId: job.id })
      onOpen(copy.id)
    } catch (err) {
      setError(`Couldn't make the copy: ${err.message}`)
      setAi('idle')
    }
  }

  async function runAi({ ask, job } = {}) {
    // The API reads the saved resume, so save edits first
    if (dirty && !(await save())) return
    setError(null)
    setNotice(null)
    setAi('thinking')
    try {
      const data = await suggestEdits(id, { ask, jobId: job?.id })
      if (data.list) setLists((all) => [data.list, ...all])
      else setNotice('No changes suggested. Your lines already read well.')
    } catch (err) {
      setError(`AI suggestions failed: ${err.message}`)
    } finally {
      setAi('idle')
    }
  }

  async function mark(list, item, next) {
    const before = lists
    setLists((all) =>
      all.map((l) =>
        l.id === list.id ? { ...l, items: l.items.map((i) => (i.id === item.id ? { ...i, status: next } : i)) } : l,
      ),
    )
    try {
      await markSuggestion(id, list.id, item.id, next)
    } catch (err) {
      setLists(before)
      setError(`Couldn't update that suggestion: ${err.message}`)
    }
  }

  // Built-here resumes can take a rewrite straight onto the page
  function apply(list, item) {
    if (bulletAt(draft, item) !== item.from) {
      setNotice('That line changed since the suggestion was made, so it was skipped.')
      return
    }
    edit((d) => {
      d[item.section][item.entry].bullets[item.bullet] = item.to
      return d
    })
    mark(list, item, 'kept')
  }

  // Undo on a built-here page also puts the old line back, if it's still the rewrite
  function reopen(list, item) {
    if (!isFile && item.status === 'kept' && bulletAt(draft, item) === item.to) {
      edit((d) => {
        d[item.section][item.entry].bullets[item.bullet] = item.from
        return d
      })
    }
    mark(list, item, 'open')
  }

  async function dropList(list) {
    if (!window.confirm('Delete this list of suggestions?')) return
    const before = lists
    setLists((all) => all.filter((l) => l.id !== list.id))
    try {
      await deleteSuggestionList(id, list.id)
    } catch (err) {
      setLists(before)
      setError(`Couldn't delete the list: ${err.message}`)
    }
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
      setNotice('This is now your Main resume. Tailor on the Jobs and Tracker tabs uses it.')
    } catch (err) {
      setError(`Couldn't make it Main: ${err.message}`)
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
  // On a built-here page, open suggestions in the newest list highlight their line
  const marked = isFile
    ? {}
    : Object.fromEntries(
        (lists[0]?.items || [])
          .filter((s) => s.status === 'open' && bulletAt(draft, s) === s.from)
          .map((s) => [s.id, s]),
      )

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
        {isFile ? (
          <button className="btn-secondary" onClick={() => file('original')}>
            Download file
          </button>
        ) : (
          <button className="btn-secondary" onClick={() => file('pdf')}>
            Download PDF
          </button>
        )}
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
        {isFile
          ? 'This is your file exactly as you uploaded it. Suggestions point at its lines: copy the ones you like into your own copy, then upload the new version when you are done.'
          : 'Click any line to edit it. Enter adds a bullet; Backspace on an empty bullet removes it.'}
        {changed && <strong className="unsaved"> Unsaved changes.</strong>}
      </p>

      <div className="res-layout">
        {isFile ? (
          <OriginalFile id={id} upload={resume.upload} profile={resume.profile} />
        ) : (
          <Paper draft={draft} edit={edit} marked={marked} hot={hot} setHot={setHot} />
        )}
        <SuggestionsPanel
          lists={lists}
          thinking={ai === 'thinking'}
          canApply={!isFile}
          draft={draft}
          hot={hot}
          setHot={setHot}
          onFix={() => runAi()}
          onAsk={(ask) => runAi({ ask })}
          onTailor={() => setTailorOpen(true)}
          onMark={(list, item, next) => (next === 'open' ? reopen(list, item) : mark(list, item, next))}
          onApply={apply}
          onDropList={dropList}
        />
      </div>

      {tailorOpen && (
        <TailorDialog
          resume={{ ...resume, title: title || resume.title }}
          onClose={() => setTailorOpen(false)}
          onPick={(job, choice) => {
            setTailorOpen(false)
            if (choice.copy) tailorAsCopy(job, choice.title)
            else runAi({ job })
          }}
        />
      )}
    </section>
  )
}

// The uploaded file itself. PDFs show in the browser's own viewer; Word files
// can't be shown in a browser, so they get the text we read and a download.
function OriginalFile({ id, upload, profile }) {
  const [url, setUrl] = useState(null)
  const [error, setError] = useState(null)
  const isPdf = /\.pdf$/i.test(upload?.filename || '') || !/\.docx$/i.test(upload?.filename || '')

  useEffect(() => {
    if (!isPdf) return
    let live = true
    resumeOriginal(id)
      .then((d) => live && setUrl(d.url))
      .catch((err) => live && setError(err.message))
    return () => {
      live = false
    }
  }, [id, isPdf])

  if (!isPdf) {
    const lines = [...(profile?.experience || []), ...(profile?.projects || [])]
    return (
      <div className="res-original res-original-text">
        <p className="job-meta">
          <strong>{upload.filename}</strong> is a Word file, which browsers can't show. Use Download file to open it.
          Here is the text we read from it:
        </p>
        {lines.map((e, i) => (
          <div key={i} className="res-orig-entry">
            <strong>{e.name || [e.title, e.company].filter(Boolean).join(', ')}</strong>
            <ul>
              {(e.bullets || []).map((b, j) => (
                <li key={j}>{b}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    )
  }
  if (error) return <p className="error res-original">Couldn't show your file: {error}</p>
  if (!url) return <p className="job-meta res-original">Loading your file…</p>
  // Open the browser's PDF viewer at page width, without its thumbnail sidebar
  const src = url.includes('#') ? url : `${url}#navpanes=0&view=FitH`
  return <iframe className="res-original res-original-pdf" src={src} title={`Your resume: ${upload.filename}`} />
}

const STATUS_LABEL = { kept: 'Kept', dismissed: 'Dismissed' }

function SuggestionsPanel({ lists, thinking, canApply, draft, hot, setHot, onFix, onAsk, onTailor, onMark, onApply, onDropList }) {
  const [openId, setOpenId] = useState(null)
  const [copied, setCopied] = useState(null)
  const shownId = openId ?? lists[0]?.id

  async function copy(item) {
    try {
      await navigator.clipboard.writeText(item.to)
      setCopied(item.id)
      setTimeout(() => setCopied((c) => (c === item.id ? null : c)), 1500)
    } catch {
      window.prompt('Copy this line:', item.to)
    }
  }

  return (
    <aside className="res-margin" aria-label="AI suggestions">
      <div className="res-ai-buttons">
        <button className="btn-ai" onClick={onFix} disabled={thinking}>
          ✦ AI fix
        </button>
        <button className="btn-primary" onClick={onTailor} disabled={thinking}>
          Tailor for a job…
        </button>
      </div>
      {thinking && (
        <p className="res-thinking" role="status">
          <span className="spinner" aria-hidden="true" /> Reading your resume…
        </p>
      )}
      {!thinking && lists.length === 0 && (
        <p className="job-meta">
          Press AI fix for suggestions on your bullets, or Tailor for a job for ones aimed at a posting you saved.
          {canApply ? ' Nothing changes until you apply it.' : ' Your file is never changed.'}
        </p>
      )}

      {lists.map((list) => {
        const open = list.items.filter((i) => i.status === 'open').length
        const shown = list.id === shownId
        return (
          <div key={list.id} className={`res-list ${shown ? 'shown' : ''}`}>
            <button
              className="res-list-head"
              aria-expanded={shown}
              onClick={() => setOpenId(shown ? '' : list.id)}
            >
              {list.job ? <CompanyLogo company={list.job.company} size={24} /> : <span className="res-list-icon">✦</span>}
              <span className="res-list-name">
                <strong>{list.job ? `${list.job.company} · ${list.job.title}` : list.ask ? `“${list.ask}”` : 'AI fix'}</strong>
                <span className="job-meta">
                  {formatDate(list.createdAt)} · {list.items.length} suggestion{list.items.length === 1 ? '' : 's'}
                  {open > 0 && open < list.items.length && `, ${open} to review`}
                </span>
              </span>
              {open > 0 && <span className="pill pill-pending">{open}</span>}
            </button>
            {shown && (
              <div className="res-list-body">
                {list.items.map((s) => {
                  const stale = canApply && s.status === 'open' && bulletAt(draft, s) !== s.from
                  return (
                    <div
                      key={s.id}
                      className={`res-sug ${s.status} ${hot === s.id ? 'hot' : ''}`}
                      onMouseEnter={() => setHot(s.id)}
                      onMouseLeave={() => setHot(null)}
                    >
                      <div className="why">
                        {s.why || 'Suggested rewrite'}
                        {STATUS_LABEL[s.status] && <span className="res-sug-status">{STATUS_LABEL[s.status]}</span>}
                      </div>
                      {s.status !== 'dismissed' && <del>{s.from}</del>}
                      <ins>{s.to}</ins>
                      <div className="res-all">
                        {s.status === 'open' && canApply && !stale && (
                          <button className="btn-offer" onClick={() => onApply(list, s)}>
                            ✓ Apply
                          </button>
                        )}
                        {s.status !== 'dismissed' && (
                          <button className="btn-secondary" onClick={() => copy(s)}>
                            {copied === s.id ? 'Copied' : 'Copy'}
                          </button>
                        )}
                        {s.status === 'open' && !canApply && (
                          <button className="btn-offer" onClick={() => onMark(list, s, 'kept')}>
                            ✓ Keep
                          </button>
                        )}
                        {s.status === 'open' && (
                          <button className="btn-reject" onClick={() => onMark(list, s, 'dismissed')}>
                            ✕ Dismiss
                          </button>
                        )}
                        {s.status !== 'open' && (
                          <button className="link-button" onClick={() => onMark(list, s, 'open')}>
                            Undo
                          </button>
                        )}
                      </div>
                      {stale && <p className="job-meta">This line has changed since, so it can't be applied.</p>}
                    </div>
                  )
                })}
                <button className="link-button res-list-drop" onClick={() => onDropList(list)}>
                  Delete this list
                </button>
              </div>
            )}
          </div>
        )
      })}
      <AskBox disabled={thinking} onAsk={onAsk} />
    </aside>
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

function TailorDialog({ resume, onClose, onPick }) {
  const [jobs, setJobs] = useState(null)
  const [pick, setPick] = useState(null)

  useEffect(() => {
    getApplications()
      .then((data) => {
        const seen = new Set()
        const list = (data.applications || [])
          .map((a) => a.job)
          .filter((j) => j && !seen.has(j.id) && seen.add(j.id))
        setJobs(list)
        if (list[0]) setPick(list[0].id)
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
      <div
        className="dialog res-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Tailor for a job"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>Tailor for a job</h3>
        <p className="job-meta">Pick one posting to get suggestions for "{resume.title}" aimed at that job.</p>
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
                <input type="radio" name="tailor-job" checked={pick === j.id} onChange={() => setPick(j.id)} />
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
        {job ? (
          <TailorChoice
            key={job.id}
            resumes={[resume]}
            fixedId={resume.id}
            job={job}
            onCancel={onClose}
            onGo={(choice) => onPick(job, choice)}
          />
        ) : (
          <div className="dialog-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
          </div>
        )}
      </div>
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

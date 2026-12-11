import { useCallback, useEffect, useRef, useState } from 'react'
import { getApplications, removeApplication, updateApplication } from './trackerApi.js'
import { getJob } from './filtersApi.js'
import { TailorButton, TailorPanel } from './Tailor.jsx'
import { useTailor } from './useTailor.js'
import { CompanyLogo, TitleTags } from './jobBits.jsx'
import { formatDate } from './jobUtils.js'
import './board.css'

// The side menu shows four stages; the last one holds both offers and rejections
const STAGES = [
  { key: 'saved', label: 'Saved' },
  { key: 'applied', label: 'Applied' },
  { key: 'interview', label: 'Interview' },
  { key: 'done', label: 'Offer / Rejected' },
]
const STATUS_LABELS = {
  saved: 'Saved',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
}
// Dragging only moves a card one stage forward; the drawer can set any stage
const NEXT = { saved: 'applied', applied: 'interview', interview: 'done' }

const stageOf = (status) => (status === 'offer' || status === 'rejected' ? 'done' : status)
const stageLabel = (key) => STAGES.find((s) => s.key === key)?.label ?? key

function Tracker() {
  const [applications, setApplications] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [error, setError] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [savingIds, setSavingIds] = useState(new Set())
  const [stage, setStage] = useState('saved')
  const [openId, setOpenId] = useState(null)
  const [dragId, setDragId] = useState(null)
  const [hot, setHot] = useState(null) // the drop target under the pointer
  const [outcomeFor, setOutcomeFor] = useState(null) // card waiting for "offer or rejected?"
  const [celebrate, setCelebrate] = useState(null) // { result, company }
  const [moved, setMoved] = useState(null) // { company, to } for the "moved" notice

  const load = useCallback(() => {
    setStatus('loading')
    getApplications()
      .then((data) => {
        setApplications(data.applications || [])
        setStatus('ready')
      })
      .catch((err) => {
        setLoadError(err.message)
        setStatus('error')
      })
  }, [])

  useEffect(load, [load])

  async function save(id, changes) {
    setError(null)
    const before = applications.find((app) => app.id === id)
    // Update right away; put it back if the API says no
    setApplications((apps) => apps.map((app) => (app.id === id ? { ...app, ...changes } : app)))
    setSavingIds((ids) => new Set(ids).add(id))
    try {
      const updated = await updateApplication(id, changes)
      setApplications((apps) =>
        apps.map((app) => (app.id === id ? { ...app, ...updated, job: updated.job || app.job } : app)),
      )
    } catch (err) {
      if (before) setApplications((apps) => apps.map((app) => (app.id === id ? before : app)))
      setError(`Couldn't save "${before?.job.title ?? 'card'}": ${err.message}`)
    } finally {
      setSavingIds((ids) => {
        const next = new Set(ids)
        next.delete(id)
        return next
      })
    }
  }

  async function remove(app) {
    const extra = app.notes ? ' Its note will be deleted too.' : ''
    if (!window.confirm(`Remove ${app.job.title} at ${app.job.company} from your tracker?${extra}`)) return
    setError(null)
    setOpenId(null)
    setApplications((apps) => apps.filter((a) => a.id !== app.id))
    try {
      await removeApplication(app.id)
    } catch (err) {
      setApplications((apps) => [...apps, app])
      setError(`Couldn't remove "${app.job.title}": ${err.message}`)
    }
  }

  // Any status change goes through here, so offers and rejections always get the dialog
  function setCardStatus(app, newStatus) {
    if (!app || app.status === newStatus) return
    save(app.id, { status: newStatus })
    if (newStatus === 'offer' || newStatus === 'rejected') {
      setCelebrate({ result: newStatus, company: app.job.company })
    } else if (stageOf(newStatus) !== stage) {
      setMoved({ company: app.job.company, to: stageOf(newStatus) })
    }
  }

  function dropOn(targetStage) {
    const app = applications.find((a) => a.id === dragId)
    setDragId(null)
    setHot(null)
    if (!app || NEXT[stageOf(app.status)] !== targetStage) return
    if (targetStage === 'done') setOutcomeFor(app)
    else setCardStatus(app, targetStage)
  }

  // Close the drawer and dialogs with Escape
  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Escape') return
      if (celebrate) setCelebrate(null)
      else if (outcomeFor) setOutcomeFor(null)
      else setOpenId(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [celebrate, outcomeFor])

  useEffect(() => {
    if (!moved) return undefined
    const timer = setTimeout(() => setMoved(null), 4000)
    return () => clearTimeout(timer)
  }, [moved])

  if (status === 'loading') return <p className="job-meta">Loading your board…</p>
  if (status === 'error') {
    return (
      <div className="error">
        Couldn't load your applications: {loadError}{' '}
        <button className="link-button" onClick={load}>
          Try again
        </button>
      </div>
    )
  }

  const dragged = applications.find((a) => a.id === dragId)
  const nextStage = dragged ? NEXT[stageOf(dragged.status)] : null
  const cards = applications.filter((app) => stageOf(app.status) === stage)
  const openApp = applications.find((a) => a.id === openId)

  // Props that make an element a drop target for nextStage
  const dropProps = (key) => ({
    onDragOver: (e) => {
      if (key !== nextStage) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (hot !== key) setHot(key)
    },
    onDragLeave: () => setHot((h) => (h === key ? null : h)),
    onDrop: (e) => {
      e.preventDefault()
      dropOn(key)
    },
  })

  return (
    <div className="tracker">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {moved && (
        <p className="moved" role="status">
          Moved {moved.company} to {stageLabel(moved.to)}.{' '}
          <button className="link-button" onClick={() => { setStage(moved.to); setMoved(null) }}>
            Go there
          </button>
        </p>
      )}

      <div className="tracker-layout">
        <nav className="stage-menu" aria-label="Application stages">
          {STAGES.map((s) => {
            const count = applications.filter((a) => stageOf(a.status) === s.key).length
            const cls = [
              'stage-item',
              stage === s.key && 'active',
              nextStage === s.key && 'drop-ok',
              hot === s.key && 'drop-hot',
              dragged && nextStage !== s.key && stage !== s.key && 'drop-no',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <button
                key={s.key}
                className={cls}
                aria-current={stage === s.key ? 'true' : undefined}
                onClick={() => { setStage(s.key); setOpenId(null) }}
                {...dropProps(s.key)}
              >
                {s.label}
                <span className="count">{count}</span>
              </button>
            )
          })}
        </nav>

        <section className="stage-list" aria-label={stageLabel(stage)}>
          {applications.length === 0 ? (
            <p className="empty">
              Your board is empty. Click <strong>Save</strong> on a job in the Jobs tab to start tracking it.
            </p>
          ) : (
            <>
              <p className="job-meta stage-hint">
                {NEXT[stage]
                  ? `Drag a card to the right to move it to ${stageLabel(NEXT[stage])}. Click a card for details.`
                  : 'Click a card for details.'}
              </p>
              {cards.length === 0 && <p className="empty">Nothing in {stageLabel(stage)} yet.</p>}
              <div className="card-list">
                {cards.map((app) => (
                  <TrackerCard
                    key={app.id}
                    app={app}
                    saving={savingIds.has(app.id)}
                    dragging={dragId === app.id}
                    onOpen={() => setOpenId(app.id)}
                    onDragStart={() => setDragId(app.id)}
                    onDragEnd={() => { setDragId(null); setHot(null) }}
                  />
                ))}
              </div>
            </>
          )}
        </section>
      </div>

      {/* Slides in from the right while a card is being dragged */}
      <div
        className={`drop-zone ${nextStage ? 'show' : ''} ${hot === nextStage && nextStage ? 'hot' : ''}`}
        aria-hidden="true"
        {...(nextStage ? dropProps(nextStage) : {})}
      >
        <div className="drop-arrow">→</div>
        <div className="drop-label">
          {nextStage === 'done' ? 'Drop here: offer or rejected?' : `Drop to move to ${stageLabel(nextStage)}`}
        </div>
      </div>

      {openApp && (
        <CardDrawer
          key={openApp.id}
          app={openApp}
          saving={savingIds.has(openApp.id)}
          onClose={() => setOpenId(null)}
          onStatus={(newStatus) => setCardStatus(openApp, newStatus)}
          onNotes={(notes) => save(openApp.id, { notes })}
          onRemove={() => remove(openApp)}
          onTailored={(result) =>
            setApplications((apps) =>
              apps.map((a) =>
                a.id === openApp.id
                  ? {
                      ...a,
                      resume_version_id: result.versionId ?? a.resume_version_id,
                      resume_version: result.version ?? a.resume_version,
                    }
                  : a,
              ),
            )
          }
        />
      )}

      {outcomeFor && (
        <Dialog label="How did it go?" onClose={() => setOutcomeFor(null)}>
          <h3>How did {outcomeFor.job.company} go?</h3>
          <p className="job-meta">{outcomeFor.job.title}</p>
          <div className="dialog-actions">
            <button className="btn-offer" onClick={() => { setCardStatus(outcomeFor, 'offer'); setOutcomeFor(null) }}>
              I got an offer
            </button>
            <button className="btn-reject" onClick={() => { setCardStatus(outcomeFor, 'rejected'); setOutcomeFor(null) }}>
              Rejected
            </button>
          </div>
          <button className="link-button" onClick={() => setOutcomeFor(null)}>
            Cancel
          </button>
        </Dialog>
      )}

      {celebrate && (
        <Dialog label={celebrate.result === 'offer' ? 'Congratulations' : 'On to the next one'} onClose={() => setCelebrate(null)}>
          {celebrate.result === 'offer' ? (
            <>
              <div className="dialog-emoji" aria-hidden="true">🎉</div>
              <h3>Congratulations!</h3>
              <p>An offer from {celebrate.company}. All that work paid off.</p>
              <button className="btn-offer" onClick={() => { setCelebrate(null); setStage('done') }}>
                Thanks!
              </button>
            </>
          ) : (
            <>
              <div className="dialog-emoji" aria-hidden="true">💪</div>
              <h3>On to the next one</h3>
              <p>Rejections are part of it. Every interview is practice for the one that lands.</p>
              <button className="btn-primary" onClick={() => setCelebrate(null)}>
                Keep going
              </button>
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}

function TrackerCard({ app, saving, dragging, onOpen, onDragStart, onDragEnd }) {
  const badge =
    app.status === 'offer' ? (
      <span className="pill pill-offer">Offer</span>
    ) : app.status === 'rejected' ? (
      <span className="pill pill-reject">Rejected</span>
    ) : null
  return (
    <article
      className={`track-card ${dragging ? 'dragging' : ''} ${saving ? 'saving' : ''}`}
      draggable
      tabIndex={0}
      role="button"
      aria-label={`${app.job.title} at ${app.job.company}. Open details`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', String(app.id)) // Firefox needs data to start a drag
        onDragStart()
      }}
      onDragEnd={onDragEnd}
    >
      <div className="co-row">
        <CompanyLogo company={app.job.company} />
        <div className="co-text">
          <div className="co-name">{app.job.company}</div>
          {app.applied_at && <div className="job-meta">Applied {formatDate(app.applied_at)}</div>}
        </div>
        {badge}
      </div>
      <h3 className="track-title">{app.job.title}</h3>
      <TitleTags title={app.job.title} />
      {app.notes && <p className="card-note">{app.notes}</p>}
      {saving && <p className="job-meta">Saving…</p>}
    </article>
  )
}

function CardDrawer({ app, saving, onClose, onStatus, onNotes, onRemove, onTailored }) {
  const tailor = useTailor({ jobId: app.job.id, applicationId: app.id, onTailored })
  const [job, setJob] = useState(null) // full job: location, link, description
  const closeRef = useRef(null)

  useEffect(() => {
    closeRef.current?.focus()
    let cancelled = false
    getJob(app.job.id)
      .then((data) => !cancelled && setJob(data))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [app.job.id])

  const url = job?.url || job?.sources?.[0]?.url
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`${app.job.title} at ${app.job.company}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-top">
          <div className="co-row">
            <CompanyLogo company={app.job.company} size={48} />
            <div className="co-text">
              <div className="co-name">{app.job.company}</div>
              <div className="job-meta">
                {job?.location || ' '}
                {job?.posted_at && ` · Posted ${formatDate(job.posted_at)}`}
              </div>
            </div>
          </div>
          <button ref={closeRef} className="btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>

        <h2 className="drawer-title">{app.job.title}</h2>
        <TitleTags title={app.job.title} remote={job?.is_remote} source={job?.source} />

        <div className="drawer-row">
          <label htmlFor={`stage-${app.id}`}>Stage</label>
          <select id={`stage-${app.id}`} value={app.status} onChange={(e) => onStatus(e.target.value)}>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {app.applied_at && <span className="job-meta">Applied {formatDate(app.applied_at)}</span>}
          {saving && <span className="job-meta">Saving…</span>}
        </div>

        <NotesField notes={app.notes} onSave={onNotes} />

        <div className="drawer-row job-actions">
          {url && (
            <a className="btn-link" href={url} target="_blank" rel="noreferrer">
              View job posting ↗
            </a>
          )}
          <TailorButton tailor={tailor} />
        </div>
        <ResumeVersion app={app} />
        <TailorPanel tailor={tailor} />
        <div className="drawer-footer">
          <button className="btn-remove" onClick={onRemove}>
            Remove from tracker
          </button>
        </div>
      </aside>
    </div>
  )
}

// A button until you click it; Cancel throws away what you typed
function NotesField({ notes, onSave }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(notes || '')

  if (!editing) {
    return (
      <button
        className={`notes-button ${notes ? 'has-notes' : ''}`}
        onClick={() => {
          setDraft(notes || '')
          setEditing(true)
        }}
      >
        {notes || '+ Add a note'}
      </button>
    )
  }
  return (
    <div className="notes-edit">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={2000}
        rows={4}
        autoFocus
        aria-label="Notes"
      />
      <div className="notes-actions">
        <button
          onClick={() => {
            onSave(draft.trim() || null)
            setEditing(false)
          }}
        >
          Save note
        </button>
        <button
          className="secondary"
          onClick={() => {
            setDraft(notes || '')
            setEditing(false)
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

function Dialog({ label, onClose, children }) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

// The API may send resume_version_id, a version number, or a nested object
function ResumeVersion({ app }) {
  const nested = typeof app.resume_version === 'object' ? app.resume_version : null
  const number = nested?.version ?? (typeof app.resume_version === 'number' ? app.resume_version : null)
  const id = nested?.id ?? app.resume_version_id
  const pdfUrl = nested?.pdf_url ?? app.pdf_url
  if (number == null && id == null) return <p className="job-meta">Resume: base</p>
  const label = number != null ? `v${number}` : `#${id}`
  return (
    <p className="job-meta resume-version">
      Resume {label}
      {pdfUrl && (
        <>
          {' · '}
          <a href={pdfUrl} target="_blank" rel="noreferrer">
            PDF
          </a>
        </>
      )}
    </p>
  )
}

export default Tracker

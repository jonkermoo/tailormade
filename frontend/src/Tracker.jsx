import { useCallback, useEffect, useState } from 'react'
import { STATUSES, getApplications, updateApplication } from './trackerApi.js'
import { TailorButton, TailorPanel } from './Tailor.jsx'
import { useTailor } from './useTailor.js'

const COLUMN_LABELS = {
  saved: 'Saved',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
}

function formatDate(isoString) {
  return new Date(isoString).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

function Tracker() {
  const [applications, setApplications] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [error, setError] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [savingIds, setSavingIds] = useState(new Set())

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
    // Move the card right away; put it back if the API says no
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

  function moveTo(id, newStatus) {
    const app = applications.find((a) => a.id === id)
    if (app && app.status !== newStatus) save(id, { status: newStatus })
  }

  if (status === 'loading') return <p>Loading your board…</p>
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

  return (
    <div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {applications.length === 0 && (
        <p className="job-meta">
          Your board is empty. Click <strong>Save</strong> on a job in the Jobs tab to start tracking it.
        </p>
      )}

      <div className="board">
        {STATUSES.map((column) => {
          const cards = applications.filter((app) => app.status === column)
          return (
            <section
              key={column}
              className={`column ${dropTarget === column ? 'drop-target' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setDropTarget(column)
              }}
              onDragLeave={() => setDropTarget(null)}
              onDrop={(e) => {
                e.preventDefault()
                setDropTarget(null)
                moveTo(Number(e.dataTransfer.getData('text/plain')), column)
              }}
            >
              <h2 className="column-title">
                {COLUMN_LABELS[column]} <span className="count">{cards.length}</span>
              </h2>
              {cards.map((app) => (
                <ApplicationCard
                  key={app.id}
                  app={app}
                  saving={savingIds.has(app.id)}
                  onMove={moveTo}
                  onSave={save}
                  onTailored={(result) =>
                    setApplications((apps) =>
                      apps.map((a) =>
                        a.id === app.id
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
              ))}
            </section>
          )
        })}
      </div>
    </div>
  )
}

function ApplicationCard({ app, saving, onMove, onSave, onTailored }) {
  const tailor = useTailor({ jobId: app.job.id, applicationId: app.id, onTailored })
  const [editing, setEditing] = useState(false)
  const [notes, setNotes] = useState(app.notes || '')

  function saveNotes() {
    onSave(app.id, { notes: notes.trim() || null })
    setEditing(false)
  }

  return (
    <article
      className={`app-card ${saving ? 'saving' : ''}`}
      draggable={!editing}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', String(app.id))}
    >
      <h3>{app.job.title}</h3>
      <p className="job-meta">{app.job.company}</p>
      {app.applied_at && <p className="job-meta">Applied {formatDate(app.applied_at)}</p>}
      {saving && <p className="job-meta">Saving…</p>}
      <ResumeVersion app={app} />

      {editing ? (
        <div className="notes-edit">
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={2000}
            rows={3}
            autoFocus
          />
          <div className="notes-actions">
            <button onClick={saveNotes}>Save</button>
            <button
              className="secondary"
              onClick={() => {
                setNotes(app.notes || '')
                setEditing(false)
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className="notes" onClick={() => setEditing(true)}>
          {app.notes || 'Add notes'}
        </button>
      )}

      <select
        value={app.status}
        onChange={(e) => onMove(app.id, e.target.value)}
        aria-label={`Status for ${app.job.title}`}
      >
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {COLUMN_LABELS[s]}
          </option>
        ))}
      </select>

      <TailorButton tailor={tailor} compact />
      <TailorPanel tailor={tailor} />
    </article>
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

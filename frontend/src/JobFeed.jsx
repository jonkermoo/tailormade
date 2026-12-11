import { useCallback, useEffect, useRef, useState } from 'react'
import { addApplication, getApplications, removeApplication } from './trackerApi.js'
import FilterBar from './FilterBar.jsx'
import { EMPTY_FILTERS, getJob, getJobs } from './filtersApi.js'
import { TailorButton, TailorPanel } from './Tailor.jsx'
import { useTailor } from './useTailor.js'
import { CompanyLogo, TitleTags } from './jobBits.jsx'
import { formatDate } from './jobUtils.js'
import './board.css'

function jobScore(job) {
  return job.score ?? job.match_score ?? null
}

function JobFeed({ focus }) {
  const [jobs, setJobs] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [loadError, setLoadError] = useState(null)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [savedApps, setSavedApps] = useState(new Map()) // job id → { id, status, notes } of its tracker card
  const [saveError, setSaveError] = useState(null)
  const handledFocus = useRef(null)

  useEffect(() => {
    // Know which jobs are already on the board so their button says "Saved"
    getApplications()
      .then((data) => setSavedApps(new Map((data.applications || []).map((app) => [app.job.id, app]))))
      .catch(() => {})
  }, [])

  const load = useCallback((activeFilters) => {
    setStatus('loading')
    getJobs(activeFilters)
      .then((data) => {
        setJobs(data.jobs || [])
        setStatus('ready')
      })
      .catch((err) => {
        setLoadError(err.message)
        setStatus('error')
      })
  }, [])

  useEffect(() => load(filters), [load, filters])

  // An alert toast was clicked: scroll to that job, or open its posting if
  // the current filters hide it
  useEffect(() => {
    if (!focus || status !== 'ready' || handledFocus.current === focus.seq) return
    handledFocus.current = focus.seq
    const card = document.getElementById(`job-${focus.jobId}`)
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' })
      card.classList.add('highlight')
      setTimeout(() => card.classList.remove('highlight'), 2500)
    } else if (focus.url) {
      window.open(focus.url, '_blank', 'noopener')
    }
  }, [focus, status])

  async function saveJob(job) {
    setSaveError(null)
    try {
      const app = await addApplication(job)
      setSavedApps((apps) => new Map(apps).set(job.id, app))
    } catch (err) {
      if (err.status === 409) setSavedApps((apps) => new Map(apps).set(job.id, { id: null, status: 'saved' }))
      else setSaveError(err.message)
    }
  }

  // Unsave = remove the tracker card. Only offered while the card is still "Saved".
  async function unsaveJob(job) {
    setSaveError(null)
    let app = savedApps.get(job.id)
    try {
      if (!app?.id) {
        const data = await getApplications()
        app = (data.applications || []).find((a) => a.job.id === job.id)
      }
      if (!app) {
        setSavedApps((apps) => { const next = new Map(apps); next.delete(job.id); return next })
        return
      }
      if (app.notes && !window.confirm('Remove this job from your tracker? Its note will be deleted too.')) return
      await removeApplication(app.id)
      setSavedApps((apps) => { const next = new Map(apps); next.delete(job.id); return next })
    } catch (err) {
      setSaveError(`Couldn't unsave: ${err.message}`)
    }
  }

  return (
    <>
      <FilterBar filters={filters} onApply={setFilters} />
      {saveError && (
        <p className="error" role="alert">
          {saveError}
        </p>
      )}
      <JobList
        status={status}
        loadError={loadError}
        jobs={jobs}
        filtered={Object.values(filters).some((v) => String(v).trim() !== '')}
        savedApps={savedApps}
        onRetry={() => load(filters)}
        onSave={saveJob}
        onUnsave={unsaveJob}
      />
    </>
  )
}

function JobList({ status, loadError, jobs, filtered, savedApps, onRetry, onSave, onUnsave }) {
  if (status === 'loading') return <p className="job-meta">Loading jobs…</p>
  if (status === 'error') {
    return (
      <div className="error">
        Couldn't load jobs: {loadError}{' '}
        <button className="link-button" onClick={onRetry}>
          Try again
        </button>
      </div>
    )
  }
  if (jobs.length === 0) {
    return <p className="job-meta">{filtered ? 'No jobs match these filters.' : 'No jobs yet.'}</p>
  }

  return (
    <ul className="job-list">
      {jobs.map((job) => (
        <JobCard
          key={job.id}
          job={job}
          app={savedApps.get(job.id)}
          onSave={onSave}
          onUnsave={onUnsave}
        />
      ))}
    </ul>
  )
}

const STAGE_NAMES = { applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected' }

// Ignore clicks on links, buttons and form fields inside the card
const isControl = (el) => el.closest('a, button, input, select, textarea, label')

function JobCard({ job, app, onSave, onUnsave }) {
  const [open, setOpen] = useState(false)
  const score = jobScore(job)
  const toggle = () => setOpen((o) => !o)

  let saveButton
  if (!app) {
    saveButton = (
      <button className="btn-primary" onClick={() => onSave(job)}>
        Save
      </button>
    )
  } else if (!app.status || app.status === 'saved') {
    saveButton = (
      <button className="btn-saved" onClick={() => onUnsave(job)} title="Click to unsave">
        <span className="when-idle">✓ Saved</span>
        <span className="when-hover">Unsave</span>
      </button>
    )
  } else {
    // Further along than "saved": manage it in the tracker instead
    saveButton = <span className="pill" title="Manage it in the Tracker tab">In tracker: {STAGE_NAMES[app.status] || app.status}</span>
  }

  return (
    <li
      id={`job-${job.id}`}
      className={`job-card expandable ${open ? 'open' : ''}`}
      onClick={(e) => !isControl(e.target) && toggle()}
    >
      <div className="co-row">
        <CompanyLogo company={job.company} />
        <div className="co-text">
          <div className="co-name">{job.company}</div>
          <div className="job-meta">{job.location}</div>
        </div>
        {score != null && (
          <span className={`score ${score >= 70 ? 'high' : ''}`} title="Match score">
            {Math.round(score)}
          </span>
        )}
      </div>
      <h3 className="track-title">
        <button className="title-button" aria-expanded={open} onClick={toggle}>
          {job.title}
        </button>
      </h3>
      <TitleTags title={job.title} remote={job.is_remote} source={job.source} />
      <div className="job-footer">
        <span className="job-meta">{job.posted_at && `Posted ${formatDate(job.posted_at)}`}</span>
        <div className="job-actions">
          {job.url && (
            <a className="btn-link" href={job.url} target="_blank" rel="noreferrer">
              View job ↗
            </a>
          )}
          {saveButton}
        </div>
      </div>
      {open && <JobDetails job={job} applicationId={app?.id ?? undefined} />}
    </li>
  )
}

// Loaded on first open: the full description and every listing of the job
function JobDetails({ job, applicationId }) {
  const tailor = useTailor({ jobId: job.id, applicationId })
  const [full, setFull] = useState(null)
  const [state, setState] = useState('loading')

  useEffect(() => {
    let cancelled = false
    getJob(job.id)
      .then((data) => {
        if (cancelled) return
        setFull(data)
        setState('ready')
      })
      .catch(() => !cancelled && setState('error'))
    return () => {
      cancelled = true
    }
  }, [job.id])

  const description = plainText(full?.description)
  const sources = full?.sources || []
  return (
    <div className="job-details">
      {state === 'loading' && <p className="job-meta">Loading details…</p>}
      {state === 'error' && <p className="job-meta">Couldn't load the details. The posting link still works.</p>}
      {state === 'ready' &&
        (description ? (
          <p className="job-description">{description}</p>
        ) : (
          <p className="job-meta">This job board doesn't send a description. Open the posting to read it.</p>
        ))}
      {sources.length > 1 && (
        <p className="job-meta">
          Also listed on:{' '}
          {sources.map((s, i) => (
            <span key={`${s.source}-${i}`}>
              {i > 0 && ', '}
              <a href={s.url} target="_blank" rel="noreferrer">
                {s.source}
              </a>
            </span>
          ))}
        </p>
      )}
      <div className="job-actions">
        <TailorButton tailor={tailor} />
      </div>
      <TailorPanel tailor={tailor} />
    </div>
  )
}

// Descriptions can arrive as HTML; show them as plain text, cut to a readable length
const MAX_DESCRIPTION = 1500
function plainText(raw) {
  if (!raw) return ''
  const doc = new DOMParser().parseFromString(raw, 'text/html')
  const text = (doc.body.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim()
  return text.length > MAX_DESCRIPTION ? `${text.slice(0, MAX_DESCRIPTION).trimEnd()}…` : text
}

export default JobFeed

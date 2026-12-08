import { useCallback, useEffect, useRef, useState } from 'react'
import { addApplication, getApplications } from './trackerApi.js'
import FilterBar from './FilterBar.jsx'
import { EMPTY_FILTERS, getJobs } from './filtersApi.js'
import { TailorButton, TailorPanel } from './Tailor.jsx'
import { useTailor } from './useTailor.js'

function formatDate(isoString) {
  if (!isoString) return ''
  return new Date(isoString).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  })
}

function jobScore(job) {
  return job.score ?? job.match_score ?? null
}

function JobFeed({ focus }) {
  const [jobs, setJobs] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [loadError, setLoadError] = useState(null)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [savedApps, setSavedApps] = useState(new Map()) // job id → application id
  const [saveError, setSaveError] = useState(null)
  const handledFocus = useRef(null)

  useEffect(() => {
    // Know which jobs are already on the board so their button says "Saved"
    getApplications()
      .then((data) => setSavedApps(new Map((data.applications || []).map((app) => [app.job.id, app.id]))))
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
      setSavedApps((apps) => new Map(apps).set(job.id, app.id))
    } catch (err) {
      if (err.status === 409) setSavedApps((apps) => new Map(apps).set(job.id, null))
      else setSaveError(err.message)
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
      />
    </>
  )
}

function JobList({ status, loadError, jobs, filtered, savedApps, onRetry, onSave }) {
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
          saved={savedApps.has(job.id)}
          applicationId={savedApps.get(job.id) ?? undefined}
          onSave={onSave}
        />
      ))}
    </ul>
  )
}

function JobCard({ job, saved, applicationId, onSave }) {
  const tailor = useTailor({ jobId: job.id, applicationId })
  const score = jobScore(job)
  return (
    <li id={`job-${job.id}`} className="job-card">
      <div className="job-head">
        <h3>{job.title}</h3>
        {score != null && (
          <span className={`score ${score >= 70 ? 'high' : ''}`} title="Match score">
            {Math.round(score)}
          </span>
        )}
      </div>
      <p className="job-meta">
        {job.company} · {job.location}
        {job.is_remote && <span className="tag">Remote</span>}
        {job.source && <span className="tag source">{job.source}</span>}
      </p>
      <div className="job-footer">
        <span className="job-meta">{job.posted_at && `Posted ${formatDate(job.posted_at)}`}</span>
        <div className="job-actions">
          {job.url && (
            <a href={job.url} target="_blank" rel="noreferrer">
              View job
            </a>
          )}
          <TailorButton tailor={tailor} />
          <button onClick={() => onSave(job)} disabled={saved}>
            {saved ? 'Saved' : 'Save'}
          </button>
        </div>
      </div>
      <TailorPanel tailor={tailor} />
    </li>
  )
}

export default JobFeed

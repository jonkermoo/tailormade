import { useCallback, useEffect, useState } from 'react'
import { addApplication, getApplications } from './trackerApi.js'
import FilterBar from './FilterBar.jsx'
import { EMPTY_FILTERS, getJobs } from './filtersApi.js'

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

function JobFeed() {
  const [jobs, setJobs] = useState([])
  const [status, setStatus] = useState('loading') // 'loading' | 'ready' | 'error'
  const [loadError, setLoadError] = useState(null)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [savedJobIds, setSavedJobIds] = useState(new Set())
  const [saveError, setSaveError] = useState(null)

  useEffect(() => {
    // Know which jobs are already on the board so their button says "Saved"
    getApplications()
      .then((data) => setSavedJobIds(new Set((data.applications || []).map((app) => app.job.id))))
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

  async function saveJob(job) {
    setSaveError(null)
    try {
      await addApplication(job)
      setSavedJobIds((ids) => new Set(ids).add(job.id))
    } catch (err) {
      if (err.status === 409) setSavedJobIds((ids) => new Set(ids).add(job.id))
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
        savedJobIds={savedJobIds}
        onRetry={() => load(filters)}
        onSave={saveJob}
      />
    </>
  )
}

function JobList({ status, loadError, jobs, filtered, savedJobIds, onRetry, onSave }) {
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
      {jobs.map((job) => {
        const score = jobScore(job)
        return (
          <li key={job.id} id={`job-${job.id}`} className="job-card">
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
                <button onClick={() => onSave(job)} disabled={savedJobIds.has(job.id)}>
                  {savedJobIds.has(job.id) ? 'Saved' : 'Save'}
                </button>
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default JobFeed

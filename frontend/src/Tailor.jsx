import { useState } from 'react'

// "Tailor resume" button + result panel; state comes from useTailor().
export function TailorButton({ tailor, compact = false }) {
  const loading = tailor.status === 'loading'
  return (
    <button
      type="button"
      className={`tailor-button ${compact ? 'compact' : ''}`}
      onClick={tailor.run}
      disabled={loading}
      aria-busy={loading}
    >
      {loading ? (
        <>
          <span className="spinner" aria-hidden="true" /> Reading the job…
        </>
      ) : (
        'Tailor resume'
      )}
    </button>
  )
}

export function TailorPanel({ tailor }) {
  const [copied, setCopied] = useState(null)

  if (tailor.status === 'error' && tailor.noResume) {
    return (
      <div className="tailor-panel error-panel" role="alert">
        <p>Upload your resume in My resumes first. Tailor gives suggestions for your Main resume.</p>
        <div className="tailor-actions">
          <a className="button-link small" href="#resume">
            Go to My resumes
          </a>
          <button type="button" className="secondary" onClick={tailor.close}>
            Close
          </button>
        </div>
      </div>
    )
  }
  if (tailor.status === 'error') {
    return (
      <div className="tailor-panel error-panel" role="alert">
        <p className="error">Couldn't get suggestions: {tailor.error}</p>
        <div className="tailor-actions">
          <button type="button" onClick={tailor.run}>
            Try again
          </button>
          <button type="button" className="secondary" onClick={tailor.close}>
            Close
          </button>
        </div>
      </div>
    )
  }
  if (tailor.status !== 'done') return null

  const { resume, suggestions } = tailor.result

  async function copy(s, i) {
    try {
      await navigator.clipboard.writeText(s.to)
      setCopied(i)
    } catch {
      window.prompt('Copy this line:', s.to)
    }
  }

  return (
    <div className="tailor-panel" aria-live="polite">
      <div className="tailor-head">
        <h4>
          Suggestions for this job <span className="job-meta">· {resume.title}</span>
        </h4>
      </div>
      {suggestions.length === 0 ? (
        <p className="job-meta">No changes suggested. Your lines already fit this job well.</p>
      ) : (
        <>
          <p className="job-meta">
            Your resume isn't changed. Copy the lines you like into your own file. These are saved in My resumes.
          </p>
          <ol className="tailor-sugs">
            {suggestions.map((s, i) => (
              <li key={s.id}>
                <div className="why">{s.why || 'Suggested rewrite'}</div>
                <del>{s.from}</del>
                <ins>{s.to}</ins>
                <button type="button" className="secondary small" onClick={() => copy(s, i)}>
                  {copied === i ? 'Copied' : 'Copy'}
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      <div className="tailor-actions">
        <a className="button-link small" href="#resume">
          Open My resumes
        </a>
        <button type="button" className="secondary" onClick={tailor.close}>
          Close
        </button>
      </div>
    </div>
  )
}

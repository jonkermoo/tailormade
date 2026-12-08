import { isNoResumeError } from './profileApi.js'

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
          <span className="spinner" aria-hidden="true" /> Tailoring…
        </>
      ) : (
        'Tailor resume'
      )}
    </button>
  )
}

export function TailorPanel({ tailor }) {
  if (tailor.status === 'error' && isNoResumeError(tailor.errorStatus, tailor.error)) {
    return (
      <div className="tailor-panel error-panel" role="alert">
        <p>You need a base resume before you can tailor one.</p>
        <div className="tailor-actions">
          <a className="button-link small" href="#resume">
            Add your resume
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
        <p className="error">Couldn't tailor your resume: {tailor.error}</p>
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

  const { summary, bullets, missingSkills, pdfUrl, version, versionId, matchScore } = tailor.result
  const versionLabel = version != null ? `v${version}` : versionId != null ? `#${versionId}` : null

  return (
    <div className="tailor-panel" aria-live="polite">
      <div className="tailor-head">
        <h4>
          Tailored resume{versionLabel && <span className="job-meta"> · {versionLabel}</span>}
        </h4>
        {matchScore != null && <span className="score high">{Math.round(matchScore)}</span>}
      </div>

      {summary && (
        <>
          <h5>Summary</h5>
          <p>{summary}</p>
        </>
      )}

      {bullets.length > 0 && (
        <>
          <h5>Bullets</h5>
          <ul>
            {bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </>
      )}

      <h5>Skill gap</h5>
      {missingSkills.length > 0 ? (
        <p className="skill-gap">
          {missingSkills.map((s) => (
            <span key={s} className="tag missing">
              {s}
            </span>
          ))}
        </p>
      ) : (
        <p className="job-meta">Your profile covers every skill this job asks for.</p>
      )}

      <div className="tailor-actions">
        {pdfUrl && (
          <a className="button-link small" href={pdfUrl} target="_blank" rel="noreferrer">
            Download PDF
          </a>
        )}
        <button type="button" className="secondary" onClick={tailor.close}>
          Close
        </button>
      </div>
    </div>
  )
}

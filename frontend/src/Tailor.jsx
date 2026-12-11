import { useState } from 'react'

// "Tailor resume" button + result panel; state comes from useTailor().
export function TailorButton({ tailor, compact = false }) {
  const loading = tailor.status === 'loading'
  return (
    <button
      type="button"
      className={`tailor-button ${compact ? 'compact' : ''}`}
      onClick={tailor.status === 'choosing' ? tailor.close : tailor.open}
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

// Pick which resume to tailor, and whether the suggestions go on it or on a new copy.
// Also used by the Tailor dialog in My resumes (there the resume is fixed).
export function TailorChoice({ resumes, fixedId, job, busy, onCancel, onGo }) {
  const main = resumes.find((r) => r.isMain) || resumes[0]
  const [resumeId, setResumeId] = useState(fixedId ?? main?.id)
  const [copy, setCopy] = useState(false)
  const [title, setTitle] = useState(job ? `${job.company} resume` : '')
  const picked = resumes.find((r) => r.id === resumeId)

  return (
    <form
      className="tailor-choice"
      onSubmit={(e) => {
        e.preventDefault()
        if (resumeId) onGo({ resumeId, copy, title: title.trim() || undefined })
      }}
    >
      {fixedId == null && (
        <label className="tailor-field">
          Resume
          <select value={resumeId ?? ''} onChange={(e) => setResumeId(Number(e.target.value))}>
            {resumes.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
                {r.isMain ? ' (Main)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <fieldset className="tailor-modes">
        <legend className="sr-only">Where to save the suggestions</legend>
        <label>
          <input type="radio" name="tailor-mode" checked={!copy} onChange={() => setCopy(false)} />
          <span>
            <strong>Add to {picked ? `"${picked.title}"` : 'this resume'}</strong>
            <span className="job-meta">The suggestions are saved on it as a list for this job.</span>
          </span>
        </label>
        <label>
          <input type="radio" name="tailor-mode" checked={copy} onChange={() => setCopy(true)} />
          <span>
            <strong>Save as a new copy</strong>
            <span className="job-meta">
              A separate resume for this job, holding its suggestions. {picked?.upload ? 'Same file; ' : ''}
              {picked?.upload ? 'your original stays as it is.' : 'The original stays as it is.'}
            </span>
          </span>
        </label>
      </fieldset>
      {copy && (
        <label className="tailor-field">
          Name of the copy
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
        </label>
      )}
      <div className="tailor-actions">
        <button type="submit" disabled={!resumeId || busy}>
          {busy ? 'Reading the job…' : 'Get suggestions'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export function TailorPanel({ tailor, job }) {
  const [copied, setCopied] = useState(null)

  if (tailor.status === 'choosing') {
    return (
      <div className="tailor-panel">
        <div className="tailor-head">
          <h4>Tailor a resume for this job</h4>
        </div>
        <TailorChoice resumes={tailor.resumes} job={job} onCancel={tailor.close} onGo={tailor.run} />
      </div>
    )
  }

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
          <button type="button" onClick={tailor.open}>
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

  const { resume, copied: isCopy, suggestions } = tailor.result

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
          Suggestions for this job{' '}
          <span className="job-meta">
            · {isCopy ? `saved on a new copy, "${resume.title}"` : `saved on "${resume.title}"`}
          </span>
        </h4>
      </div>
      {suggestions.length === 0 ? (
        <p className="job-meta">No changes suggested. Your lines already fit this job well.</p>
      ) : (
        <>
          <p className="job-meta">
            Your resume isn't changed. Copy the lines you like into your own file.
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
        <a className="button-link small" href={`#resume/${resume.id}`}>
          Open "{resume.title}"
        </a>
        <button type="button" className="secondary" onClick={tailor.close}>
          Close
        </button>
      </div>
    </div>
  )
}

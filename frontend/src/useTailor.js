import { useState } from 'react'
import { listResumes, suggestEdits } from './resumesApi.js'

// State for one "Tailor resume" button, used on job cards and tracker cards.
// It never rewrites the resume: it asks for suggestions aimed at this job on
// the Main resume, which are saved next to it in My resumes.
export function useTailor({ jobId }) {
  const [state, setState] = useState({ status: 'idle', result: null, error: null, noResume: false })

  async function run() {
    setState({ status: 'loading', result: null, error: null, noResume: false })
    try {
      const { resumes = [] } = await listResumes()
      const main = resumes.find((r) => r.isMain)
      if (!main) {
        setState({ status: 'error', result: null, error: null, noResume: true })
        return
      }
      const data = await suggestEdits(main.id, { jobId })
      setState({ status: 'done', result: { resume: main, suggestions: data.suggestions || [] }, error: null, noResume: false })
    } catch (err) {
      const noBullets = err.status === 400 && /bullet/i.test(err.message || '')
      setState({ status: 'error', result: null, error: err.message, noResume: noBullets })
    }
  }

  function close() {
    setState({ status: 'idle', result: null, error: null, noResume: false })
  }

  return { ...state, run, close }
}

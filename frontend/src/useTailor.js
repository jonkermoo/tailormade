import { useState } from 'react'
import { createResume, listResumes, suggestEdits } from './resumesApi.js'

// State for one "Tailor resume" button, used on job cards and tracker cards.
// It never rewrites a resume: it asks for suggestions aimed at this job and
// saves them on the resume the user picks, or on a new copy of it.
//   idle → choosing (pick resume, add or copy) → loading → done | error
export function useTailor({ job }) {
  const [state, setState] = useState({ status: 'idle', resumes: [], result: null, error: null, noResume: false })

  async function open() {
    setState({ status: 'loading', resumes: [], result: null, error: null, noResume: false })
    try {
      const { resumes = [] } = await listResumes()
      if (!resumes.length) {
        setState({ status: 'error', resumes, result: null, error: null, noResume: true })
        return
      }
      setState({ status: 'choosing', resumes, result: null, error: null, noResume: false })
    } catch (err) {
      setState({ status: 'error', resumes: [], result: null, error: err.message, noResume: false })
    }
  }

  // choice: { resumeId, copy: boolean, title }
  async function run(choice) {
    const resumes = state.resumes
    setState((s) => ({ ...s, status: 'loading', error: null }))
    try {
      let target = resumes.find((r) => r.id === choice.resumeId)
      if (choice.copy) {
        target = await createResume({ fromId: choice.resumeId, jobId: job.id, title: choice.title })
      }
      const data = await suggestEdits(target.id, { jobId: job.id })
      setState({
        status: 'done',
        resumes,
        result: { resume: target, copied: choice.copy, suggestions: data.suggestions || [] },
        error: null,
        noResume: false,
      })
    } catch (err) {
      const noBullets = err.status === 400 && /bullet/i.test(err.message || '')
      setState({ status: 'error', resumes, result: null, error: err.message, noResume: noBullets })
    }
  }

  function close() {
    setState({ status: 'idle', resumes: [], result: null, error: null, noResume: false })
  }

  return { ...state, open, run, close }
}

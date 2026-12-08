import { useState } from 'react'
import { tailorResume } from './tailorApi.js'

// State for one "Tailor resume" button, used on job cards and tracker cards.
// onTailored(result) lets the parent record the new resume version.
export function useTailor({ jobId, applicationId, onTailored }) {
  const [state, setState] = useState({ status: 'idle', result: null, error: null })

  async function run() {
    setState({ status: 'loading', result: null, error: null })
    try {
      const result = await tailorResume(jobId, applicationId)
      setState({ status: 'done', result, error: null })
      onTailored?.(result)
    } catch (err) {
      setState({ status: 'error', result: null, error: err.message })
    }
  }

  function close() {
    setState({ status: 'idle', result: null, error: null })
  }

  return { ...state, run, close }
}

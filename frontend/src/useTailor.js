import { useState } from 'react'
import { tailorResume } from './tailorApi.js'

// State for one "Tailor resume" button, used on job cards and tracker cards.
// onTailored(result) lets the parent record the new resume version.
export function useTailor({ jobId, applicationId, onTailored }) {
  const [state, setState] = useState({ status: 'idle', result: null, error: null, errorStatus: null })

  async function run() {
    setState({ status: 'loading', result: null, error: null, errorStatus: null })
    try {
      const result = await tailorResume(jobId, applicationId)
      setState({ status: 'done', result, error: null, errorStatus: null })
      onTailored?.(result)
    } catch (err) {
      setState({ status: 'error', result: null, error: err.message, errorStatus: err.status ?? null })
    }
  }

  function close() {
    setState({ status: 'idle', result: null, error: null, errorStatus: null })
  }

  return { ...state, run, close }
}

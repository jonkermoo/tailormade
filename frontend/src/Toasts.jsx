import { useEffect, useRef, useState } from 'react'
import { connectAlerts } from './alerts.js'

const TOAST_MS = 10000

// Listens for newMatch alerts and stacks toasts in the corner.
// onOpen(alert) runs when the user clicks one (e.g. jump to the job).
function Toasts({ onOpen }) {
  const [toasts, setToasts] = useState([])
  const nextId = useRef(1)

  useEffect(() => {
    return connectAlerts((alert) => {
      const id = nextId.current++
      setToasts((list) => [...list.slice(-3), { ...alert, id }])
      setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), TOAST_MS)
    })
  }, [])

  function dismiss(id) {
    setToasts((list) => list.filter((t) => t.id !== id))
  }

  if (toasts.length === 0) return null

  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="toast">
          <button
            type="button"
            className="toast-body"
            onClick={() => {
              onOpen(t)
              dismiss(t.id)
            }}
          >
            <span className="toast-label">New match</span>
            <strong>{t.title}</strong>
            <span className="job-meta">
              {t.company}
              {t.score != null && <> · score {Math.round(t.score)}</>}
            </span>
          </button>
          <button
            type="button"
            className="toast-close"
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}

export default Toasts

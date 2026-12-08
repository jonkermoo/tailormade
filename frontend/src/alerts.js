// Live "new match" alerts over Azure SignalR (serverless mode).
//   POST /api/negotiate → { url, accessToken }
//   hub "alerts", target "newMatch", sent by the worker for jobs scoring ≥ 70
import { HubConnectionBuilder, LogLevel } from '@microsoft/signalr'
import { USE_MOCK } from './api.js'

async function negotiate() {
  let res = await fetch('/api/negotiate', { method: 'POST' })
  if (res.status === 405) res = await fetch('/api/negotiate')
  if (!res.ok) throw new Error(`negotiate failed (${res.status})`)
  const info = await res.json()
  return { url: info.url || info.Url, accessToken: info.accessToken || info.AccessToken }
}

// Accepts camelCase or snake_case, and either a flat payload or { job: {...} }
export function normalizeMatch(raw) {
  const m = raw?.job ? { ...raw.job, ...raw } : raw || {}
  return {
    jobId: m.jobId ?? m.job_id ?? m.job?.id ?? m.id ?? null,
    title: m.title ?? m.job?.title ?? 'New job',
    company: m.company ?? m.job?.company ?? '',
    score: m.score ?? m.match_score ?? m.matchScore ?? null,
    url: m.url ?? m.job?.url ?? null,
  }
}

// Connects and calls onMatch(alert) for each newMatch. Returns a stop function.
export function connectAlerts(onMatch) {
  if (USE_MOCK) {
    const timer = setTimeout(
      () => onMatch(normalizeMatch({ jobId: 1, title: 'Backend Engineer (Python)', company: 'GitLab', score: 84 })),
      4000,
    )
    return () => clearTimeout(timer)
  }

  let connection = null
  let stopped = false

  negotiate()
    .then((info) => {
      if (stopped) return
      connection = new HubConnectionBuilder()
        .withUrl(info.url, {
          // The token expires; fetch a fresh one whenever the client reconnects
          accessTokenFactory: async () => {
            try {
              return (await negotiate()).accessToken
            } catch {
              return info.accessToken
            }
          },
        })
        .withAutomaticReconnect()
        .configureLogging(LogLevel.Warning)
        .build()
      connection.on('newMatch', (payload) => onMatch(normalizeMatch(payload)))
      return connection.start()
    })
    .catch((err) => {
      // Alerts are a nice-to-have: the app keeps working without them
      console.warn('Live alerts unavailable:', err.message)
    })

  return () => {
    stopped = true
    connection?.stop()
  }
}

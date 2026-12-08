// Shared fetch helper for every /api call.
//
// Set VITE_USE_MOCK=true (e.g. in frontend/.env.local) to run the UI without
// the API: tracker, filters and tailor then use browser-only mock data.
export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true'

export async function request(path, options = {}) {
  let res
  try {
    res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    })
  } catch {
    const error = new Error("Can't reach the server. Check your connection and try again.")
    error.status = 0
    throw error
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const fallback =
      res.status === 401 ? 'Please sign in again.' : `Request failed (${res.status})`
    const error = new Error(data.error || fallback)
    error.status = res.status
    throw error
  }
  return data
}

export function mockError(message, status) {
  const error = new Error(message)
  error.status = status
  return error
}

export function loadLocal(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback
  } catch {
    return fallback
  }
}

export function saveLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage blocked (e.g. private window): changes last until refresh
  }
}

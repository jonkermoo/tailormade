// Static Web Apps built-in auth.
//   GET /.auth/me          → { clientPrincipal: { userId, userDetails, identityProvider, userRoles } | null }
//   /.auth/login/github    → sign in, then come back to post_login_redirect_uri
//   /.auth/logout          → sign out
//
// `npm run dev` has no /.auth, so with VITE_USE_MOCK=true we pretend to be
// signed in as a demo user.
import { USE_MOCK } from './api.js'

export const LOGIN_URL = '/.auth/login/github?post_login_redirect_uri=/'
export const LOGOUT_URL = '/.auth/logout?post_logout_redirect_uri=/'

export async function getUser() {
  if (USE_MOCK) {
    return { userId: 'mock', userDetails: 'demo-user', identityProvider: 'github', userRoles: [] }
  }
  const res = await fetch('/.auth/me')
  if (!res.ok) throw new Error(`Couldn't check sign-in (${res.status})`)
  const data = await res.json().catch(() => ({}))
  return data.clientPrincipal ?? null
}

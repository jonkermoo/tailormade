import { useEffect, useState } from 'react'
import JobFeed from './JobFeed.jsx'
import Tracker from './Tracker.jsx'
import Footer from './Footer.jsx'
import ResumesPage from './ResumesPage.jsx'
import Toasts from './Toasts.jsx'
import { LOGIN_URL, LOGOUT_URL, getUser } from './auth.js'

const TABS = {
  jobs: { label: 'Jobs' },
  tracker: { label: 'Tracker' },
  resume: { label: 'My resumes' },
}

// The open tab lives in the URL hash (#jobs, #tracker, #resume) so other
// parts of the app can link to a tab, e.g. the tailor's "add your resume" link
function tabFromHash() {
  const key = window.location.hash.slice(1).split('/')[0] // #resume/12 opens resume 12
  return key in TABS ? key : 'jobs'
}

function App() {
  const [user, setUser] = useState(undefined) // undefined = checking, null = signed out
  const [authError, setAuthError] = useState(null)

  useEffect(() => {
    getUser()
      .then(setUser)
      .catch((err) => {
        setAuthError(err.message)
        setUser(null)
      })
  }, [])

  return (
    <div className="app">
      <header className="header">
        <h1>TailorMade</h1>
        <div className="header-right">
          <UserMenu user={user} />
          <ThemeToggle />
        </div>
      </header>

      {user === undefined && <p className="job-meta">Checking sign-in…</p>}
      {user === null && <Landing error={authError} />}
      {user && <SignedInApp />}

      <Footer />
    </div>
  )
}

const THEMES = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'Auto'],
]

// Light, dark, or follow the system. Saved in this browser; index.html applies it before first paint.
function ThemeToggle() {
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('tailormade.theme') || 'system'
    } catch {
      return 'system'
    }
  })

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') delete root.dataset.theme
    else root.dataset.theme = theme
    try {
      localStorage.setItem('tailormade.theme', theme)
    } catch {
      // Storage blocked: the choice lasts until refresh
    }
  }, [theme])

  return (
    <div className="theme-toggle" role="group" aria-label="Colour theme">
      {THEMES.map(([key, label]) => (
        <button key={key} aria-pressed={theme === key} onClick={() => setTheme(key)}>
          {label}
        </button>
      ))}
    </div>
  )
}

function UserMenu({ user }) {
  if (user === undefined) return null
  if (!user) {
    return (
      <a className="auth-link" href={LOGIN_URL}>
        Sign in with GitHub
      </a>
    )
  }
  return (
    <span className="user-menu">
      Signed in as <strong>{user.userDetails}</strong>
      <a className="auth-link" href={LOGOUT_URL}>
        Sign out
      </a>
    </span>
  )
}

function Landing({ error }) {
  return (
    <section className="panel landing">
      <h2>Find jobs, track applications, tailor your resume.</h2>
      <p>
        TailorMade pulls new postings from Greenhouse and Lever job boards, scores each one
        against your profile, and keeps your applications on one board. One click rewrites your
        resume for a job, using only facts you've already given it.
      </p>
      {error && <p className="error">{error}</p>}
      <a className="button-link" href={LOGIN_URL}>
        Sign in with GitHub to get started
      </a>
      <p className="job-meta signin-hint">
        Signing in uses the GitHub account this browser is already signed into. To use a
        different one, sign out of github.com first, or open a private window.
      </p>
    </section>
  )
}

function SignedInApp() {
  const [tab, setTabState] = useState(tabFromHash)
  const [focus, setFocus] = useState(null) // { jobId, url, seq } from an alert toast
  const [apiStatus, setApiStatus] = useState('checking...')

  useEffect(() => {
    const onHash = () => setTabState(tabFromHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  function setTab(key) {
    setTabState(key)
    if (window.location.hash !== `#${key}`) window.history.replaceState(null, '', `#${key}`)
  }

  useEffect(() => {
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then((data) => setApiStatus(data.status))
      .catch(() => setApiStatus('offline'))
  }, [])

  return (
    <>
      <nav className="tabs">
        {Object.entries(TABS).map(([key, { label }]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
        <span className="status">API: {apiStatus}</span>
      </nav>

      <section className="panel">
        {tab === 'jobs' && <JobFeed focus={focus} />}
        {tab === 'tracker' && <Tracker />}
        {tab === 'resume' && <ResumesPage />}
      </section>

      <Toasts
        onOpen={(alert) => {
          setTab('jobs')
          setFocus({ jobId: alert.jobId, url: alert.url, seq: Date.now() })
        }}
      />
    </>
  )
}

export default App

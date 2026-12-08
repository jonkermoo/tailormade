import { useEffect, useState } from 'react'
import JobFeed from './JobFeed.jsx'
import Tracker from './Tracker.jsx'
import Footer from './Footer.jsx'
import Toasts from './Toasts.jsx'
import { LOGIN_URL, LOGOUT_URL, getUser } from './auth.js'

const TABS = {
  jobs: { label: 'Jobs' },
  tracker: { label: 'Tracker' },
  resume: {
    label: 'Resume',
    body: 'Resume builder goes here: fill in your profile once, then tailor it to any job with one click.',
  },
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
        <UserMenu user={user} />
      </header>

      {user === undefined && <p className="job-meta">Checking sign-in…</p>}
      {user === null && <Landing error={authError} />}
      {user && <SignedInApp />}

      <Footer />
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
        TailorMade pulls new postings from Adzuna, USAJobs, Greenhouse and Lever, scores each one
        against your profile, and keeps your applications on one board. One click rewrites your
        resume for a job, using only facts you've already given it.
      </p>
      {error && <p className="error">{error}</p>}
      <a className="button-link" href={LOGIN_URL}>
        Sign in with GitHub to get started
      </a>
    </section>
  )
}

function SignedInApp() {
  const [tab, setTab] = useState('jobs')
  const [focus, setFocus] = useState(null) // { jobId, url, seq } from an alert toast
  const [apiStatus, setApiStatus] = useState('checking...')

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
        {tab === 'resume' && <p>{TABS.resume.body}</p>}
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

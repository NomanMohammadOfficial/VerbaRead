import { useState } from 'react'
import { useAuth } from './auth.jsx'

export default function Login({ onBack = null, subtitle = null }) {
  const { signIn, signUp } = useAuth()
  const [mode, setMode] = useState('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function submit(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    setBusy(true)
    try {
      if (mode === 'signup') {
        const result = await signUp(email.trim(), password)
        if (result?.needsConfirmation) {
          setMessage('Check your email to confirm your account, then sign in.')
          setMode('signin')
        }
      } else {
        await signIn(email.trim(), password)
      }
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <div className="card login-card">
        {onBack ? (
          <button type="button" className="btn ghost small login-back" onClick={onBack}>
            ← Back to shared list
          </button>
        ) : null}
        <div className="login-brand">
          <span className="brand-mark">РУ</span>
          <span>
            <strong>Russian reader</strong>
            <small>Read · tap · remember</small>
          </span>
        </div>
        <div>
          <h1 className="page-title">{mode === 'signin' ? 'Welcome back' : 'Create an account'}</h1>
          <p className="page-sub">
            {subtitle ||
              (mode === 'signin'
                ? 'Sign in to keep your lessons, words and reviews in sync.'
                : 'Your lessons and vocabulary stay private to your account.')}
          </p>
        </div>
        <form className="login-form" onSubmit={submit}>
          <label className="field">
            <span className="field-label">Email</span>
            <input
              className="input"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
          </label>
          <label className="field">
            <span className="field-label">Password</span>
            <input
              className="input"
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              required
              minLength={6}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 6 characters"
            />
          </label>
          {error ? (
            <p className="login-error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? (
            <p className="login-message" role="status">
              {message}
            </p>
          ) : null}
          <button type="submit" className="btn primary login-submit" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        </form>
        <button
          type="button"
          className="btn ghost small login-switch"
          onClick={() => {
            setMode(mode === 'signin' ? 'signup' : 'signin')
            setError('')
            setMessage('')
          }}
        >
          {mode === 'signin' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
        </button>
      </div>
    </div>
  )
}

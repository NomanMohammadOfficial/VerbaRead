import { api } from '../api.js'
import { useAuth } from '../auth.jsx'

function Toggle({ checked, onChange, label, description }) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-row-label">{label}</span>
        {description ? <span className="settings-row-desc">{description}</span> : null}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch${checked ? ' on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
    </div>
  )
}

export default function Settings({
  notify,
  navOpen,
  onNavOpenChange,
  reducedMotion,
  onReducedMotionChange,
}) {
  const { enabled, session, signOut } = useAuth()
  const email = session?.user?.email || ''
  const signedIn = enabled && session

  function resetViews() {
    try {
      window.sessionStorage.removeItem('vr:folder')
      window.sessionStorage.removeItem('vr:wfolder')
    } catch {
      // ignore storage failures
    }
    notify?.('Saved views reset')
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-sub">Account, preferences and your data.</p>
        </div>
      </header>

      <div className="settings-stack">
        <section className="card settings-card">
          <h2 className="section-title">Account</h2>
          <p className="card-sub">How you are signed in.</p>
          {signedIn ? (
            <div className="settings-account">
              <span className="settings-avatar" aria-hidden="true">
                {email.charAt(0)}
              </span>
              <div className="settings-account-text">
                <strong>Signed in</strong>
                <span title={email}>{email}</span>
              </div>
              <button type="button" className="btn ghost small" onClick={signOut}>
                Sign out
              </button>
            </div>
          ) : (
            <div className="settings-account">
              <span className="settings-avatar local" aria-hidden="true">
                L
              </span>
              <div className="settings-account-text">
                <strong>Local mode</strong>
                <span>Your data stays in SQLite on this device.</span>
              </div>
            </div>
          )}
        </section>

        <section className="card settings-card">
          <h2 className="section-title">Preferences</h2>
          <p className="card-sub">Saved in this browser.</p>
          <div className="settings-rows">
            <Toggle
              label="Keep sidebar expanded"
              description="Show the navigation on every visit."
              checked={navOpen}
              onChange={onNavOpenChange}
            />
            <Toggle
              label="Reduce motion"
              description="Minimize animations and transitions."
              checked={reducedMotion}
              onChange={onReducedMotionChange}
            />
          </div>
        </section>

        <section className="card settings-card">
          <h2 className="section-title">Your data</h2>
          <p className="card-sub">Take your vocabulary with you.</p>
          <div className="settings-actions">
            <button
              type="button"
              className="btn"
              onClick={() => api.downloadAnki().catch((err) => notify?.(err.message, 'error'))}
            >
              Export to Anki
            </button>
            <button type="button" className="btn ghost" onClick={resetViews}>
              Reset saved views
            </button>
          </div>
          <p className="hint">
            The Anki export downloads a text file of your words and translations. Resetting saved
            views only clears which folder was last open.
          </p>
        </section>

        <section className="card settings-card">
          <h2 className="section-title">About</h2>
          <p className="card-sub">VerbaRead · read, tap, remember.</p>
          <dl className="settings-facts">
            <div>
              <dt>Storage</dt>
              <dd>{enabled ? 'Cloud account' : 'Local SQLite'}</dd>
            </div>
            <div>
              <dt>Interface</dt>
              <dd>Dark theme</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  )
}

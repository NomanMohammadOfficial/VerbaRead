import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { AuthProvider, useAuth } from './auth.jsx'
import Login from './Login.jsx'
import Library from './pages/Library.jsx'
import Reader from './pages/Reader.jsx'
import Vocabulary from './pages/Vocabulary.jsx'
import Practice from './pages/Practice.jsx'
import Stats from './pages/Stats.jsx'
import Settings from './pages/Settings.jsx'
import SharedFolder from './pages/SharedFolder.jsx'
import Landing from './pages/Landing.jsx'

const ICONS = {
  library: [
    'M4 5.5A1.5 1.5 0 0 1 5.5 4H10v16H5.5A1.5 1.5 0 0 1 4 18.5z',
    'M10 4h8.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H10z',
  ],
  words: [
    'M4 6.5A2.5 2.5 0 0 1 6.5 4H20v14.5A1.5 1.5 0 0 1 18.5 20H6.5A2.5 2.5 0 0 1 4 17.5z',
    'M8 8h8',
    'M8 12h6',
  ],
  practice: [
    'M4 7h11a3 3 0 0 1 0 6H9l-3 4',
    'M4 13h9',
    'M17 15l3 3',
  ],
  stats: [
    'M4 20V10',
    'M10 20V4',
    'M16 20v-7',
    'M22 20H2',
  ],
  spark: [
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  ],
  logout: [
    'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3',
    'M10 8l4 4-4 4',
    'M14 12H3',
  ],
  chevron: ['M14 6l-6 6 6 6'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M19.4 13.9a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V20a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H4a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H10a1.7 1.7 0 0 0 1-1.56V4a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V10a1.7 1.7 0 0 0 1.56 1H20a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1.03z',
  ],
}

const NAV = [
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'words', label: 'Vocabulary', icon: 'words' },
  { id: 'practice', label: 'Practice', icon: 'practice' },
  { id: 'stats', label: 'Stats', icon: 'stats' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
]

function Icon({ name }) {
  const paths = ICONS[name] || ICONS.spark
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  )
}

function getRouteFromLocation() {
  const hash = window.location.hash
  if (hash) {
    const matchHash = hash.match(/^#\/?(?:reader|lesson)\/(\d+)$/)
    if (matchHash) {
      return { page: 'reader', lessonId: parseInt(matchHash[1], 10) }
    }
    const matchShareHash = hash.match(/^#\/?s\/([A-Za-z0-9_-]+)$/)
    if (matchShareHash) {
      return { page: 'share', lessonId: null, shareToken: matchShareHash[1] }
    }
    const cleanHash = hash.replace(/^#\/?/, '')
    if (cleanHash === 'home' || cleanHash === 'landing') {
      return { page: 'landing', lessonId: null }
    }
    if (['words', 'practice', 'stats', 'library', 'settings'].includes(cleanHash)) {
      return { page: cleanHash, lessonId: null }
    }
  }

  const params = new URLSearchParams(window.location.search)
  const queryLesson = params.get('lesson') || params.get('reader')
  if (queryLesson && /^\d+$/.test(queryLesson)) {
    return { page: 'reader', lessonId: parseInt(queryLesson, 10) }
  }

  const path = window.location.pathname.replace(/\/+$/, '') || '/'
  const matchReader = path.match(/^\/(?:reader|lesson)\/(\d+)$/)
  if (matchReader) {
    return { page: 'reader', lessonId: parseInt(matchReader[1], 10) }
  }
  const matchShare = path.match(/^\/s\/([A-Za-z0-9_-]+)$/)
  if (matchShare) {
    return { page: 'share', lessonId: null, shareToken: matchShare[1] }
  }
  if (path === '/words') return { page: 'words', lessonId: null }
  if (path === '/practice') return { page: 'practice', lessonId: null }
  if (path === '/stats') return { page: 'stats', lessonId: null }
  if (path === '/settings') return { page: 'settings', lessonId: null }
  if (path === '/library') return { page: 'library', lessonId: null }
  if (path === '/home') return { page: 'landing', lessonId: null }
  if (path === '/') return { page: 'landing', lessonId: null }
  return { page: 'library', lessonId: null }
}

function updateBrowserUrl(toPage, toLessonId = null) {
  let targetUrl = '/'
  if (toPage === 'reader' && toLessonId) {
    targetUrl = `/reader/${toLessonId}`
  } else if (toPage === 'landing') {
    targetUrl = '/'
  } else if (toPage) {
    targetUrl = `/${toPage}`
  }

  if (window.location.pathname !== targetUrl) {
    window.history.pushState({ page: toPage, lessonId: toLessonId }, '', targetUrl)
  }
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  )
}

function AppShell() {
  const { enabled, session, loading, signOut } = useAuth()
  const initialRoute = getRouteFromLocation()
  const [page, setPage] = useState(initialRoute.page)
  const [lessonId, setLessonId] = useState(initialRoute.lessonId)
  const [shareToken, setShareToken] = useState(initialRoute.shareToken || null)
  const [stats, setStats] = useState(null)
  const [toast, setToast] = useState(null)
  const [navOpen, setNavOpen] = useState(() => {
    try {
      return window.localStorage.getItem('vr:nav') !== 'closed'
    } catch {
      return true
    }
  })
  const [reducedMotion, setReducedMotion] = useState(() => {
    try {
      return window.localStorage.getItem('vr:motion') === 'reduced'
    } catch {
      return false
    }
  })
  const timerRef = useRef(null)

  useEffect(() => {
    try {
      window.localStorage.setItem('vr:nav', navOpen ? 'open' : 'closed')
    } catch {
      // ignore storage failures
    }
  }, [navOpen])

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reducedMotion)
    try {
      window.localStorage.setItem('vr:motion', reducedMotion ? 'reduced' : 'full')
    } catch {
      // ignore storage failures
    }
  }, [reducedMotion])

  useEffect(() => {
    const onPopState = () => {
      const route = getRouteFromLocation()
      setPage(route.page)
      setLessonId(route.lessonId)
      setShareToken(route.shareToken || null)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const refreshStats = useCallback(() => {
    api.stats().then(setStats).catch(() => setStats(null))
  }, [])

  useEffect(() => {
    if (enabled && !session) return
    refreshStats()
  }, [refreshStats, enabled, session])

  useEffect(() => () => clearTimeout(timerRef.current), [])

  function notify(text, kind = 'ok') {
    clearTimeout(timerRef.current)
    setToast({ id: Date.now(), text, kind })
    timerRef.current = setTimeout(() => setToast(null), 3200)
  }

  function openLesson(id) {
    setLessonId(id)
    setPage('reader')
    updateBrowserUrl('reader', id)
  }

  function go(next) {
    setPage(next)
    setLessonId(null)
    setShareToken(null)
    updateBrowserUrl(next)
  }

  function goNav(next) {
    if (next === 'library') {
      try {
        window.sessionStorage.removeItem('vr:folder')
      } catch {
        // ignore storage failures
      }
    }
    go(next)
  }

  const activePage = page === 'reader' && !lessonId ? 'library' : page
  const due = stats?.due || 0

  if (page === 'share' && shareToken) {
    return <SharedFolder token={shareToken} />
  }

  if (loading) {
    return (
      <div className="page">
        <div className="state-card">Loading…</div>
      </div>
    )
  }

  if (page === 'landing') {
    return <Landing signedIn={!enabled || Boolean(session)} onStart={() => go('library')} />
  }

  if (enabled && !session) {
    return <Login />
  }

  return (
    <div className={`app-shell${navOpen ? '' : ' nav-collapsed'}`}>
      {navOpen ? (
        <aside className="sidebar">
          <div className="brand">
            <span className="brand-mark">РУ</span>
            <span className="brand-text">
              <strong>Russian reader</strong>
              <small>Read · tap · remember</small>
            </span>
            <button
              type="button"
              className="sidebar-toggle"
              onClick={() => setNavOpen(false)}
              aria-label="Hide sidebar"
              title="Hide sidebar"
            >
              <Icon name="chevron" />
            </button>
          </div>
          <nav className="nav" aria-label="Primary">
            <span className="nav-label">Workspace</span>
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item${activePage === item.id ? ' active' : ''}`}
                onClick={() => goNav(item.id)}
                aria-current={activePage === item.id ? 'page' : undefined}
              >
                <Icon name={item.icon} />
                <span className="nav-text">{item.label}</span>
                {item.id === 'practice' && due > 0 ? (
                  <span className="nav-badge">{due > 99 ? '99+' : due}</span>
                ) : null}
              </button>
            ))}
          </nav>
          <div className="sidebar-foot">
            {enabled && session ? (
              <div className="user-card">
                <span className="user-avatar" aria-hidden="true">
                  {(session.user?.email || '?').charAt(0)}
                </span>
                <span className="user-meta">
                  <strong title={session.user?.email || ''}>
                    {session.user?.email || 'Signed in'}
                  </strong>
                  <small>Signed in</small>
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={signOut}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <Icon name="logout" />
                </button>
              </div>
            ) : (
              <div className="storage-chip">
                <span className="dot" aria-hidden="true" />
                Local · SQLite
              </div>
            )}
          </div>
        </aside>
      ) : (
        <button
          type="button"
          className="sidebar-open"
          onClick={() => setNavOpen(true)}
          aria-label="Show sidebar"
          title="Show sidebar"
        >
          <Icon name="menu" />
        </button>
      )}

      <main className="main">
        {page === 'reader' && lessonId ? (
          <Reader
            key={lessonId}
            lessonId={lessonId}
            onBack={() => {
              go('library')
              refreshStats()
            }}
            onChanged={refreshStats}
            notify={notify}
          />
        ) : null}
        {page === 'library' ? <Library onOpenLesson={openLesson} notify={notify} /> : null}
        {page === 'words' ? <Vocabulary onChanged={refreshStats} notify={notify} /> : null}
        {page === 'practice' ? <Practice onChanged={refreshStats} notify={notify} /> : null}
        {page === 'stats' ? <Stats stats={stats} refreshStats={refreshStats} notify={notify} /> : null}
        {page === 'settings' ? (
          <Settings
            notify={notify}
            navOpen={navOpen}
            onNavOpenChange={setNavOpen}
            reducedMotion={reducedMotion}
            onReducedMotionChange={setReducedMotion}
          />
        ) : null}
      </main>

      {toast ? (
        <div key={toast.id} className={`toast ${toast.kind}`} role="status">
          {toast.text}
        </div>
      ) : null}
    </div>
  )
}

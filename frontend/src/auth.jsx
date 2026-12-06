import { createContext, useContext, useCallback, useEffect, useRef, useState } from 'react'
import { setAccessToken } from './api.js'

const URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '')
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || ''

export const AUTH_ENABLED = Boolean(URL && KEY)

const STORAGE_KEY = 'verbaread.auth'
const REFRESH_MARGIN = 60 * 1000

function loadSession() {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const data = JSON.parse(raw)
    if (!data?.access_token || !data?.refresh_token) return null
    return data
  } catch {
    return null
  }
}

function persist(session) {
  if (typeof localStorage === 'undefined') return
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore storage failures (private mode)
  }
}

function normalize(data) {
  if (!data?.access_token) return null
  const expires = Number(data.expires_in)
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || null,
    expires_at: Date.now() + (Number.isFinite(expires) && expires > 0 ? expires : 3600) * 1000,
    user: {
      id: data.user?.id ?? null,
      email: data.user?.email ?? null,
    },
  }
}

async function call(path, body, token) {
  const headers = { apikey: KEY, 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(`${URL}${path}`, {
    method: 'POST',
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok) {
    const message =
      data?.error_description || data?.msg || data?.error || data?.message || `Auth failed (${response.status})`
    throw new Error(message)
  }
  return data
}

const BOOT = AUTH_ENABLED ? loadSession() : null
if (BOOT?.access_token) setAccessToken(BOOT.access_token)

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(BOOT)
  const [loading, setLoading] = useState(Boolean(BOOT))
  const sessionRef = useRef(BOOT)

  const apply = useCallback((next) => {
    sessionRef.current = next
    setSession(next)
    setAccessToken(next?.access_token || null)
    persist(next)
  }, [])

  const clear = useCallback(() => {
    apply(null)
  }, [apply])

  const refresh = useCallback(async () => {
    const current = sessionRef.current
    if (!current?.refresh_token) {
      clear()
      return null
    }
    try {
      const data = await call('/auth/v1/token?grant_type=refresh_token', {
        refresh_token: current.refresh_token,
      })
      const next = normalize(data)
      if (!next) {
        clear()
        return null
      }
      apply(next)
      return next
    } catch {
      clear()
      return null
    }
  }, [apply, clear])

  useEffect(() => {
    if (!AUTH_ENABLED) {
      setLoading(false)
      return undefined
    }
    let cancelled = false
    async function boot() {
      const current = sessionRef.current
      if (current && current.expires_at - REFRESH_MARGIN < Date.now()) {
        await refresh()
      }
      if (!cancelled) setLoading(false)
    }
    boot()
    return () => {
      cancelled = true
    }
  }, [refresh])

  useEffect(() => {
    function onUnauthorized() {
      clear()
    }
    window.addEventListener('auth:unauthorized', onUnauthorized)
    return () => window.removeEventListener('auth:unauthorized', onUnauthorized)
  }, [clear])

  useEffect(() => {
    if (!AUTH_ENABLED) return undefined
    const timer = setInterval(() => {
      const current = sessionRef.current
      if (current && current.expires_at - REFRESH_MARGIN < Date.now()) {
        refresh()
      }
    }, 30 * 1000)
    return () => clearInterval(timer)
  }, [refresh])

  const signIn = useCallback(
    async (email, password) => {
      const data = await call('/auth/v1/token?grant_type=password', { email, password })
      const next = normalize(data)
      if (!next) throw new Error('Sign in failed')
      apply(next)
      return next
    },
    [apply],
  )

  const signUp = useCallback(async (email, password) => {
    const data = await call('/auth/v1/signup', { email, password })
    const next = normalize(data)
    if (next) {
      apply(next)
      return { needsConfirmation: false }
    }
    return { needsConfirmation: true }
  }, [apply])

  const signOut = useCallback(async () => {
    const current = sessionRef.current
    clear()
    if (current?.access_token) {
      try {
        await call('/auth/v1/logout', null, current.access_token)
      } catch {
        // best effort
      }
    }
  }, [clear])

  const value = { enabled: AUTH_ENABLED, session, loading, signIn, signUp, signOut }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}

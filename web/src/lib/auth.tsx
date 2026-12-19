import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, setCsrfToken, ApiError } from './api'
import { DEMO_MODE } from './demo'
import type { UserSession } from './types'

type AuthValue = {
  user: UserSession | null
  loading: boolean
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
  refresh: () => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  can: (permission: string) => boolean
}

const AuthContext = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserSession | null>(null)
  const [loading, setLoading] = useState(true)

  const loadSession = useCallback(async () => {
    try {
      const data = await api<{ user: UserSession; csrfToken: string }>('/auth/me')
      setUser(data.user)
      setCsrfToken(data.csrfToken)
    } catch (err) {
      setUser(null)
      setCsrfToken(null)
      if (!(err instanceof ApiError) || err.status !== 401) {
        console.error('[auth] session check failed', err)
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadSession()
  }, [loadSession])

  const login = useCallback(async (username: string, password: string) => {
    const data = await api<{ user: UserSession; csrfToken: string }>('/auth/login', {
      method: 'POST',
      body: { username, password }
    })
    setUser(data.user)
    setCsrfToken(data.csrfToken)
  }, [])

  const logout = useCallback(async () => {
    if (DEMO_MODE) {
      // static preview: there is no server session to terminate
      await loadSession()
      return
    }
    try {
      await api('/auth/logout', { method: 'POST' })
    } finally {
      setUser(null)
      setCsrfToken(null)
    }
  }, [loadSession])

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    await api('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } })
    await loadSession()
  }, [loadSession])

  const can = useCallback(
    (permission: string) => Boolean(user?.permissions?.includes(permission)),
    [user]
  )

  const value = useMemo<AuthValue>(
    () => ({ user, loading, login, logout, refresh: loadSession, changePassword, can }),
    [user, loading, login, logout, loadSession, changePassword, can]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

import { create } from 'zustand'
import { clearSchoolHubSessionCache, verifyExecutive, type ExecutiveRole } from '../services/schoolHub'
import { UNGCHEON_DEFAULT_CONFIG, useAppStore } from './appStore'

const SESSION_NAME_KEY = 'pilotLogin.teacherName'
const SESSION_EXPIRES_KEY = 'pilotLogin.expiresAt'
let generation = 0
let pendingLogin = ''
let restoring: Promise<void> | undefined
const locked = { executiveRole: null, executiveAccessToken: '', executiveExpiresAt: '' }

function clearViewer() {
  clearSchoolHubSessionCache()
  useAppStore.setState({ config: UNGCHEON_DEFAULT_CONFIG, isConfigLoaded: false, todayMeal: null, todaySchedule: [] })
}

interface AuthState {
  retryRequired: boolean
  ready: boolean
  authenticated: boolean
  teacherName: string
  expiresAt: string
  error: string
  loading: boolean
  executiveRole: ExecutiveRole | null
  executiveAccessToken: string
  executiveExpiresAt: string
  bootstrap: (changed?: boolean) => Promise<void>
  login: (name: string, password: string) => Promise<boolean>
  unlockExecutive: (password: string) => Promise<boolean>
  lockExecutive: () => void
  logout: () => Promise<void>
}

export function executiveRoleForName(name: string): ExecutiveRole | null {
  if (name.trim() === '류희열') return 'principal'
  if (name.trim() === '이승훈') return 'vicePrincipal'
  return null
}

function isFuture(value: unknown) {
  const timestamp = Date.parse(String(value ?? ''))
  return Number.isFinite(timestamp) && timestamp > Date.now()
}

export const useAuthStore = create<AuthState>((set, get) => ({
  retryRequired: false,
  ready: false,
  authenticated: false,
  teacherName: '',
  expiresAt: '',
  error: '',
  loading: false,
  executiveRole: null,
  executiveAccessToken: '',
  executiveExpiresAt: '',

  bootstrap: (changed = false) => {
    if (!changed && restoring) return restoring
    let epoch = generation
    const current = () => epoch === generation
    const task = (async () => {
      try {
        const result = await window.preview.auth(changed ? 'snapshot' : 'restore')
        if (!current()) return
        const previous = get()
        // The main process also broadcasts to the window that submitted the login.
        if (result.authenticated && (pendingLogin === result.teacherName ||
          (previous.authenticated && previous.teacherName === result.teacherName && previous.expiresAt === result.expiresAt))) return
        epoch = ++generation
        if (previous.authenticated || !result.authenticated) {
          clearViewer()
          set({ ...locked, authenticated: false, teacherName: '', expiresAt: '', ready: false })
        }
        if (result.authenticated) await useAppStore.getState().loadConfig(result.teacherName, current)
        const grant = result.authenticated && executiveRoleForName(result.teacherName) && current()
          ? await window.preview.auth('executive', { name: result.teacherName, session: result.expiresAt }).catch(() => null) : null
        const restored = grant?.accessToken && grant.role === executiveRoleForName(result.teacherName) && isFuture(grant.expiresAt)
          ? { executiveRole: grant.role, executiveAccessToken: grant.accessToken, executiveExpiresAt: grant.expiresAt } : locked
        if (current()) set({ ...restored, ready: true, retryRequired: !!result.retryRequired, authenticated: result.authenticated, teacherName: result.teacherName, expiresAt: result.expiresAt })
      } catch {
        if (!current()) return
        clearViewer()
        set({ ...locked, ready: true, authenticated: false, teacherName: '', expiresAt: '' })
      }
    })()
    restoring = task
    void task.finally(() => { if (restoring === task) restoring = undefined })
    return task
  },
  login: async (name, password) => {
    if (pendingLogin) return false
    const epoch = ++generation
    const current = () => epoch === generation
    pendingLogin = name.trim()
    set({ loading: true, error: '' })
    try {
      const result = await window.preview.auth('login', { name, password })
      if (!current() || !result.authenticated) return false
      await useAppStore.getState().loadConfig(result.teacherName, current)
      if (!current()) return false
      set({ ready: true, retryRequired: false, authenticated: result.authenticated, teacherName: result.teacherName, expiresAt: result.expiresAt, executiveRole: null, executiveAccessToken: '', executiveExpiresAt: '' })
      return result.authenticated
    } catch (error) { set({ error: error instanceof Error ? error.message.replace(/^Error invoking remote method ['"]staff:auth['"]: (?:Error: )?/, '') : '로그인할 수 없습니다.' }); return false }
    finally { pendingLogin = ''; set({ loading: false }) }
  },

  unlockExecutive: async (password) => {
    const state = useAuthStore.getState()
    const expectedRole = executiveRoleForName(state.teacherName)
    if (!state.authenticated || !expectedRole) {
      set({ error: '교장·교감 계정으로 먼저 로그인해 주세요.' })
      return false
    }
    if (!password) {
      set({ error: '추가 비밀번호를 입력해 주세요.' })
      return false
    }
    set({ loading: true, error: '' })
    try {
      const executiveSession = await verifyExecutive(state.teacherName, password)
      if (executiveSession.role !== expectedRole) throw new Error('보호 메뉴 권한을 확인하지 못했습니다.')
      if (state.expiresAt !== get().expiresAt || state.teacherName !== get().teacherName) return false
      void window.preview.auth('executive', { name: state.teacherName, session: state.expiresAt, grant: executiveSession }).catch(() => {})
      set({
        executiveRole: executiveSession.role,
        executiveAccessToken: executiveSession.accessToken,
        executiveExpiresAt: executiveSession.expiresAt,
        error: '',
      })
      return true
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
      return false
    } finally {
      set({ loading: false })
    }
  },

  lockExecutive: () => {
    void window.preview.auth('executive', { name: get().teacherName, session: get().expiresAt, clear: true }).catch(() => {})
    set({ ...locked, error: '' })
  },

  logout: async () => {
    const epoch = ++generation
    clearViewer()
    set({ ...locked, ready: true, retryRequired: false, authenticated: false, teacherName: '', expiresAt: '', error: '' })
    await window.preview.auth('logout')
    if (epoch !== generation && (get().authenticated || pendingLogin)) return
    await Promise.allSettled([
      window.electron?.configDelete(SESSION_NAME_KEY),
      window.electron?.configDelete(SESSION_EXPIRES_KEY),
    ])
    window.electron?.notifyAuthChanged()
  },
}))


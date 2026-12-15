import type {
  DashboardPayload,
  MobileResourceKey,
  MobileResourceStatus,
  MobileResourceStatusMap,
  MobileAttendanceRoster,
  MobileScheduleBundle,
} from './types'
import { summaryOnly } from './attendanceSummary'
import { projectOfflineRange } from './offlineRange'
import { firebaseLogin, clearStaffViews, readStaffView, StaffViewDenied, staffViewsAvailable } from '../../ungcheon-school-helper/electron/main/firebase-login'
export { staffViewsAvailable }

export const SCHOOL_HUB_URL = import.meta.env.MODE === 'preview' ? '/mobile-api' : 'https://script.google.com/macros/s/AKfycbwFiXk0fxkJSy2Mk17BPKblEARQZYdAUzP6JDtpbV_Qj203xHGWqxnBqSaWaWJYDOyu4w/exec'

import { createDirectCheck, type DirectHint } from '../../ungcheon-school-helper/electron/main/direct-sync'
interface HubResponse<T> { ok: boolean; data?: T; error?: string; code?: string; errorCode?: string; direct?: DirectHint }
const mobileSignal = createDirectCheck()
export function clearDirectSession() { mobileSignal.clear(); clearStaffViews() }

export const MOBILE_REQUEST_TIMEOUT_MS = 35_000
export const SESSION_EXPIRED_MESSAGE = '로그인이 만료되었습니다. 다시 로그인해 주세요.'
export const QUOTA_MESSAGE = '학교 서버의 하루 외부 호출 한도에 도달했습니다. 한도가 풀린 뒤 다시 확인해 주세요.'

export class MobileQuotaError extends Error {
  constructor() { super(QUOTA_MESSAGE); this.name = 'MobileQuotaError' }
}

export class MobileSessionExpiredError extends Error {
  constructor() { super(SESSION_EXPIRED_MESSAGE); this.name = 'MobileSessionExpiredError' }
}

export class MobileRequestTimeoutError extends Error {
  constructor() { super('학교 공유 서비스 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.'); this.name = 'MobileRequestTimeoutError' }
}

export function isSessionExpiredError(error: unknown): error is MobileSessionExpiredError {
  return error instanceof MobileSessionExpiredError
}

export const TIMETABLE_RESOURCE_KEYS: MobileResourceKey[] = ['timetable', 'changes', 'overrides']
export const MOBILE_RESOURCE_KEYS: MobileResourceKey[] = ['weekly', 'creative', 'gateDuty', 'mealDuty', 'timetable', 'committee', 'changes', 'overrides', 'meals', 'attendance']

export function friendlyLoginError(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (message==='잠시 뒤 다시 로그인해 주세요.' || message.startsWith('학교 로그인 서버에 연결하지 못했습니다.')) return message
  if (isSessionExpiredError(error)) return SESSION_EXPIRED_MESSAGE
  if (error instanceof MobileRequestTimeoutError || error instanceof MobileQuotaError) return error.message
  if (/공통 비밀번호가 서버에 설정되지 않았/.test(message)) return '학교 로그인 서비스 설정을 확인해야 합니다. 관리자에게 알려 주세요.'
  if (/이름|비밀번호|명렬/.test(message)) return '이름 또는 공통 비밀번호가 올바르지 않습니다.'
  if (/허용되지 않는 요청/.test(message)) return '학교 로그인 서비스가 최신 상태가 아닙니다. 관리자에게 알려 주세요.'
  if (/응답 오류/.test(message)) return '학교 로그인 서비스가 응답하지 않습니다. 잠시 후 다시 시도해 주세요.'
  return '로그인 정보를 확인하지 못했습니다. 네트워크 연결을 확인해 주세요.'
}

export async function secureReadAction<T>(action: string, payload: Record<string, unknown> = {}, signal?: AbortSignal, onHint?: (hint?: DirectHint)=>void): Promise<T> {
  if (!['verifyMobileViewer', 'logoutMobileViewer','getMobileResource', 'getMobileScheduleBundle', 'getMobileAttendanceRoster','getWorkCenter','setNoticeRead','submitStaffChecklist'].includes(action)) throw new Error('허용되지 않는 모바일 조회입니다.')
  const controller = new AbortController()
  let timedOut = false
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) abort()
  const timeout = setTimeout(() => { timedOut = true; controller.abort() }, MOBILE_REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(SCHOOL_HUB_URL, {
      method: 'POST', redirect: 'follow', cache: 'no-store', signal: controller.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, action }),
    })
    if (!response.ok) throw new Error(`학교 공유 서비스 응답 오류 (${response.status})`)
    const result = await response.json() as HubResponse<T>
    if (!result.ok) {
      const expired = result.code === 'MOBILE_SESSION_EXPIRED' || result.errorCode === 'MOBILE_SESSION_EXPIRED'
        || (action !== 'verifyMobileViewer' && /로그인.*(만료|유효기간)|세션.*만료/.test(result.error ?? ''))
      if (expired) throw new MobileSessionExpiredError()
      // The deployed Apps Script currently returns this code in the error field.
      if ([result.error, result.code, result.errorCode].includes('MIGRATION_URLFETCH_DAILY_QUOTA')) throw new MobileQuotaError()
      throw new Error(result.error || '학교 공유 자료를 불러오지 못했습니다.')
    }
    if (!controller.signal.aborted) onHint?.(result.direct)
    return result.data as T
  } catch (error) {
    if (timedOut && !signal?.aborted) throw new MobileRequestTimeoutError()
    throw error
  } finally {
    clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
  }
}

export async function verifyViewer(name: string, password: string) {
  if (import.meta.env.MODE !== 'preview') {
    const login=await firebaseLogin(name,password,'mobile')
    return {verified:true,accessToken:login.token,expiresAt:login.expiresAt}
  }
  return secureReadAction<{ verified: boolean; accessToken: string; expiresAt: string }>('verifyMobileViewer', {
    viewerName: name, password,
  })
}

export function loadAttendanceRoster(name: string, accessToken: string, date: string, period: number, signal?: AbortSignal) {
  return secureReadAction<MobileAttendanceRoster>('getMobileAttendanceRoster', {
    viewerName: name, accessToken, date, period,
  }, signal)
}

function countResource(bundle: MobileScheduleBundle, key: MobileResourceKey) {
  if (key === 'weekly') return bundle.events.filter(event => event.source === 'weekly').length
  if (key === 'creative') return bundle.events.filter(event => event.source === 'creative' || event.source === 'schoolEvent').length
  if (key === 'gateDuty') return bundle.events.filter(event => event.source === 'gateDuty').length
  if (key === 'mealDuty') return bundle.events.filter(event => event.source === 'mealDuty').length
  if (key === 'timetable') return bundle.teacherTimetable ? 1 : 0
  if (key === 'committee') return bundle.committeeEvents.length
  if (key === 'changes') return bundle.timetableChanges.length
  if (key === 'overrides') return bundle.timetableOverrides?.length ?? 0
  if (key === 'attendance') return bundle.attendanceSummaries?.length ?? 0
  return bundle.meals !== undefined ? bundle.meals.length : bundle.todayMeals.length
}

function normalizedStatus(bundle: MobileScheduleBundle): MobileResourceStatusMap {
  const checkedAt = bundle.fetchedAt || new Date().toISOString()
  const incoming = bundle.sourceStatus ?? {}
  return Object.fromEntries(MOBILE_RESOURCE_KEYS.map(key => {
    const current = incoming[key]
    if (current) return [key, current]
    const itemCount = countResource(bundle, key)
    return [key, { state: itemCount ? 'fresh' : 'empty', mode: 'live', lastAttemptAt: checkedAt, lastSuccessAt: checkedAt, itemCount } satisfies MobileResourceStatus]
  })) as MobileResourceStatusMap
}

function normalizeBundle(bundle: MobileScheduleBundle): MobileScheduleBundle {
  const normalized: MobileScheduleBundle = {
    ...bundle,
    events: bundle.events ?? [],
    committeeEvents: bundle.committeeEvents ?? [],
    timetableChanges: bundle.timetableChanges ?? [],
    timetableOverrides: bundle.timetableOverrides ?? [],
    attendanceSummaries: (bundle.attendanceSummaries ?? []).map(summaryOnly),
    todayMeals: bundle.todayMeals ?? [],
    meals: bundle.meals ?? bundle.todayMeals ?? [],
  }
  normalized.sourceStatus = normalizedStatus(normalized)
  return normalized
}

type Personal = Pick<MobileScheduleBundle,'teacherTimetable'|'timetableChanges'|'timetableOverrides'> & {from:string;to:string}
export async function loadPersonalSchedule(name:string, token:string, from:string, to:string, manual=false,
  save?:(copy:DashboardPayload)=>void):Promise<DashboardPayload|null> {
  if (!staffViewsAvailable(token) || from>to || from<'2026-12-14' || to>'2027-02-05') return null
  try {
    const result=await readStaffView<Personal>(name,token,'schedule',manual)
    if (!result || from<result.data.from || to>result.data.to || !result.data.teacherTimetable) return null
    const teacher=result.data.teacherTimetable
    const now=new Date(result.checkedAt).toISOString()
    const bundle=normalizeBundle({revision:'direct-'+result.version,contractVersion:3,fetchedAt:now,events:[],
      teacherTimetable:teacher,committeeEvents:[],todayMeals:[],
      timetableChanges:result.data.timetableChanges,timetableOverrides:result.data.timetableOverrides})
    for (const key of MOBILE_RESOURCE_KEYS) {
      if (!TIMETABLE_RESOURCE_KEYS.includes(key)) bundle.sourceStatus![key]={state:'unavailable',lastAttemptAt:'',itemCount:0}
    }
    const copy:DashboardPayload={bundle,changes:bundle.timetableChanges,committees:{events:[]},cachedAt:now,
      offlineRange:{from:result.data.from,to:result.data.to},
      timetable:{version:0,title:'교사 주간시간표',uploadedAt:now,teachers:[teacher]}}
    const selected=projectOfflineRange(copy,from,to,now.slice(0,10))?.data
    if (!selected?.bundle?.sourceStatus) return null
    save?.(copy)
    selected.bundle.revision=bundle.revision
    for (const key of TIMETABLE_RESOURCE_KEYS) {
      const status=selected.bundle.sourceStatus[key]!
      status.mode='live'
      status.state=status.itemCount?'fresh':'empty'
    }
    return selected
  } catch (error) {
    if (error instanceof StaffViewDenied) throw new MobileSessionExpiredError()
    throw error
  }
}

export async function loadDashboard(name: string, accessToken: string, fromDate: string, toDate: string, signal?: AbortSignal, previous?:DashboardPayload|null, view: 'dashboard' | 'timetable' = 'dashboard', manual = false): Promise<DashboardPayload> {
  // External calendars and attendance can change independently of Firestore.
  const weekly = view === 'timetable'
  const revision = previous?.bundle?.revision?.startsWith('direct-') ? undefined : previous?.bundle?.revision
  const rangeKey = (rev:string) => [fromDate,toDate,rev].join('/')
  const stable = weekly && !manual && revision && TIMETABLE_RESOURCE_KEYS.every(k => {
    const s = previous?.bundle?.sourceStatus?.[k]
    return s && s.state !== 'unavailable' && !s.errorCode
  }) && await mobileSignal.unchanged(accessToken, rangeKey(revision), signal)
  if (signal?.aborted) throw new DOMException('Aborted','AbortError')
  let hint: DirectHint | undefined
  const received = stable && revision ? {notModified:true as const,revision} :
    await secureReadAction<MobileScheduleBundle | {notModified:true;revision:string}>('getMobileScheduleBundle', {
      viewerName: name, accessToken, fromDate, toDate, ...(weekly ? {view,direct:true} : {}), ifRevision:revision,
    }, signal, value => { hint = value })
  if (weekly && !stable && !signal?.aborted) {
    if (received.revision) mobileSignal.remember(accessToken,rangeKey(received.revision),hint)
    else mobileSignal.clear()
  }
  if ('notModified' in received) {
    if (!previous?.bundle?.revision || previous.bundle.revision !== received.revision) throw Error('자료 버전을 다시 확인해 주세요.')
    const checkedAt = new Date().toISOString()
    const bundle = normalizeBundle(previous.bundle)
    for (const key of view === 'timetable' ? TIMETABLE_RESOURCE_KEYS : MOBILE_RESOURCE_KEYS) {
      const status = bundle.sourceStatus?.[key]
      if (status && status.state !== 'unavailable' && !status.errorCode) bundle.sourceStatus![key] = { ...status, state: status.itemCount ? 'fresh' : 'empty', mode: 'live', lastSuccessAt: checkedAt, lastAttemptAt: checkedAt }
    }
    return { ...previous, bundle, cachedAt: checkedAt }
  }
  const bundle = normalizeBundle(received)
  if (view === 'timetable' && bundle.sourceStatus) {
    for (const key of MOBILE_RESOURCE_KEYS) {
      if (!TIMETABLE_RESOURCE_KEYS.includes(key)) bundle.sourceStatus[key] = { state: 'unavailable', lastAttemptAt: '', itemCount: 0 }
    }
  }
  return {
    timetable: bundle.teacherTimetable ? { version: 0, title: '교사 주간시간표', uploadedAt: bundle.sourceStatus?.timetable?.dataUpdatedAt || bundle.fetchedAt, teachers: [bundle.teacherTimetable] } : null,
    committees: { events: bundle.committeeEvents }, changes: bundle.timetableChanges,
    bundle, cachedAt: new Date().toISOString(),
  }
}

function clonePayload(payload: DashboardPayload): DashboardPayload {
  return JSON.parse(JSON.stringify(payload)) as DashboardPayload
}

function eventBelongsToResource(source: MobileScheduleBundle['events'][number]['source'], key: MobileResourceKey) {
  if (key === 'creative') return source === 'creative' || source === 'schoolEvent'
  return source === key
}

function replaceEventResource(target: MobileScheduleBundle, previous: MobileScheduleBundle, key: MobileResourceKey) {
  target.events = target.events.filter(event => !eventBelongsToResource(event.source, key))
    .concat(previous.events.filter(event => eventBelongsToResource(event.source, key)))
}

export function markDashboardCached(payload: DashboardPayload): DashboardPayload {
  const result = clonePayload(payload)
  if (!result.bundle) return result
  result.bundle = normalizeBundle(result.bundle)
  const fallbackAt = result.cachedAt || result.bundle.fetchedAt
  MOBILE_RESOURCE_KEYS.forEach(key => {
    const current = result.bundle?.sourceStatus?.[key]
    if (!current || current.state === 'unavailable' || !result.bundle?.sourceStatus) return
    result.bundle.sourceStatus[key] = {
      ...current,
      state: 'cached',
      mode: 'device-cache',
      lastAttemptAt: current.lastAttemptAt || fallbackAt,
      lastSuccessAt: current.lastSuccessAt || fallbackAt,
    }
  })
  return result
}

export function mergeDashboardWithCache(freshPayload: DashboardPayload, previousPayload: DashboardPayload | null): DashboardPayload {
  const fresh = clonePayload(freshPayload)
  if (!fresh.bundle) return fresh
  const freshBundle = normalizeBundle(fresh.bundle)
  fresh.bundle = freshBundle
  if (!previousPayload?.bundle) return fresh
  const previous = clonePayload(previousPayload)
  const previousBundle = normalizeBundle(previousPayload.bundle)
  previous.bundle = previousBundle
  const freshStatus = freshBundle.sourceStatus as MobileResourceStatusMap
  const previousStatusMap = previousBundle.sourceStatus as MobileResourceStatusMap

  MOBILE_RESOURCE_KEYS.forEach(key => {
    const status = freshStatus[key]
    const previousStatus = previousStatusMap[key]
    if (status?.state !== 'unavailable' || !previousStatus || previousStatus.state === 'unavailable') return

    if (key === 'weekly' || key === 'creative' || key === 'gateDuty' || key === 'mealDuty') replaceEventResource(freshBundle, previousBundle, key)
    if (key === 'timetable') {
      fresh.timetable = previous.timetable
      freshBundle.teacherTimetable = previousBundle.teacherTimetable
    }
    if (key === 'committee') {
      fresh.committees = previous.committees
      freshBundle.committeeEvents = previousBundle.committeeEvents
    }
    if (key === 'changes') {
      fresh.changes = previous.changes
      freshBundle.timetableChanges = previousBundle.timetableChanges
    }
    if (key === 'overrides') freshBundle.timetableOverrides = previousBundle.timetableOverrides
    if (key === 'attendance') freshBundle.attendanceSummaries = previousBundle.attendanceSummaries
    if (key === 'meals') {
      freshBundle.meals = previousBundle.meals ?? previousBundle.todayMeals
      freshBundle.todayMeals = previousBundle.todayMeals
    }

    freshStatus[key] = {
      ...previousStatus,
      state: 'cached',
      mode: 'device-cache',
      lastAttemptAt: status.lastAttemptAt,
      lastSuccessAt: previousStatus.lastSuccessAt || previous.cachedAt,
      errorCode: status.errorCode,
    }
  })
  return fresh
}

import { PULLED_LESSONS_2026 } from '../data/pulledLessons2026'
import { validateSchoolData, SchoolDataError } from './schoolDataValidation'
import { HELP_CLASS_SCHEDULES } from './helpClassSchedule'
import type { ParsedTimetable, SchoolTimetable } from './schoolTimetable'
import {
  normalizeSharedStudentTimetable,
  type
  SharedStudentTimetable,
  SharedStudentTimetableUpload,
} from './studentTimetable'
import {
  normalizeSharedStudentRoster,
  normalizeStudentRosterEntry,
  type
  SharedStaffRoster,
  SharedStudentRoster,
  StaffChecklist,
  StaffMember,
  StudentRosterEntry,
} from './rosterAttendance'
import { studentIdParts } from './studentId'
import type { DailyTimetableOverride } from './timetableOverrides'

export type NoticeLevel = 'info' | 'important' | 'urgent'

export interface SharedLink {
  id: string
  department: string
  title: string
  url: string
  description?: string
  registeredBy: string
  createdAt: string
}

export interface SchoolNotice {
  id: number
  title: string
  body: string
  level: NoticeLevel
  date: string
  expiresAt?: string
}

export type FeatureRequestType = 'new' | 'improvement'
export type FeatureRequestStatus = 'submitted' | 'reviewing' | 'planned' | 'completed' | 'declined'

export interface FeatureRequest {
  id: string
  requestType: FeatureRequestType
  title: string
  content: string
  author: string
  createdAt: string
  status: FeatureRequestStatus
  adminReply?: string
  updatedAt?: string
}

export interface CommitteeMember {
  name: string
  role: string
  source: 'staff' | 'direct'
}

export interface CommitteeAssignment {
  committeeId: string
  committeeName: string
  members: CommitteeMember[]
  updatedBy: string
  updatedAt: string
}

export interface CommitteeEvent {
  id: string
  committeeId: string
  committeeName: string
  title: string
  date: string
  startTime: string
  endTime: string
  location: string
  agenda: string
  memberNames: string[]
  createdBy: string
  createdAt: string
}

export interface CommitteeState {
  assignments: CommitteeAssignment[]
  events: CommitteeEvent[]
}

interface HubResponse<T> {
  ok: boolean
  data?: T
  error?: string
  code?: string
}

export type HubResource =
  | 'links'
  | 'notices'
  | 'featureRequests'
  | 'timetable'
  | 'studentTimetable'
  | 'staffRoster'
  | 'studentRoster'
  | 'staffChecklists'
  | 'committees'
  | 'sharedNeis'
  | 'timetableChanges'
  | 'timetableOverrides'

interface SyncManifest {
  generatedAt: string
  resources: Partial<Record<HubResource, string>>
}

interface CacheEntry<T = unknown> {
  resource: HubResource
  data: T
  revision: string
  signature: string
  loadedAt: number
  request?: Record<string, unknown>
  checkedAt?: number
  fromDisk?: boolean
}

type CacheListener = (data: unknown, cacheKey: string) => void

const sessionCache = new Map<string, CacheEntry>()
const resourceFailures = new Map<string, { resource: HubResource; at: number; validation?:string }>()
const inflight = new Map<string, Promise<unknown>>()
const listeners = new Map<HubResource, Set<CacheListener>>()
const resourceEpoch = new Map<HubResource, number>()
const MANIFEST_TTL_MS = 5_000
const QUOTA_NOTICE = '학교 서버의 하루 외부 호출 한도에 도달했습니다. 한도가 풀린 뒤 다시 확인해 주세요.'
let quotaRetryAt = 0
let manifest: SyncManifest | null = null
let manifestLoadedAt = 0
let manifestInflight: Promise<SyncManifest | null> | null = null
let manifestSupported: boolean | null = null
let preloadInflight: Promise<void> | null = null
let cacheGeneration = 0
const diskReads = new Map<string, Promise<void>>()
let persistentEntryCount = 0
let backgroundSyncTimer: number | null = null
let backgroundSyncRunning = false
const backgroundLastChecked = new Map<HubResource, number>()

const MUTATION_RESOURCE: Record<string, HubResource | undefined> = {
  addLink: 'links', deleteLink: 'links',
  addNotice: 'notices', deleteNotice: 'notices',
  addFeatureRequest: 'featureRequests', updateFeatureRequest: 'featureRequests', deleteFeatureRequest: 'featureRequests',
  replaceTimetable: 'timetable', replaceStudentTimetable: 'studentTimetable',
  replaceStaffRoster: 'staffRoster', replaceStudentRoster: 'studentRoster',
  addStaffChecklist: 'staffChecklists', updateStaffChecklist: 'staffChecklists', submitStaffChecklist: 'staffChecklists', deleteStaffChecklist: 'staffChecklists',
  saveCommitteeMembers: 'committees', addCommitteeEvent: 'committees', deleteCommitteeEvent: 'committees',
  replaceNeisSnapshot: 'sharedNeis',
  createTimetableChange: 'timetableChanges', respondTimetableChange: 'timetableChanges',
  applyTimetableChangeForRequester: 'timetableChanges', cancelTimetableChange: 'timetableChanges',
  saveTimetableOverride: 'timetableOverrides', deactivateTimetableOverride: 'timetableOverrides',
}

const BACKGROUND_INTERVAL_MS: Record<HubResource, number> = {
  staffChecklists: 5 * 60_000,
  committees: 5 * 60_000,
  timetableChanges: 5 * 60_000,
  timetableOverrides: 5 * 60_000,
  timetable: 5 * 60_000,
  studentTimetable: 5 * 60_000,
  sharedNeis: 5 * 60_000,
  links: 15 * 60_000,
  notices: 15 * 60_000,
  featureRequests: 15 * 60_000,
  staffRoster: 30 * 60_000,
  studentRoster: 30 * 60_000,
}

function dataSignature(data: unknown) {
  try { return JSON.stringify(data) }
  catch { return String(data) }
}

function revisionFromData(data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ''
  const record = data as Record<string, unknown>
  if (record.version !== undefined) return `v:${String(record.version)}`
  if (record.uploadedAt) return `at:${String(record.uploadedAt)}`
  return ''
}

function hasTimetableSupplement(resource: HubResource, data: unknown, revision: string) {
  if (!/:[0-9a-f]{40}$/.test(revision)) return true
  const table = data as { pulledLessons?: unknown; helpClassSchedules?: unknown } | null
  if (resource === 'timetable') return Array.isArray(table?.pulledLessons)
  if (resource === 'studentTimetable') return Array.isArray(table?.helpClassSchedules)
  return true
}

function normalizeHubResourceData(resource: HubResource, data: unknown) {
  if (data !== null) validateSchoolData(resource,data)
  const extras = data as { pulledLessons?: typeof PULLED_LESSONS_2026; helpClassSchedules?: typeof HELP_CLASS_SCHEDULES } | null
  if (resource === 'timetable' && Array.isArray(extras?.pulledLessons)) PULLED_LESSONS_2026.splice(0, PULLED_LESSONS_2026.length, ...extras.pulledLessons)
  if (resource === 'studentTimetable' && Array.isArray(extras?.helpClassSchedules)) HELP_CLASS_SCHEDULES.splice(0, HELP_CLASS_SCHEDULES.length, ...extras.helpClassSchedules)
  if (resource === 'studentRoster') {
    return normalizeSharedStudentRoster(data as SharedStudentRoster | null)
  }
  if (resource === 'studentTimetable') {
    return normalizeSharedStudentTimetable(data as SharedStudentTimetable | null)
  }
  return data
}

function notifyResource(resource: HubResource, data: unknown, cacheKey: string) {
  listeners.get(resource)?.forEach(listener => listener(data, cacheKey))
  if (resource === 'timetableChanges') window.dispatchEvent(new CustomEvent('timetableChanges:updated', { detail: { cacheKey } }))
  if (resource === 'sharedNeis') window.dispatchEvent(new Event('sharedNeis:updated'))
}

export function subscribeHubResource<T>(resource: HubResource, listener: (data: T, cacheKey: string) => void) {
  const wrapped: CacheListener = (data, cacheKey) => listener(data as T, cacheKey)
  const resourceListeners = listeners.get(resource) ?? new Set<CacheListener>()
  resourceListeners.add(wrapped)
  listeners.set(resource, resourceListeners)
  return () => {
    resourceListeners.delete(wrapped)
    if (!resourceListeners.size) listeners.delete(resource)
  }
}

export function peekHubData<T>(key: string): T | undefined {
  return sessionCache.get(key)?.data as T | undefined
}

function restoreHubEntry(key: string, resource: HubResource) {
  if (sessionCache.has(key)) return
  const pending = diskReads.get(key)
  if (pending) return pending
  const generation = cacheGeneration
  const epoch = resourceEpoch.get(resource)
  const read = window.electron.schoolHubCacheGet(key).then(saved => {
    if (!saved || saved.cacheKey !== key || saved.resource !== resource || sessionCache.has(key) ||
        generation !== cacheGeneration || epoch !== resourceEpoch.get(resource)) return
    if (!hasTimetableSupplement(resource, saved.data, saved.revision)) return
    const data = normalizeHubResourceData(resource, saved.data)
    sessionCache.set(key, { resource, data, revision: saved.revision || revisionFromData(data),
      signature: saved.signature || dataSignature(data), loadedAt: saved.loadedAt, fromDisk:true })
    persistentEntryCount = Math.max(persistentEntryCount, sessionCache.size)
  }).catch(() => { /* A missing local copy can be downloaded. */ }).finally(() => {
    if (diskReads.get(key) === read) diskReads.delete(key)
  })
  diskReads.set(key, read)
  return read
}

function persistCacheEntry(cacheKey: string, entry: CacheEntry) {
  void window.electron.schoolHubCacheSet({
    cacheKey,
    resource: entry.resource,
    data: entry.data,
    revision: entry.revision,
    signature: entry.signature,
    loadedAt: entry.loadedAt,
  }).then(saved => {
    if (saved) persistentEntryCount = Math.max(persistentEntryCount, sessionCache.size)
  }).catch(() => undefined)
}

export function clearSchoolHubSessionCache() {
  PULLED_LESSONS_2026.length=0; HELP_CLASS_SCHEDULES.length=0
  cacheGeneration += 1
  quotaRetryAt = 0
  sessionCache.clear()
  resourceFailures.clear()
  inflight.clear()
  manifest = null
  manifestLoadedAt = 0
  manifestInflight = null
  manifestSupported = null
  preloadInflight = null
  resourceEpoch.clear()
  diskReads.clear()
  persistentEntryCount = 0
  backgroundLastChecked.clear()
}

export async function clearSchoolHubPersistentCache() {
  clearSchoolHubSessionCache()
  await window.electron.schoolHubCacheClear()
  persistentEntryCount = 0
}

export function invalidateHubResource(resource: HubResource) {
  for (const [key, entry] of sessionCache) {
    if (entry.resource === resource) sessionCache.delete(key)
  }
  resourceEpoch.set(resource, (resourceEpoch.get(resource) ?? 0) + 1)
  manifest = null
  manifestLoadedAt = 0
  manifestInflight = null
  void window.electron.schoolHubCacheDeleteResource(resource).catch(() => undefined)
}

export function getSchoolHubCacheStatus(resources?: readonly HubResource[]) {
  const entries = [...sessionCache.values()].filter(entry => !resources || resources.includes(entry.resource))
  return {
    count: entries.length,
    oldestAt: entries.length ? Math.min(...entries.map(entry => entry.loadedAt)) : null,
    newestAt: entries.length ? Math.max(...entries.map(entry => entry.loadedAt)) : null,
    resources: [...new Set(entries.map(entry => entry.resource))],
    persistentCount: persistentEntryCount,
  }
}

export function getSchoolHubSourceStatus(resources: readonly HubResource[]) {
  return resources.map(resource => {
    const entries = [...sessionCache.entries()].filter(([, entry]) => entry.resource === resource)
    const checkedAt = entries.length ? Math.min(...entries.map(([, entry]) => entry.checkedAt ?? entry.loadedAt)) : null
    const receivedAt = entries.length ? Math.min(...entries.map(([, entry]) => entry.loadedAt)) : null
    const failedAt = Math.max(0, ...[...resourceFailures.values()].filter(item => item.resource === resource).map(item => item.at))
    const validation = [...resourceFailures.values()].find(item=>item.resource===resource && item.validation)?.validation
    return { resource, checkedAt, receivedAt, failedAt, validation, state: !checkedAt ? 'unavailable' as const : validation || failedAt > checkedAt || Date.now() - checkedAt > BACKGROUND_INTERVAL_MS[resource] ? 'cached' as const : 'fresh' as const }
  })
}

export async function getPersistentSchoolHubCacheStatus() {
  return window.electron.schoolHubCacheStatus()
}

export async function hubRequest<T>(request: Record<string, unknown>): Promise<T> {
  // One identifier per transport attempt; callers retaining an operationId can
  // retry that same operation. Preserve the checklist's existing retry identity.
  const action = String(request.action ?? '')
  const resourceToWrite = MUTATION_RESOURCE[action]
  if (resourceToWrite && action.startsWith('replace')) validateSchoolData(resourceToWrite,request.timetable ?? request)
  const outgoing = MUTATION_RESOURCE[action] && !request.operationId
    ? { ...request, operationId: action === 'addStaffChecklist' && request.requestId ? request.requestId : crypto.randomUUID() }
    : request
  const response = await window.electron.schoolHubRequest(outgoing) as HubResponse<T>
  if (!response?.ok) {
    const message = response?.error || '학교 공유 서비스 요청에 실패했습니다.'
    if ([message, response?.code].includes('MIGRATION_URLFETCH_DAILY_QUOTA')) {
      throw new Error(QUOTA_NOTICE)
    }
    if (response?.code === 'LOCAL_ACTION_BLOCKED') throw new Error(message)
    const action = String(request.action ?? '')
    const needsServerUpdate = [
      'verifyAdmin',
      'verifyExecutive',
      'getExecutiveScheduleBundle',
      'changeExecutivePassword',
      'resetExecutivePassword',
      'listFeatureRequests',
      'addFeatureRequest',
      'updateFeatureRequest',
      'deleteFeatureRequest',
      'getTimetable',
      'replaceTimetable',
      'getStudentTimetable',
      'replaceStudentTimetable',
      'getStaffRoster',
      'replaceStaffRoster',
      'getStudentRoster',
      'replaceStudentRoster',
      'listStaffChecklists',
      'addStaffChecklist',
      'updateStaffChecklist',
      'submitStaffChecklist',
      'deleteStaffChecklist',
      'listCommitteeState',
      'saveCommitteeMembers',
      'addCommitteeEvent',
      'deleteCommitteeEvent',
      'listTimetableChanges',
      'createTimetableChange',
      'respondTimetableChange',
      'applyTimetableChangeForRequester',
      'cancelTimetableChange',
      'getTimetableOverrides',
      'getWidgetAttendanceSummaries',
      'saveTimetableOverride',
      'deactivateTimetableOverride',
      'getNeisSyncStatus',
      'registerNeisSyncDevice',
      'revokeNeisSyncDevice',
      'getNeisSnapshot',
      'replaceNeisSnapshot',
      'getMigrationStatus',
      'getPrivateSchoolMirrorStatus',
      'retryPrivateSchoolMirror',
      'getMigrationInventory',
      'runMigrationReplica',
      'setMigrationReplicaPaused',
      'prepareMigrationReview',
      'confirmMigrationReview',
    ].includes(action)
    if (needsServerUpdate && message.includes('허용되지 않는 요청')) {
      throw new Error('학교 공유 서버 업데이트가 필요합니다. 관리자에게 문의하세요.')
    }
    if (/aborted|timeout|시간 초과/i.test(message)) throw new Error('학교 공유 서비스 응답 시간이 초과되었습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.')
    throw new Error(message)
  }
  const resource = MUTATION_RESOURCE[String(request.action ?? '')]
  if (resource) invalidateHubResource(resource)
  return response.data as T
}

async function refreshSyncManifest(force = false): Promise<SyncManifest | null> {
  if (!force && Date.now() < quotaRetryAt) return null
  if (manifestSupported === false) return null
  if (!force && manifest && Date.now() - manifestLoadedAt < MANIFEST_TTL_MS) return manifest
  if (manifestInflight) return manifestInflight
  const generation = cacheGeneration
  let nextRequest: Promise<SyncManifest | null>
  nextRequest = hubRequest<SyncManifest>({ action: 'getSyncManifest', force })
    .then(next => {
      if (cacheGeneration !== generation || manifestInflight !== nextRequest) return null
      manifest = next
      quotaRetryAt = 0
      manifestLoadedAt = Date.now()
      manifestSupported = true
      return next
    })
    .catch(error => {
      if (cacheGeneration !== generation || manifestInflight !== nextRequest) return null
      if (error instanceof Error && error.message === QUOTA_NOTICE) quotaRetryAt = Date.now() + 5 * 60_000
      manifestLoadedAt = 0
      return null
    })
    .finally(() => {
      if (manifestInflight === nextRequest) manifestInflight = null
    })
  manifestInflight = nextRequest
  return nextRequest
}

async function fetchAndStore<T>(
  cacheKey: string,
  resource: HubResource,
  request: Record<string, unknown>,
  knownRevision = '',
): Promise<T> {
  const existingRequest = inflight.get(cacheKey)
  if (existingRequest) return existingRequest as Promise<T>
  const epoch = resourceEpoch.get(resource) ?? 0
  const generation = cacheGeneration
  let requestPromise: Promise<T>
  requestPromise = hubRequest<T>(request).then(rawData => {
    if (cacheGeneration !== generation || (resourceEpoch.get(resource) ?? 0) !== epoch) throw Error('로그인 또는 자료 버전이 변경되었습니다.')
    if (!hasTimetableSupplement(resource, rawData, knownRevision)) throw Error('시간표 추가 편성 자료를 다시 확인해 주세요.')
    if (rawData == null && sessionCache.get(cacheKey)?.data != null) validateSchoolData(resource,rawData)
    const data = normalizeHubResourceData(resource, rawData) as T
    const revision = knownRevision || revisionFromData(data)
    const signature = revision || dataSignature(data)
    const previous = sessionCache.get(cacheKey)
    const changed = !previous || previous.signature !== signature
    const nextEntry: CacheEntry<T> = {
      resource,
      data,
      revision,
      signature,
      loadedAt: Date.now(),
      checkedAt: Date.now(),
      request,
    }
    resourceFailures.delete(cacheKey)
    sessionCache.set(cacheKey, nextEntry)
    persistCacheEntry(cacheKey, nextEntry)
    if (changed) notifyResource(resource, data, cacheKey)
    return data
  }).catch(error => {
    if (cacheGeneration === generation && (resourceEpoch.get(resource) ?? 0) === epoch) resourceFailures.set(cacheKey, {
      resource, at: Date.now(), validation: error instanceof SchoolDataError ? error.message : undefined,
    })
    throw error
  }).finally(() => {
    if (inflight.get(cacheKey) === requestPromise) inflight.delete(cacheKey)
  })
  inflight.set(cacheKey, requestPromise)
  return requestPromise
}

async function revalidateCachedResource<T>(
  cacheKey: string,
  resource: HubResource,
  request: Record<string, unknown>,
) {
  if (inflight.has(cacheKey)) return
  const entry = sessionCache.get(cacheKey)
  if (!entry) return
  if (resource === 'notices' && await window.electron.canReadStaffViews?.()) {
    if (entry !== sessionCache.get(cacheKey)) return
    if (entry.fromDisk || Date.now() - entry.loadedAt >= BACKGROUND_INTERVAL_MS.notices) {
      entry.fromDisk=false
      await fetchAndStore<T>(cacheKey,resource,{action:'listNotices'}).catch(()=>undefined)
    }
    return
  }
  const nextManifest = await refreshSyncManifest()
  if (entry !== sessionCache.get(cacheKey)) return
  if (!nextManifest && Date.now() < quotaRetryAt) {
    resourceFailures.set(cacheKey, { resource, at: Date.now() })
    return
  }
  const serverRevision = nextManifest?.resources?.[resource] ?? ''
  if (serverRevision && entry.revision === serverRevision) {
    const checkedAt = Date.parse(nextManifest?.generatedAt ?? '') || manifestLoadedAt
    // A version check made before or during a failed download cannot clear it.
    const failure = resourceFailures.get(cacheKey)
    if (failure && checkedAt <= failure.at) return
    entry.checkedAt = Math.max(entry.checkedAt ?? entry.loadedAt, checkedAt)
    if (failure) resourceFailures.delete(cacheKey)
    return
  }
  if (!serverRevision && Date.now() - entry.loadedAt < BACKGROUND_INTERVAL_MS[resource]) return
  try { await fetchAndStore<T>(cacheKey, resource, request, serverRevision) }
  catch { /* 캐시가 있으면 네트워크 오류는 화면을 막지 않는다. */ }
}

async function cachedHubRequest<T>(
  cacheKey: string,
  resource: HubResource,
  request: Record<string, unknown>,
  force = false,
): Promise<T> {
  const generation = cacheGeneration
  await restoreHubEntry(cacheKey, resource)
  if (generation !== cacheGeneration) throw Error('로그인 정보가 변경되었습니다.')
  const cached = sessionCache.get(cacheKey)
  if (cached && !force) {
    cached.request = request
    void revalidateCachedResource<T>(cacheKey, resource, request)
    return cached.data as T
  }
  // A quota failure in the legacy manifest must not gate the direct notice path.
  if (resource === 'notices' && await window.electron.canReadStaffViews?.()) {
    if (generation !== cacheGeneration) throw Error('로그인 정보가 변경되었습니다.')
    return fetchAndStore<T>(cacheKey,resource,{...request,manual:force})
  }
  const epoch = resourceEpoch.get(resource)
  const nextManifest = await refreshSyncManifest(force)
  if (!nextManifest && Date.now() < quotaRetryAt) throw new Error(QUOTA_NOTICE)
  if (generation !== cacheGeneration || epoch !== resourceEpoch.get(resource)) throw Error('로그인 또는 자료 버전이 변경되었습니다.')
  return fetchAndStore<T>(cacheKey, resource, request, nextManifest?.resources?.[resource] ?? '')
}

export function cachedHubAction<T>(
  cacheKey: string,
  resource: HubResource,
  request: Record<string, unknown>,
  force = false,
) {
  return cachedHubRequest<T>(cacheKey, resource, request, force)
}

export const listLinks = (force = false) =>
  cachedHubRequest<SharedLink[]>('links', 'links', { action: 'listLinks' }, force)
export const listNotices = (force = false) =>
  cachedHubRequest<SchoolNotice[]>('notices', 'notices', { action: 'listNotices' }, force)
export const verifyAdmin = (adminPassword: string) =>
  hubRequest<{ verified: boolean }>({ action: 'verifyAdmin', adminPassword })

export type ExecutiveRole = 'principal' | 'vicePrincipal'
export interface ExecutiveSession {
  verified: boolean
  role: ExecutiveRole
  roleLabel: string
  accessToken: string
  expiresAt: string
}
export interface ExecutiveScheduleBundle {
  viewerName: string
  role: ExecutiveRole
  timetable: SchoolTimetable | null
  timetableChanges: import('./timetableChanges').TimetableChangeRequest[]
  timetableOverrides: DailyTimetableOverride[]
  fetchedAt: string
}

export type WidgetAttendanceState = 'complete' | 'partial' | 'pending'
export interface WidgetAttendanceEntry {
  className: string
  number: string
  name: string
  remark: string
}
export interface WidgetAttendanceSummary {
  date: string
  period: number
  state: WidgetAttendanceState
  flaggedCount: number
  enrolledCount: number
  courseNames: string[]
  classrooms: string[]
  classStatus: Array<{ className: string; complete: boolean }>
  entries: WidgetAttendanceEntry[]
  mismatchCount: number
  sourceDate: string
  checkedAt: string
  rosterBasis: 'course-enrollment'
  changeType?: 'pulled' | 'exchange' | 'substitution' | 'override' | ''
  originalLabel?: string
  requiresReview?: boolean
}
export interface WidgetAttendanceBundle {
  attendanceSummaries: WidgetAttendanceSummary[]
  fetchedAt: string
}
export const verifyExecutive = (viewerName: string, password: string) =>
  hubRequest<ExecutiveSession>({ action: 'verifyExecutive', viewerName, password })
export const getExecutiveScheduleBundle = (viewerName: string, accessToken: string) =>
  hubRequest<ExecutiveScheduleBundle>({ action: 'getExecutiveScheduleBundle', viewerName, accessToken })
export const changeExecutivePassword = (viewerName: string, accessToken: string, currentPassword: string, newPassword: string) =>
  hubRequest<{ changed: boolean }>({ action: 'changeExecutivePassword', viewerName, accessToken, currentPassword, newPassword })
export const resetExecutivePassword = (viewerName: string, adminPassword: string) =>
  hubRequest<{ reset: boolean; role: ExecutiveRole }>({ action: 'resetExecutivePassword', viewerName, adminPassword })

export const getWidgetAttendanceSummaries = (
  viewerName: string,
  date: string,
  attendancePulledLessons: Array<Record<string, unknown>>,
  attendanceContextVersion: string,
  force = false,
) => hubRequest<WidgetAttendanceBundle>({
  action: 'getWidgetAttendanceSummaries',
  viewerName,
  date,
  attendancePulledLessons,
  attendanceContextVersion,
  force,
})
export const listFeatureRequests = (force = false) =>
  cachedHubRequest<FeatureRequest[]>('featureRequests', 'featureRequests', { action: 'listFeatureRequests' }, force)
export const getSchoolTimetable = (force = false) =>
  cachedHubRequest<SchoolTimetable | null>('timetable', 'timetable', { action: 'getTimetable' }, force)
export const replaceSchoolTimetable = (
  timetable: ParsedTimetable,
  adminPassword: string,
  uploadedBy: string,
) => hubRequest<{ version: number; uploadedAt: string }>({
  action: 'replaceTimetable',
  timetable,
  adminPassword,
  uploadedBy,
})

export const getTimetableOverrides = (includeInactive = false, force = false) =>
  cachedHubRequest<DailyTimetableOverride[]>(`timetableOverrides:${includeInactive ? 'all' : 'active'}`, 'timetableOverrides', {
    action: 'getTimetableOverrides', includeInactive,
  }, force)

export const saveTimetableOverride = (override: Partial<DailyTimetableOverride>, adminPassword: string, updatedBy: string) =>
  hubRequest<DailyTimetableOverride>({ action: 'saveTimetableOverride', override, adminPassword, updatedBy })

export const deactivateTimetableOverride = (id: string, adminPassword: string, updatedBy: string) =>
  hubRequest<{ updatedAt: string }>({ action: 'deactivateTimetableOverride', id, adminPassword, updatedBy })

export const getSharedStudentTimetable = (force = false) =>
  cachedHubRequest<SharedStudentTimetable | null>('studentTimetable', 'studentTimetable', { action: 'getStudentTimetable' }, force)

export const replaceSharedStudentTimetable = (
  timetable: SharedStudentTimetableUpload,
  adminPassword: string,
  uploadedBy: string,
) => hubRequest<{ version: number; uploadedAt: string }>({
  action: 'replaceStudentTimetable',
  timetable: {
    ...timetable,
    students: timetable.students.map(personal => {
      const parts = studentIdParts(personal.student.studentId)
      return {
        ...personal,
        student: {
          ...personal.student,
          studentId: parts.studentId,
          grade: parts.grade || personal.student.grade,
          className: parts.className || personal.student.className,
          classLabel: parts.grade && parts.className
            ? `${parts.grade}-${parts.className}`
            : personal.student.classLabel,
          number: parts.number || personal.student.number,
        },
      }
    }),
  },
  adminPassword,
  uploadedBy,
})

export const getSharedStaffRoster = (force = false) =>
  cachedHubRequest<SharedStaffRoster | null>('staffRoster', 'staffRoster', { action: 'getStaffRoster' }, force)

export const replaceSharedStaffRoster = (
  members: StaffMember[],
  adminPassword: string,
  uploadedBy: string,
  sourceFileName = '',
) => hubRequest<{ version: number; uploadedAt: string }>({
  action: 'replaceStaffRoster',
  members,
  adminPassword,
  uploadedBy,
  sourceFileName,
})

export const getSharedStudentRoster = (force = false) =>
  cachedHubRequest<SharedStudentRoster | null>('studentRoster', 'studentRoster', { action: 'getStudentRoster' }, force)

export const replaceSharedStudentRoster = (
  students: StudentRosterEntry[],
  adminPassword: string,
  uploadedBy: string,
  sourceFileName = '',
  history?: {rosterVersion:number;attendanceLinks:Record<string,string>},
) => hubRequest<{ version: number; uploadedAt: string }>({
  action: 'replaceStudentRoster',
  ...history,
  students: students.map(normalizeStudentRosterEntry),
  adminPassword,
  uploadedBy,
  sourceFileName,
})

export const listStaffChecklists = (viewerName: string, adminPassword = '', force = false) =>
  cachedHubRequest<StaffChecklist[]>(`staffChecklists:${viewerName}:${adminPassword ? 'admin' : 'user'}`, 'staffChecklists', {
    action: 'listStaffChecklists',
    viewerName,
    adminPassword,
  }, force)

const notifyStaffChecklistUpdated = <T>(result: T) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('staffChecklists:updated'))
  return result
}

export const addStaffChecklist = (input: {
  requestId: string
  title: string
  description: string
  startDate: string
  deadline: string
  scheduledDate: string
  startTime: string
  endTime: string
  timeInputMode: 'time' | 'period'
  startPeriod: number
  endPeriod: number
  priority: StaffChecklist['priority']
  status: StaffChecklist['status']
  linkUrl: string
  creatorName: string
  items: string[]
  targetNames: string[]
  departmentNames: string[]
}) => hubRequest<{ id: string }>({ action: 'addStaffChecklist', ...input }).then(notifyStaffChecklistUpdated)

export const updateStaffChecklist = (input: {
  checklistId: string
  viewerName: string
  adminPassword?: string
  title: string
  description: string
  startDate: string
  deadline: string
  scheduledDate: string
  startTime: string
  endTime: string
  timeInputMode: 'time' | 'period'
  startPeriod: number
  endPeriod: number
  priority: StaffChecklist['priority']
  status: StaffChecklist['status']
  linkUrl: string
  items: string[]
  targetNames: string[]
  departmentNames: string[]
}) => hubRequest<{ updatedAt: string }>({ action: 'updateStaffChecklist', ...input }).then(notifyStaffChecklistUpdated)

export const submitStaffChecklist = (
  checklistId: string,
  teacherName: string,
  checkedItemIds: string[],
  memo: string,
) => hubRequest<{ updatedAt: string }>({
  action: 'submitStaffChecklist',
  checklistId,
  teacherName,
  checkedItemIds,
  memo,
}).then(notifyStaffChecklistUpdated)

export const deleteStaffChecklist = (
  checklistId: string,
  viewerName: string,
  adminPassword = '',
) => hubRequest<void>({
  action: 'deleteStaffChecklist',
  checklistId,
  viewerName,
  adminPassword,
}).then(notifyStaffChecklistUpdated)

export const listCommitteeState = (force = false) =>
  cachedHubRequest<CommitteeState>('committees', 'committees', { action: 'listCommitteeState' }, force)

export const saveCommitteeMembers = (
  committeeId: string,
  committeeName: string,
  members: CommitteeMember[],
  updatedBy: string,
) => hubRequest<{ updatedAt: string }>({
  action: 'saveCommitteeMembers',
  committeeId,
  committeeName,
  members,
  updatedBy,
})

export const addCommitteeEvent = (
  input: {
    committeeId: string
    committeeName: string
    title: string
    date: string
    startTime: string
    endTime: string
    location: string
    agenda: string
    memberNames: string[]
    createdBy: string
  },
) => hubRequest<CommitteeEvent>({
  action: 'addCommitteeEvent',
  ...input,
})

export const deleteCommitteeEvent = (id: string) => hubRequest<void>({
  action: 'deleteCommitteeEvent',
  id,
})

export function preloadSchoolHubCache(viewerName = '') {
  if (preloadInflight) return preloadInflight
  let nextPreload: Promise<void>
  nextPreload = (async () => {
    const requests: Array<Promise<unknown>> = [
      listLinks(),
      listNotices(),
      listFeatureRequests(),
      getSchoolTimetable(),
      getSharedStudentTimetable(),
      getSharedStaffRoster(),
      getSharedStudentRoster(),
      listCommitteeState(),
      cachedHubAction('sharedNeis', 'sharedNeis', { action: 'getNeisSnapshot' }),
      getTimetableOverrides(),
    ]
    if (viewerName.trim()) {
      const name = viewerName.trim()
      requests.push(
        listStaffChecklists(name),
        cachedHubAction(`timetableChanges:${name}:::user`, 'timetableChanges', {
          action: 'listTimetableChanges', viewerName: name, fromDate: '', toDate: '', includeSchool: false,
        }),
      )
    }
    await Promise.allSettled(requests)
  })().finally(() => {
    if (preloadInflight === nextPreload) preloadInflight = null
  })
  preloadInflight = nextPreload
  return nextPreload
}

// Only restore the existing encrypted cache. Do not start a school-wide request
// while the widget is checking the smaller personal view.
export async function restoreWidgetScheduleCache(changeKey: string) {
  await Promise.all([
    restoreHubEntry('timetable', 'timetable'),
    restoreHubEntry(changeKey, 'timetableChanges'),
    restoreHubEntry('timetableOverrides:active', 'timetableOverrides'),
  ])
}

export function widgetScheduleStatus(changeKey: string) {
  const keys = ['timetable', changeKey, 'timetableOverrides:active']
  const entries = keys.map(key => sessionCache.get(key))
  const checkedAt = Math.min(...entries.map(entry => entry?.checkedAt ?? entry?.loadedAt ?? 0))
  const saved = entries.some((entry, i) => !entry?.checkedAt ||
    (resourceFailures.get(keys[i])?.at ?? 0) > entry.checkedAt ||
    Date.now() - entry.checkedAt > BACKGROUND_INTERVAL_MS[entry.resource])
  return { checkedAt, saved }
}

// Widget reads normally return the local copy immediately. On a scheduled tick
// finish changed downloads first so the same tick displays them.
export async function revalidateWidgetCache() {
  const generation = cacheGeneration
  const keys: HubResource[] = ['timetable', 'timetableChanges', 'sharedNeis', 'staffChecklists', 'committees', 'timetableOverrides']
  await refreshSyncManifest()
  if (generation !== cacheGeneration) return
  await Promise.allSettled([...sessionCache.entries()]
    .filter(([, entry]) => entry.request && keys.includes(entry.resource))
    .map(([key, entry]) => inflight.get(key) ?? revalidateCachedResource(key, entry.resource, entry.request!)))
}

async function runSchoolHubBackgroundSync(viewerName: string) {
  if (backgroundSyncRunning) return
  backgroundSyncRunning = true
  const generation = cacheGeneration
  try {
    await refreshSyncManifest()
    const now = Date.now()
    for (const resource of Object.keys(BACKGROUND_INTERVAL_MS) as HubResource[]) {
      if (generation !== cacheGeneration) return
      const lastChecked = backgroundLastChecked.get(resource) ?? 0
      if (now - lastChecked < BACKGROUND_INTERVAL_MS[resource]) continue
      backgroundLastChecked.set(resource, now)
      const matching = [...sessionCache.entries()].filter(([, entry]) => entry.resource === resource && entry.request)
      await Promise.allSettled(matching.map(([cacheKey, entry]) =>
        revalidateCachedResource(cacheKey, resource, entry.request!),
      ))
    }
    if (generation === cacheGeneration && viewerName.trim()) void preloadSchoolHubCache(viewerName.trim())
  } finally {
    backgroundSyncRunning = false
  }
}

export function startSchoolHubBackgroundSync(viewerName: string) {
  if (backgroundSyncTimer !== null) window.clearInterval(backgroundSyncTimer)
  void preloadSchoolHubCache(viewerName)
  const off = window.preview.onSync(() => void runSchoolHubBackgroundSync(viewerName))
  return () => {
    off()
    backgroundSyncTimer = null
    backgroundSyncRunning = false
  }
}

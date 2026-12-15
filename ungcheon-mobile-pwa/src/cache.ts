import type { DashboardPayload } from './types'
import { withoutAttendanceDetails } from './attendanceSummary'

const LEGACY_DB_NAME = 'ungcheon-mobile-read-cache-v1'
const DB_NAME = 'ungcheon-mobile-read-cache-v2'
const STORE = 'snapshots'
const CACHE_TIMEOUT_MS = 1_500
let legacyCleanup: Promise<void> | null = null
const userGenerations = new Map<string, number>()

function deleteLegacyCache() {
  if (!legacyCleanup) legacyCleanup = new Promise(resolve => {
    const timeout = setTimeout(resolve, CACHE_TIMEOUT_MS)
    const finish = () => { clearTimeout(timeout); resolve() }
    try {
      const request = indexedDB.deleteDatabase(LEGACY_DB_NAME)
      request.onsuccess = request.onerror = request.onblocked = finish
    } catch { finish() }
  })
  return legacyCleanup
}

async function openDb() {
  // v1 and v2 are separate databases. A blocked v1 deletion must not delay today's v2 read.
  void deleteLegacyCache()
  return new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false
    const fail = () => { if (!settled) { settled = true; clearTimeout(timeout); reject(new Error('기기 저장소를 열 수 없습니다.')) } }
    const timeout = setTimeout(fail, CACHE_TIMEOUT_MS)
    try {
      const request = indexedDB.open(DB_NAME, 2)
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE)
          return
        }
        // Upgrade every account and date range in one transaction, including signed-out accounts.
        const records = request.transaction!.objectStore(STORE).openCursor()
        records.onsuccess = () => {
          const cursor = records.result
          if (!cursor) return
          const payload = cursor.value as DashboardPayload
          if (payload?.bundle?.attendanceSummaries?.length) cursor.update(withoutAttendanceDetails(payload))
          cursor.continue()
        }
      }
      request.onsuccess = () => {
        if (settled) { request.result.close(); return }
        request.result.onversionchange = () => request.result.close()
        settled = true; clearTimeout(timeout); resolve(request.result)
      }
      request.onerror = request.onblocked = fail
    } catch { fail() }
  })
}

export async function upgradeDashboardCache() {
  try { (await openDb()).close() } catch { /* Cached data is optional. A later open retries the migration. */ }
}

const pendingKey=(key:string)=>'ungcheon.cache.wipe.'+key
function pending(key:string){try{return localStorage.getItem(pendingKey(key))==='1'}catch{return false}}
async function cleanupPending(db:IDBDatabase,key:string){
  if(!pending(key)) return
  await transact(db,'readwrite',store=>store.delete(IDBKeyRange.bound(key,key+'\uffff')))
  try{localStorage.removeItem(pendingKey(key))}catch{}
}

async function userKey(name: string) {
  const bytes = new TextEncoder().encode(`ungcheon-mobile:${name.trim()}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

// The daily, weekly, personal and fortnight views start together. Share the
// connection and pending wipe, never the payload or a later login's connection.
async function startRead(name: string) {
  const db = await openDb()
  try {
    const key = await userKey(name)
    await cleanupPending(db, key)
    return { db, key }
  } catch (error) { db.close(); throw error }
}
const readers = new Map<string, { generation: number; count: number; ready: ReturnType<typeof startRead> }>()

export async function readUserCache(name: string, scope = ''): Promise<DashboardPayload | null> {
  const owner = name.trim()
  const generation = userGenerations.get(owner) ?? 0
  const current = () => generation === (userGenerations.get(owner) ?? 0)
  let group = readers.get(owner)
  if (!group || group.generation !== generation) {
    group = { generation, count: 0, ready: startRead(owner) }
    readers.set(owner, group)
  }
  group.count++
  let connection: IDBDatabase | undefined
  try {
    const { db, key } = await group.ready
    connection = db
    if (!current()) return null
    const value = await transact<DashboardPayload | undefined>(db, 'readonly', store => store.get(scope ? key + ':' + scope : key))
    return current() ? value ?? null : null
  } catch { return null } finally {
    if (--group.count === 0) {
      if (readers.get(owner) === group) readers.delete(owner)
      connection?.close()
    }
  }
}

function transact<T>(db: IDBDatabase, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode)
    const timeout = setTimeout(() => {
      try { transaction.abort() } catch { /* 이미 종료된 트랜잭션도 시간초과로 정리한다. */ }
      reject(new Error('기기 저장소 응답이 지연됩니다.'))
    }, CACHE_TIMEOUT_MS)
    try {
      const request = operation(transaction.objectStore(STORE))
      transaction.oncomplete = () => { clearTimeout(timeout); resolve(request.result) }
      transaction.onerror = transaction.onabort = () => { clearTimeout(timeout); reject(transaction.error ?? new Error('기기 저장소 작업에 실패했습니다.')) }
    } catch (error) { clearTimeout(timeout); reject(error) }
  })
}

export async function writeUserCache(name: string, payload: DashboardPayload, scope = '') {
  const normalizedName = name.trim()
  const generation = userGenerations.get(normalizedName) ?? 0
  const db = await openDb()
  try {
    const key = await userKey(normalizedName)
    await cleanupPending(db,key)
    // 로그아웃 이후 뒤늦게 열린 저장 작업이 개인정보 캐시를 되살리지 않는다.
    if (generation !== (userGenerations.get(normalizedName) ?? 0)) return
    await transact(db, 'readwrite', store => store.put(withoutAttendanceDetails(payload), scope ? key + ':' + scope : key))
  } finally { db.close() }
}

export async function deleteUserCache(name: string) {
  const normalizedName = name.trim()
  userGenerations.set(normalizedName, (userGenerations.get(normalizedName) ?? 0) + 1)
  let db: IDBDatabase | undefined
  try {
    const key = await userKey(normalizedName)
    try{localStorage.setItem(pendingKey(key),'1')}catch{}
    db = await openDb()
    await transact(db, 'readwrite', store => store.delete(IDBKeyRange.bound(key, key + '\uffff')))
    try{localStorage.removeItem(pendingKey(key))}catch{}
  } catch { /* 로그아웃은 저장소를 쓸 수 없는 환경에서도 계속한다. */ }
  finally { db?.close() }
}

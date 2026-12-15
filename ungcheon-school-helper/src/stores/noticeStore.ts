import { create } from 'zustand'
import { noticeKey, type Reads } from '../workCenter/types'
import { hubRequest, listNotices, subscribeHubResource, type SchoolNotice } from '../services/schoolHub'
import { SPECIAL_TIMETABLE_NOTICE } from '../services/specialTimetableDays'

export interface Notice {
  id: number
  title: string
  body: string
  date?: string                              // 'YYYY-MM-DD' 작성일
  level?: 'info' | 'important' | 'urgent'    // 강조 색상
  expiresAt?: string                         // 'YYYY-MM-DD' (포함) — 이 날짜까지만 자동 팝업
}

// ─── LocalStorage 키 (사용자별 읽음/스누즈 기억) ──────────────────────
let ownerKey = ''
let revision = 0
const LS_SNOOZE_UNTIL = 'swh.notice.snoozeUntil'  // '오늘 하루 보지 않기' — 이 날짜(오늘)면 자동 팝업 차단
const LS_SPECIAL_TIMETABLE_READ = 'swh.notice.special.20260811.read'

function todayStr(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// expiresAt(포함)이 지나면 자동 팝업 대상에서 제외
function isExpired(n: Notice): boolean {
  if (!n.expiresAt) return false
  return todayStr() > n.expiresAt
}

function localReads(): Reads {
  try { return JSON.parse(localStorage.getItem(ownerKey) || '{}') || {} } catch {return {}}
}

export function syncNoticeReads(reads:Reads) {
  if (!ownerKey) return
  revision++
  try {
    localStorage.setItem(ownerKey, JSON.stringify(reads))
    localStorage.setItem(ownerKey+'.at',String(Date.now()))
  } catch { /* in-memory */ }
  useNoticeStore.setState({reads})
}

// The widget and main window typically start together. Only the first one
// needs to read the account ledger. Opening Work Center always reads it live.
async function refreshReadState(generation:number, start:number) {
  const refresh=async()=>{
    if (!ownerKey || generation!==noticeGeneration || start!==revision) return
    try {
      const age=Date.now()-Number(localStorage.getItem(ownerKey+'.at'))
      if(age>=0 && age<60000) {
        useNoticeStore.setState({reads:localReads()})
        return
      }
    } catch { /* storage unavailable */ }
    const result=await hubRequest<{reads:Reads}>({action:'getNoticeReads'}).catch(()=>null)
    if(result && generation===noticeGeneration && start===revision)syncNoticeReads(result.reads)
  }
  if (typeof navigator!=='undefined' && navigator.locks) return navigator.locks.request(ownerKey,refresh)
  return refresh()
}

let writing=Promise.resolve()
function viewed(id:number|null) {
  const state=useNoticeStore.getState()
  const item=state.notices.find(n=>n.id===id)
  if (!item || item.id<=0 || !ownerKey) return
  const key=noticeKey(item)
  if(state.reads[key])return
  const generation=noticeGeneration
  syncNoticeReads({...state.reads,[key]:new Date().toISOString()})
  writing=writing.then(async()=>{
    if(generation!==noticeGeneration)return
    try {
      const result=await hubRequest<{reads:Reads}>({action:'setNoticeRead',key,read:true})
      if(generation===noticeGeneration)syncNoticeReads(result.reads)
    } catch {
      if(generation===noticeGeneration) {
        const reads={...useNoticeStore.getState().reads}
        delete reads[key]
        syncNoticeReads(reads)
      }
    }
  })
}

// 원격 JSON(임의 형태)을 안전한 Notice[]로 정규화
function sanitize(raw: unknown): Notice[] {
  if (!Array.isArray(raw)) return []
  const out: Notice[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const id = Number(o.id)
    if (!Number.isFinite(id)) continue
    const title = String(o.title ?? '').trim()
    const body = String(o.body ?? '').trim()
    if (!title) continue
    const level = o.level === 'important' || o.level === 'urgent' ? o.level : 'info'
    out.push({
      id,
      title,
      body,
      level,
      date: typeof o.date === 'string' ? o.date : undefined,
      expiresAt: typeof o.expiresAt === 'string' ? o.expiresAt : undefined,
    })
  }
  // 최신(큰 ID) 우선 정렬
  return out.sort((a, b) => b.id - a.id)
}

interface NoticeState {
  notices: Notice[]          // 최신순 정렬
  loaded: boolean
  open: boolean              // 모달 표시 여부
  activeId: number | null    // 모달에서 보고 있는 공지 ID
  reads: Reads

  fetchNotices: () => Promise<void>
  openCenter: () => void          // 탭 클릭 → 최신 공지 표시
  openNotice: (id: number) => void
  close: (snoozeToday?: boolean) => void
}

let noticeGeneration=0
export function watchSchoolNotices(name:string) {
  ownerKey = 'swh.reads.'+noticeKey({id:0,title:name,body:''})
  useNoticeStore.setState({reads:localReads()})
  const changed=(e:StorageEvent)=>{
    if(e.key===ownerKey){revision++;useNoticeStore.setState({reads:localReads()})}
  }
  window.addEventListener('storage',changed)
  const unsubscribe=subscribeHubResource<SchoolNotice[]>('notices',items=>{
    useNoticeStore.setState({notices:sanitize([...items,SPECIAL_TIMETABLE_NOTICE]),loaded:true})
  })
  void useNoticeStore.getState().fetchNotices()
  return ()=>{
    noticeGeneration++
    window.removeEventListener('storage',changed)
    ownerKey=''
    unsubscribe()
    useNoticeStore.setState({reads:{},notices:[],loaded:false,open:false,activeId:null})
  }
}

export const useNoticeStore = create<NoticeState>((set, get) => ({
  notices: [],
  loaded: false,
  open: false,
  activeId: null,
  reads: {},

  // 진입 시 자동 확인(On-Load Verification)
  fetchNotices: async () => {
    const generation=noticeGeneration
    try {
      const start=revision
      const raw = await listNotices()
      if (generation!==noticeGeneration) return
      const notices = sanitize([...(Array.isArray(raw) ? raw : []), SPECIAL_TIMETABLE_NOTICE])
      set({ notices, loaded: true })
      if (raw.length) await refreshReadState(generation,start)
      if (generation!==noticeGeneration || get().open) return

      // '오늘 하루 보지 않기' 토큰이 오늘이면 자동 팝업 차단
      let snoozeUntil: string | null = null
      try { snoozeUntil = localStorage.getItem(LS_SNOOZE_UNTIL+ownerKey) } catch { /* ignore */ }
      if (snoozeUntil === todayStr()) return

      // 특별 시간표 안내는 원격 공지 연번과 별도로 한 번 반드시 보여 줍니다.
      let specialRead = false
      try { specialRead = localStorage.getItem(LS_SPECIAL_TIMETABLE_READ+ownerKey) === 'true' } catch { /* ignore */ }
      if (!specialRead && !isExpired(SPECIAL_TIMETABLE_NOTICE)) {
        set({ open: true, activeId: SPECIAL_TIMETABLE_NOTICE.id })
        return
      }

      // 가장 최근 공지만 자동으로 열고 이전 공지는 개별 확인합니다.
      const active = notices.filter(n => n.id > 0 && !isExpired(n))[0]  // notices는 최신순
      if (active && !get().reads[noticeKey(active)]) {
        set({ open: true, activeId: active.id })
      }
    } catch {
      if (generation===noticeGeneration) set({ loaded: true })
    }
  },

  openCenter: () => {
    const latest = get().notices.find(n=>!isExpired(n) && !get().reads[noticeKey(n)]) || get().notices[0]
    set({ open: true, activeId: latest ? latest.id : null })
  },

  openNotice: (id) => {
    if(get().open)viewed(get().activeId)
    set({open:true,activeId:id})
  },
  close: (snoozeToday = false) => {
    viewed(get().activeId)
    try {
      if (get().activeId === SPECIAL_TIMETABLE_NOTICE.id) localStorage.setItem(LS_SPECIAL_TIMETABLE_READ+ownerKey, 'true')
      if (snoozeToday) localStorage.setItem(LS_SNOOZE_UNTIL+ownerKey, todayStr())
    } catch { /* ignore */ }
    set({ open: false, activeId: null })
  },
}))

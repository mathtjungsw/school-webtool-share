import { useTimetableCopy } from '../services/useTimetableCopy'
import { unmatchedTeachers, validateSchoolData } from '../services/schoolDataValidation'
import ExchangeWeekPicker from '../components/timetable/ExchangeWeekPicker'
import { buildExchangeWeek, exchangeCandidates, exchangeBlockReason } from '../services/datedExchange'
import { weekDates } from '../services/teacherTimetableCalendar'
import { PULLED_LESSONS_2026 } from '../data/pulledLessons2026'
import { useChangeFocus } from '../services/taskNavigation'
import SchoolDataStatus from '../components/SchoolDataStatus'
import { schoolDate } from '../services/schoolDate'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle, ArrowLeftRight, CheckCircle2, FileSpreadsheet,
  CalendarRange, ClipboardList, LockKeyhole, RefreshCw, Search, ShieldCheck, Upload, UserCog, UserRoundSearch, Users, X,
} from 'lucide-react'
import clsx from 'clsx'
import { useAdminStore } from '../stores/adminStore'
import { useAppStore } from '../stores/appStore'
import { useAuthStore } from '../stores/authStore'
import TeacherSchedulePreview from '../components/timetable/TeacherSchedulePreview'
import TeacherTimetableWorkspace from '../components/timetable/TeacherTimetableWorkspace'
import TimetablePlanEditor from '../components/timetable/TimetablePlanEditor'
import { getSchoolTimetable, getSharedStaffRoster, getTimetableOverrides, replaceSchoolTimetable } from '../services/schoolHub'
import type { DailyTimetableOverride } from '../services/timetableOverrides'
import { operatingSchoolTimetable } from '../services/schoolTimetable'
import { localDateKey } from '../services/specialTimetableDays'
import TimetableOverrideManager from '../components/timetable/TimetableOverrideManager'
import {
  chooseAndParseTimetable,
  findCommonFreeSlots,
  findSwapCandidates,
  PERIODS_PER_DAY,
  slotLabel,
  TIMETABLE_DAYS,
  type SchoolTimetable,
} from '../services/schoolTimetable'
import {
  buildPlanEntry,
  createEmptyPlanDraft,
  findSubstitutionCandidates,
  loadTimetablePlanDraft,
  rankSubstitutionCandidates,
  saveTimetablePlanDraft,
  simulateExchange,
  simulateSubstitution,
  slotDay,
  type TimetablePlanDraft,
} from '../services/timetablePlan'
import {
  printTimetablePlan,
} from '../services/timetablePlanDocument'
import { applyTimetableChangeForRequester, cancelTimetableChange, createTimetableChange, listTimetableChanges, timetableChangesKey, timetableChangeSummary, type TimetableChangeRequest } from '../services/timetableChanges'
import type { TimetablePlanEntry } from '../services/timetablePlan'

type ViewMode = 'exchange' | 'substitution' | 'common_free' | 'teacher_schedule' | 'manager_schedule' | 'daily_overrides' | 'plan'
type PreviewSelection = {
  mode: 'exchange' | 'substitution'
  teacherIndex: number
  partnerSlotIndex: number
}

const loadActiveOverrides = (force: boolean) => getTimetableOverrides(false, force)
const noChanges: TimetableChangeRequest[] = []
const noOverrides: DailyTimetableOverride[] = []

function useExchangeWeek(viewer: string, monday: string, enabled: boolean) {
  const friday = useMemo(() => weekDates(monday)[4], [monday])
  const read = useCallback((force: boolean) => listTimetableChanges(viewer, monday, friday, true, force), [viewer, monday, friday])
  return useTimetableCopy('timetableChanges', enabled && viewer ? timetableChangesKey(viewer, monday, friday, true) : null, read)
}

export default function TimetableSwapPage() {
  const config = useAppStore(state => state.config)
  const loggedInTeacherName = useAuthStore(state => state.teacherName)
  const isAdmin = useAdminStore(state => state.isAdmin)
  const adminPassword = useAdminStore(state => state.adminPassword)
  const configured = Boolean(config.schoolHubUrl)
  const viewer = loggedInTeacherName.trim() || config.teacherName?.trim() || ''
  const tableCopy = useTimetableCopy('timetable', configured && viewer ? 'timetable' : null, getSchoolTimetable)
  const overrideCopy = useTimetableCopy('timetableOverrides', configured && viewer ? 'timetableOverrides:active' : null, loadActiveOverrides)
  const rawTimetable = tableCopy.data ?? null
  const timetableOverrides = overrideCopy.data ?? noOverrides
  const today = localDateKey()
  const operatingTable = useMemo(() => operatingSchoolTimetable(rawTimetable, today), [rawTimetable, today])
  const [chosenTeacher, setChosenTeacher] = useState('')
  const teacherIndex = Math.max(0, rawTimetable?.teachers.findIndex(t => t.name === (chosenTeacher || viewer)) ?? -1)
  const [selection, setSelection] = useState<{teacher: string; slot: number; value: string} | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('exchange')
  const changeFocus = useChangeFocus()
  useEffect(() => { if (changeFocus) setViewMode('plan') }, [changeFocus])
  const [freeTeacherNames, setFreeTeacherNames] = useState<string[] | null>(null)
  const commonFreeTeacherIndexes = useMemo(() => (freeTeacherNames ?? [viewer]).map(name =>
    rawTimetable?.teachers.findIndex(t => t.name === name) ?? -1).filter(index => index >= 0), [freeTeacherNames, viewer, rawTimetable])
  const missingFreeTeacher = Boolean(freeTeacherNames && commonFreeTeacherIndexes.length !== freeTeacherNames.length)
  const setCommonFreeTeacherIndexes = (indices: number[]) => setFreeTeacherNames(indices.map(index => rawTimetable!.teachers[index].name))
  const [previewChoice, choosePreview] = useState<{mode: PreviewSelection['mode']; teacher: string; partnerSlotIndex: number; value: string} | null>(null)
  const previewRegionRef = useRef<HTMLDivElement>(null)
  const [planDraft, setPlanDraft] = useState<TimetablePlanDraft>(() => createEmptyPlanDraft(config.teacherName))
  const [planLoaded, setPlanLoaded] = useState(false)
  const readPersonal = useCallback((force: boolean) => listTimetableChanges(viewer, '', '', false, force), [viewer])
  const personal = useTimetableCopy('timetableChanges', configured && viewer ? timetableChangesKey(viewer) : null, readPersonal)
  const changeRequests = personal.data ?? noChanges
  const loadChangeRequests = personal.refresh
  const rosterCopy = useTimetableCopy('staffRoster', configured && viewer ? 'staffRoster' : null, getSharedStaffRoster)
  const staffRoster = rosterCopy.data ?? null
  const [ownWeek,setOwnWeek] = useState(() => weekDates(today)[0])
  const [otherWeek,setOtherWeek] = useState(() => weekDates(today)[0])
  const [partnerName,setPartnerName] = useState('')
  const partnerIndex = rawTimetable?.teachers.findIndex(t => t.name === partnerName) ?? -1
  const partnerFilter = partnerIndex >= 0 && partnerIndex !== teacherIndex ? String(partnerIndex) : ''
  const [departureWeek,setDepartureWeek] = useState(false)
  const exchange = viewMode === 'exchange' && configured
  const weekly = configured && (exchange || viewMode === 'substitution' || viewMode === 'common_free')
  const ownChanges = useExchangeWeek(viewer, ownWeek, weekly)
  const otherChanges = useExchangeWeek(viewer, otherWeek, exchange && ownWeek !== otherWeek)
  const confirmed = useMemo(() => [...new Map([...(ownChanges.data ?? []), ...(otherChanges.data ?? []),
    ...changeRequests.filter(item => item.status === 'pending')].map(item => [item.id, item])).values()],
    [ownChanges.data, otherChanges.data, changeRequests])
  const weekReady = ownChanges.data !== undefined && (!exchange || ownWeek === otherWeek || otherChanges.data !== undefined)
    && overrideCopy.data !== undefined && personal.data !== undefined
  const exchangeReady = exchange && weekReady
  const weekError = ownChanges.error || otherChanges.error || overrideCopy.error || personal.error
  const left = useMemo(() => weekly && rawTimetable
    ? buildExchangeWeek(rawTimetable,ownWeek,confirmed,PULLED_LESSONS_2026,timetableOverrides) : null,[weekly,rawTimetable,ownWeek,confirmed,timetableOverrides])
  const right = useMemo(() => !exchange ? null : left && ownWeek===otherWeek ? left : left && rawTimetable
    ? buildExchangeWeek(rawTimetable,otherWeek,confirmed,PULLED_LESSONS_2026,timetableOverrides) : null,[exchange,left,ownWeek,otherWeek,rawTimetable,confirmed,timetableOverrides])
  const timetable = weekly ? left : operatingTable
  const teacher = timetable?.teachers[teacherIndex]
  const selectedSlot = teacher && selection && teacher.name === selection.teacher &&
    teacher.slots[selection.slot]?.value === selection.value ? selection.slot : null
  const setSelectedSlot = (slot: number | null) => setSelection(slot !== null && teacher
    ? {teacher:teacher.name, slot, value:teacher.slots[slot].value} : null)
  const partnerTable = viewMode === 'exchange' ? right : timetable
  const previewIndex = previewChoice ? partnerTable?.teachers.findIndex(t => t.name === previewChoice.teacher) ?? -1 : -1
  const preview = useMemo(() => previewChoice && selectedSlot !== null && previewIndex >= 0 &&
    partnerTable?.teachers[previewIndex].slots[previewChoice.partnerSlotIndex]?.value === previewChoice.value
    ? {mode:previewChoice.mode, teacherIndex:previewIndex, partnerSlotIndex:previewChoice.partnerSlotIndex} : null,
    [previewChoice, selectedSlot, previewIndex, partnerTable])
  const setPreview = (choice: PreviewSelection | null) => {
    const partner = choice && partnerTable?.teachers[choice.teacherIndex]
    choosePreview(choice && partner ? {mode:choice.mode, teacher:partner.name, partnerSlotIndex:choice.partnerSlotIndex,
      value:partner.slots[choice.partnerSlotIndex].value} : null)
  }
  const slotDate = (week:string,slot:number) => weekDates(week)[Math.floor(slot/PERIODS_PER_DAY)]
  const pickWeek = (value:string, mine:boolean) => {
    if (mine) {setOwnWeek(value);setSelectedSlot(null)} else setOtherWeek(value)
    setPreview(null); setError('')
  }

  useEffect(() => {
    const region = previewRegionRef.current
    if (!preview || !region) return
    const bounds = region.getBoundingClientRect()
    if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
      region.scrollIntoView({ block: 'nearest', behavior: 'auto' })
    }
  }, [preview])

  const refreshOwn = ownChanges.refresh, refreshOther = otherChanges.refresh
  useEffect(() => {
    const afterMutation = (event: Event) => {
      if ((event as CustomEvent).detail?.cacheKey) return
      void refreshOwn(); void refreshOther(); void loadChangeRequests()
    }
    window.addEventListener('timetableChanges:updated', afterMutation)
    return () => window.removeEventListener('timetableChanges:updated', afterMutation)
  }, [refreshOwn, refreshOther, loadChangeRequests])
  const refresh = async () => {
    setRefreshing(true)
    try { await Promise.all([tableCopy.refresh(true), overrideCopy.refresh(true), refreshOwn(true), refreshOther(true), loadChangeRequests(true), rosterCopy.refresh()]) }
    finally { setRefreshing(false) }
  }

  useEffect(() => {
    loadTimetablePlanDraft(config.teacherName?.trim() || '').then(draft => {
      setPlanDraft(draft)
      setPlanLoaded(true)
    })
  }, [config.teacherName])

  useEffect(() => {
    if (!planLoaded) return
    const timer = setTimeout(() => {
      saveTimetablePlanDraft(planDraft).catch(() => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [planDraft, planLoaded])

  const candidates = useMemo(() => {
    if (!exchangeReady || !left || !right || selectedSlot === null) return []
    return exchangeCandidates(left, right, teacherIndex, selectedSlot).filter(c => !partnerFilter || c.partnerTeacherIndex===Number(partnerFilter))
  }, [exchangeReady,left,right,teacherIndex,selectedSlot,partnerFilter])

  const candidateTargetSlots = useMemo(
    () => new Set(candidates.map(candidate => candidate.partnerSlotIndex)),
    [candidates],
  )
  const candidatesByTargetSlot = useMemo(() => {
    const grouped = new Map<number, typeof candidates>()
    candidates.forEach(candidate => {
      const current = grouped.get(candidate.partnerSlotIndex) ?? []
      grouped.set(candidate.partnerSlotIndex, [...current, candidate])
    })
    return grouped
  }, [candidates])
  const substitutionCandidates = useMemo(() => {
    if (viewMode !== 'substitution' || !weekReady || !timetable || selectedSlot === null) return []
    const candidateIndexes = findSubstitutionCandidates(timetable, teacherIndex, selectedSlot)
    return rankSubstitutionCandidates(
      candidateIndexes,
      timetable.teachers[teacherIndex],
      timetable.teachers,
      staffRoster?.members ?? [],
    )
  }, [viewMode, weekReady, staffRoster, timetable, teacherIndex, selectedSlot])

  const previewSimulation = useMemo(() => {
    if (!timetable || selectedSlot === null || !preview) return null
    if (preview.mode==='substitution' && !substitutionCandidates.some(c=>c.teacherIndex===preview.teacherIndex)) return null
    if (preview.mode==='exchange' && !candidates.some(c=>c.partnerTeacherIndex===preview.teacherIndex && c.partnerSlotIndex===preview.partnerSlotIndex)) return null
    return preview.mode === 'exchange'
      ? simulateExchange(
          timetable,
          teacherIndex,
          selectedSlot,
          preview.teacherIndex,
          preview.partnerSlotIndex,
          ownWeek !== otherWeek && right ? right : undefined,
          departureWeek,
        )
      : simulateSubstitution(
          timetable,
          teacherIndex,
          selectedSlot,
          preview.teacherIndex,
        )
  }, [preview, selectedSlot, teacherIndex, timetable,candidates,substitutionCandidates,right,ownWeek,otherWeek,departureWeek])

  const addPreviewToPlan = () => {
    if (!timetable || selectedSlot === null || !preview || !previewSimulation) return
    const entry = buildPlanEntry(
      timetable,
      preview.mode,
      teacherIndex,
      selectedSlot,
      preview.teacherIndex,
      preview.partnerSlotIndex,
      preview.mode==='exchange' && right ? {originalDate:slotDate(ownWeek,selectedSlot),replacementDate:slotDate(otherWeek,preview.partnerSlotIndex),partnerTable:right}
        : {originalDate:slotDate(ownWeek,selectedSlot),replacementDate:slotDate(ownWeek,selectedSlot),partnerTable:timetable},
    )
    const duplicate = planDraft.entries.some(item =>
      item.kind === entry.kind && item.originalDate === entry.originalDate && item.replacementDate === entry.replacementDate && item.originalTeacher === entry.originalTeacher &&
      item.originalSlotIndex === entry.originalSlotIndex &&
      item.replacementSlotIndex === entry.replacementSlotIndex &&
      item.replacementTeacher === entry.replacementTeacher,
    )
    if (duplicate) {
      setError('이미 계획서에 추가된 항목입니다.')
      return
    }
    const nextEntries = [...planDraft.entries, entry]
    const dates = nextEntries.flatMap(item => [item.originalDate, item.replacementDate]).filter(Boolean).sort()
    setPlanDraft({
      ...planDraft,
      meta: {
        ...planDraft.meta,
        author: planDraft.meta.author || config.teacherName?.trim() || '',
        startDate: dates[0] || planDraft.meta.startDate,
        endDate: dates.at(-1) || planDraft.meta.endDate,
      },
      entries: nextEntries,
    })
    setSuccess(`${entry.replacementTeacher} 교사를 계획서에 추가했습니다.`)
    setPreview(null)
  }

  const saveHwp = async () => {
    const name = `교환보강_계획서_${planDraft.meta.documentDate || schoolDate()}.hwp`
    setError('')
    try {
      const bytes = await window.electron.buildTimetablePlanHwp(planDraft)
      const saved = await window.electron.saveFileDialog(name, bytes)
      if (saved) setSuccess('PDF 기준 양식을 적용한 편집 가능한 한글(HWP) 계획서를 저장했습니다.')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  const requestApplication = async (entry: TimetablePlanEntry) => {
    const requesterName = config.teacherName?.trim() || ''
    if (!requesterName || entry.originalTeacher !== requesterName) {
      setError('본인 수업이 원 수업인 교환·대강 항목만 반영 요청을 보낼 수 있습니다.')
      return
    }
    const warning = '해당 교사와 학급에 반영됩니다. 계속 하시겠습니까?\n\n이 기능은 NEIS와 별개이며 교직원의 업무 편의를 위해 제공되는 기능입니다.'
    if (!window.confirm(warning)) return
    try {
      const result = await createTimetableChange(entry, requesterName)
      setSuccess(`${result.targetTeacherName} 교사에게 승인 요청을 보냈습니다. 승인 후 날짜별 시간표에 반영됩니다.`)
      await loadChangeRequests()
      window.dispatchEvent(new Event('timetableChanges:updated'))
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }

  const upload = async () => {
    if (!isAdmin || !adminPassword) {
      setError('관리자 모드에서만 시간표를 업로드할 수 있습니다.')
      return
    }
    setError('')
    setSuccess('')
    setUploading(true)
    try {
      const parsed = await chooseAndParseTimetable()
      if (!parsed) return
      validateSchoolData('timetable',parsed)
      const members = staffRoster?.members ?? (await getSharedStaffRoster())?.members
      const missing = members ? unmatchedTeachers(parsed.teachers,members) : []
      const warning = !members ? '교직원 명렬을 대조할 수 없습니다.\n' : missing.length
        ? '교직원 명렬에 없는 교사 '+missing.length+'명 · '+missing.slice(0,8).join(', ')+(missing.length>8?' 외':'')+'\n' : ''
      const confirmed = confirm(
        `${parsed.title}\n교사 ${parsed.teachers.length}명\n${warning}\n이 시간표로 학교 공유 시간표 전체를 교체할까요?`,
      )
      if (!confirmed) return
      const result = await replaceSchoolTimetable(
        parsed,
        adminPassword,
        config.teacherName?.trim() || '관리자',
      )
      setSuccess(`시간표 ${result.version}차 업로드가 완료되었습니다.`)
      await tableCopy.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setUploading(false)
    }
  }

  if (!configured) {
    return (
      <div className="p-6 max-w-3xl mx-auto">
        <div className="card p-10 text-center border-amber-500/20">
          <FileSpreadsheet size={36} className="mx-auto text-amber-400 mb-3" />
          <h1 className="text-xl font-bold text-white">학교 공유 서비스 설정이 필요합니다</h1>
          <p className="text-sm text-slate-400 mt-2">환경설정에 Google Apps Script 웹 앱 URL을 입력하면 교사 시간표를 공유할 수 있습니다.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-5 min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title flex items-center gap-2"><ArrowLeftRight size={22} className="text-violet-500" /> 교사 시간표</h1>
          <p className="text-sm font-semibold text-slate-600 dark:text-slate-300 mt-1">내 주간·월별 시간표를 확인하고 교환·대강 후보, 공동 공강과 계획서를 함께 관리합니다.</p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button onClick={upload} disabled={uploading} className="btn-primary flex items-center gap-2">
              <Upload size={14} /> {uploading ? '분석·업로드 중...' : '새 시간표 업로드'}
            </button>
          )}
          <button onClick={() => void refresh()} disabled={refreshing} className="btn-ghost flex items-center gap-2">
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> 새로고침
          </button>
        </div>
      </header>
      <SchoolDataStatus resources={["timetable","timetableChanges","timetableOverrides","staffRoster"]} />

      {isAdmin && (
        <div className="rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 flex gap-3">
          <ShieldCheck size={17} className="text-amber-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-amber-400">관리자 시간표 업로드</p>
            <p className="text-xs font-medium text-amber-300 mt-1">
              `.xlsm`, `.xlsx`, `.xls` 파일의 `주간시간표` 시트를 읽습니다. 새 파일을 올리면 기존 공유 시간표는 전체 교체됩니다.
            </p>
          </div>
        </div>
      )}

      <nav className="card p-1.5 flex flex-wrap gap-1">
        <ModeButton
          active={viewMode === 'exchange'}
          onClick={() => { setViewMode('exchange'); setSelectedSlot(null); setPreview(null) }}
          icon={<ArrowLeftRight size={14} />}
          label="수업 교환"
        />
        <ModeButton
          active={viewMode === 'substitution'}
          onClick={() => { setViewMode('substitution'); setSelectedSlot(null); setPreview(null) }}
          icon={<UserRoundSearch size={14} />}
          label="대강 교사 찾기"
        />
        <ModeButton
          active={viewMode === 'common_free'}
          onClick={() => { setViewMode('common_free'); setSelectedSlot(null); setPreview(null) }}
          icon={<Users size={14} />}
          label="공동 공강 확인"
        />
        <ModeButton
          active={viewMode === 'teacher_schedule'}
          onClick={() => { setViewMode('teacher_schedule'); setSelectedSlot(null); setPreview(null) }}
          icon={<CalendarRange size={14} />}
          label="교사 시간표"
        />
        <ModeButton
          active={viewMode === 'manager_schedule'}
          onClick={() => { setViewMode('manager_schedule'); setSelectedSlot(null); setPreview(null) }}
          icon={<UserCog size={14} />}
          label="시간표 업무 담당자"
        />
        {isAdmin && <ModeButton
          active={viewMode === 'daily_overrides'}
          onClick={() => { setViewMode('daily_overrides'); setSelectedSlot(null); setPreview(null) }}
          icon={<CalendarRange size={14} />}
          label="일일 시간표 예외 관리"
        />}
        <ModeButton
          active={viewMode === 'plan'}
          onClick={() => { setViewMode('plan'); setPreview(null) }}
          icon={<ClipboardList size={14} />}
          label={`계획서 편집·출력 (${planDraft.entries.length})`}
        />
      </nav>

      {error && (
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-300 flex items-center gap-2">
          <AlertCircle size={15} /> {error}
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300 flex items-center gap-2">
          <CheckCircle2 size={15} /> {success}
        </div>
      )}

      {weekly && <>
        <div className="grid gap-3 md:grid-cols-2">
          <ExchangeWeekPicker label={exchange ? '내 수업 주' : viewMode==='substitution' ? '대강 수업 주' : '공동 공강 조회 주'} week={ownWeek} today={today} onChange={v=>pickWeek(v,true)} />
          {exchange ? <ExchangeWeekPicker label="상대 수업 주" week={otherWeek} today={today} onChange={v=>pickWeek(v,false)} />
            : <p className="self-center text-sm text-slate-600">선택한 주의 교환·대강·당김수업과 임시시간표를 반영합니다. 시간표에 표시된 출장과 수업이 없는 날은 공강에서 제외합니다.</p>}
        </div>
        {rawTimetable?.teachers[0]?.datedPlanDays && <TemporaryPlanSummary days={rawTimetable.teachers[0].datedPlanDays} weeks={exchange ? [ownWeek,otherWeek] : [ownWeek]} />}
        {!weekReady && <p role="status">{weekError ? '선택한 주의 변경 자료를 확인하지 못했습니다. 새로고침해 주세요.' : '선택한 주의 변경 자료를 확인하고 있습니다.'} 변경 자료가 준비되면 후보와 공강을 표시합니다.</p>}
        {weekReady && (weekError || tableCopy.error) && <p role="alert">최신 자료 확인 실패 · 이전 저장본 기준입니다. 새로고침 후 다시 확인하세요.</p>}
      </>}
      {viewMode !== 'plan' && tableCopy.data === undefined && <p role="status">{tableCopy.error || 'PC에 저장된 교사 시간표를 확인하고 있습니다. 처음 이용할 때는 학교에서 내려받습니다.'}</p>}
      {viewMode !== 'plan' && tableCopy.data === null && (
        <div className="card p-10 text-center">
          <Users size={34} className="mx-auto text-slate-600 mb-3" />
          <h2 className="font-semibold text-white">등록된 교사 시간표가 없습니다</h2>
          <p className="text-sm text-slate-500 mt-2">
            관리자가 상단 사용자 버튼에서 관리자 모드를 시작한 뒤 시간표 파일을 업로드해야 합니다.
          </p>
        </div>
      )}

      {viewMode === 'daily_overrides' && isAdmin ? (
        <TimetableOverrideManager adminPassword={adminPassword} updatedBy={loggedInTeacherName.trim() || '관리자'} onChanged={() => overrideCopy.refresh(true)} />
      ) : viewMode === 'plan' ? (planLoaded ? (<>
        <TimetablePlanEditor
          draft={planDraft}
          timetable={timetable}
          onChange={setPlanDraft}
          onPrint={() => printTimetablePlan(planDraft)}
          onSaveHwp={saveHwp}
          onApply={rawTimetable ? requestApplication : undefined}
        />
        <ChangeRequestHistory items={changeRequests} teacherName={config.teacherName?.trim() ?? ''} onChanged={loadChangeRequests} />
      </>) : <p>계획서 초안을 여는 중입니다…</p>) : timetable && teacher && (viewMode === 'teacher_schedule' ? (
        <TeacherTimetableWorkspace mode="teacher" timetable={rawTimetable!} currentTeacherName={loggedInTeacherName.trim()} configured={configured} staffRoster={staffRoster} overrides={timetableOverrides} />
      ) : viewMode === 'manager_schedule' ? (
        <TeacherTimetableWorkspace mode="manager" timetable={rawTimetable!} currentTeacherName={loggedInTeacherName.trim()} configured={configured} staffRoster={staffRoster} overrides={timetableOverrides} />
      ) : viewMode === 'common_free' ? (
        <>
        {missingFreeTeacher && <p role="alert">선택한 교사 중 새 시간표에서 찾을 수 없는 교사가 있습니다.
          <button className="btn-secondary ml-2" onClick={()=>setFreeTeacherNames(null)}>교사 다시 선택</button>
        </p>}
        <CommonFreeTimePanel
          timetable={timetable}
          dates={left?.dates ?? []}
          ready={weekReady && !missingFreeTeacher}
          selectedTeacherIndexes={commonFreeTeacherIndexes}
          onChange={setCommonFreeTeacherIndexes}
        />
        </>
      ) : (
        <>
          <section className="card p-4 flex flex-wrap items-center gap-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-white">{timetable.title}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                {timetable.version}차 · 교사 {timetable.teachers.length}명 · {timetable.uploadedBy} 업로드 · {formatDate(timetable.uploadedAt)}
              </p>
              {timetable.sourceFileName && <p className="text-[10px] text-slate-600 mt-0.5 truncate">{timetable.sourceFileName}</p>}
            </div>
            <label className="text-xs text-slate-400 min-w-64">
              교사 선택
              <select
                className="input-field w-full mt-1"
                aria-label="교사 선택"
                value={teacherIndex}
                onChange={event => {
                  setChosenTeacher(timetable.teachers[Number(event.target.value)].name)
                  setSelectedSlot(null)
                  setPreview(null)
                }}
              >
                {timetable.teachers.map((item, index) => (
                  <option key={`${item.name}-${index}`} value={index}>{item.label}</option>
                ))}
              </select>
            </label>
          </section>

          {viewMode==='exchange' && right && <label className="block text-sm font-semibold">상대 교사
            <select aria-label="상대 교사" className="input-field ml-2" value={partnerFilter} onChange={e=>{setPartnerName(e.target.value ? right.teachers[Number(e.target.value)].name : '');setPreview(null);setError('')}}>
              <option value="">모든 교환 후보</option>{right.teachers.map((t,i)=>i!==teacherIndex && <option key={t.name} value={i}>{t.name}</option>)}
            </select></label>}
          <div className="flex flex-wrap gap-3 text-[11px] text-slate-400">
            <Legend className="bg-sky-500/20 border-sky-400/35" text="일반 수업" />
            <Legend className="bg-emerald-500/25 border-emerald-400/40" text="선택한 수업" />
            {viewMode === 'exchange' && <Legend className="bg-amber-400/20 border-amber-300/35" text="선택 교사가 이동 가능한 공강" />}
            {viewMode === 'exchange'
              ? <Legend className="bg-slate-700/70 border-slate-500/40" text="색상 제한으로 교환 불가" icon={<LockKeyhole size={11} />} />
              : <Legend className="bg-violet-500/20 border-violet-400/35" text="색상 제한 수업도 대강 선택 가능" />}
            {viewMode === 'substitution' && (
              <Legend className="bg-emerald-500/25 border-emerald-400/60" text="동교과 공강 교사 · 우선 표시" />
            )}
          </div>

          <section className="grid lg:grid-cols-5 gap-3">
            {TIMETABLE_DAYS.map((day, dayIndex) => (
              <div key={day} className="card overflow-hidden">
                <div className="px-3 py-2 bg-white/5 text-sm font-semibold text-center text-slate-200">{day}요일 {left?.dates[dayIndex].slice(5)}</div>
                <div className="divide-y divide-white/5">
                  {Array.from({ length: PERIODS_PER_DAY }, (_, periodOffset) => {
                    const slotIndex = dayIndex * PERIODS_PER_DAY + periodOffset
                    const slot = teacher.slots[slotIndex]
                    const selected = selectedSlot === slotIndex
                    const candidateTarget = viewMode === 'exchange' && ownWeek===otherWeek && candidateTargetSlots.has(slotIndex)
                    const inlineCandidates = viewMode === 'exchange' && ownWeek===otherWeek
                      ? candidatesByTargetSlot.get(slotIndex) ?? []
                      : []
                    return (
                      <button
                        key={slotIndex}
                        type="button"
                        onClick={() => {
                          setError('')
                          if (inlineCandidates.length) {
                            const candidate = inlineCandidates[0]
                            setPreview({
                              mode: 'exchange',
                              teacherIndex: candidate.partnerTeacherIndex,
                              partnerSlotIndex: candidate.partnerSlotIndex,
                            })
                            return
                          }
                          if (slot.unavailable) { setError(slot.unavailable); return }
                          if (!slot.value || !weekReady) return
                          if (slot.locked && viewMode === 'exchange') {
                            setError(left?.teachers[teacherIndex].slots[slotIndex].badge || '교환 제한 수업입니다.')
                            return
                          }
                          setSelectedSlot(slotIndex)
                          setPreview(null)
                        }}
                        className={clsx(
                          'w-full min-h-20 px-3 py-2 flex gap-2 text-left transition-colors',
                          selected && 'bg-emerald-500/25 ring-1 ring-inset ring-emerald-400/40',
                          !selected && candidateTarget && 'bg-amber-400/15 ring-1 ring-inset ring-amber-300/25',
                          !selected && !candidateTarget && slot.locked && viewMode === 'exchange' && 'bg-slate-700/50',
                          !selected && slot.locked && viewMode === 'substitution' && 'bg-violet-500/20 ring-1 ring-inset ring-violet-400/35 hover:bg-violet-500/30',
                          !selected && !candidateTarget && !slot.locked && slot.value && 'bg-sky-500/20 ring-1 ring-inset ring-sky-400/35 hover:bg-sky-500/30',
                        )}
                      >
                        <span className="text-[10px] text-slate-600 w-4 pt-0.5 flex-shrink-0">{periodOffset + 1}</span>
                        {inlineCandidates.length
                          ? <InlineSwapCandidates timetable={timetable} candidates={inlineCandidates} />
                          : !slot.value && (slot.unavailable || !weekReady) ? <span className="text-xs">{slot.unavailable || '확인 중'}</span>
                          : <SlotContent value={slot.value} locked={slot.locked} substitutionMode={viewMode === 'substitution' && !slot.unavailable} />}
                        {(slot.value || !slot.unavailable) && left?.teachers[teacherIndex].slots[slotIndex].badge && <small className="text-[10px]">{left.teachers[teacherIndex].slots[slotIndex].badge}</small>}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </section>

          {left && right && partnerFilter && <section className="card p-4">
            <h2 className="font-bold">{right.teachers[Number(partnerFilter)]?.name} 선생님 수업 · {otherWeek} 주</h2>
            <div className="grid grid-cols-5 gap-1 mt-3">{TIMETABLE_DAYS.map((day,d)=><div key={day}>
              <p className="text-center text-xs">{right.dates[d].slice(5)} ({day})</p>
              {right.teachers[Number(partnerFilter)]?.slots.slice(d*7,d*7+7).map((slot,p)=>{
                const j=d*7+p, reason=!exchangeReady?'선택한 주의 변경 자료를 확인해 주세요.':selectedSlot===null?'먼저 내 수업을 선택하세요.':exchangeBlockReason(left,right,teacherIndex,selectedSlot,Number(partnerFilter),j)
                return <button type="button" key={p} className={clsx('w-full rounded border p-1 text-xs min-h-12',!reason && 'bg-emerald-100')} title={reason || '교환 가능'} onClick={()=>{
                  setError(reason ? '교환 불가 · '+reason : '');setPreview(reason ? null : {mode:'exchange',teacherIndex:Number(partnerFilter),partnerSlotIndex:j})
                }}>{p+1}교시 · {oneLine(slot.value)||slot.badge||'공강'}{!reason && <strong className="block">교환 가능</strong>}</button>
              })}</div>)}</div></section>}
          {preview && previewSimulation && (
            <div ref={previewRegionRef}>
              {preview.mode==='exchange' && selectedSlot!==null && right && <div className="card p-3 text-sm"><strong>교환 후</strong><p>{slotDate(ownWeek,selectedSlot)} {selectedSlot%7+1}교시 · {right.teachers[preview.teacherIndex].name} · {oneLine(right.teachers[preview.teacherIndex].slots[preview.partnerSlotIndex].value)}</p><p>{slotDate(otherWeek,preview.partnerSlotIndex)} {preview.partnerSlotIndex%7+1}교시 · {teacher.name} · {oneLine(teacher.slots[selectedSlot].value)}</p>{ownWeek!==otherWeek && <button className="btn-secondary mt-2" onClick={()=>setDepartureWeek(v=>!v)}>미리보기 주 전환 · 현재 {departureWeek ? otherWeek : ownWeek} 주</button>}</div>}
              <TeacherSchedulePreview
                teacher={timetable.teachers[preview.teacherIndex]}
                simulation={previewSimulation}
                mode={preview.mode}
                onAdd={addPreviewToPlan}
                onClose={() => setPreview(null)}
              />
            </div>
          )}

          <section className="card p-5">
            <h2 className="font-semibold text-white flex items-center gap-2">
              {viewMode === 'exchange'
                ? <ArrowLeftRight size={16} className="text-violet-400" />
                : <UserRoundSearch size={16} className="text-violet-400" />}
              {viewMode === 'exchange' ? '교환 후보' : '대강 가능 교사'}
              {selectedSlot !== null && <span className="text-xs font-normal text-slate-500">· {slotLabel(selectedSlot)}</span>}
            </h2>
            {selectedSlot === null ? (
              <p className="text-sm text-slate-500 mt-4">
                위 시간표에서 {viewMode === 'exchange' ? '교환하려는' : '대강이 필요한'} 수업을 선택하세요.
              </p>
            ) : viewMode === 'exchange' && !exchangeReady ? (<p className="text-sm mt-4">변경 자료 확인 후 후보를 표시합니다.</p>) : viewMode === 'exchange' && candidates.length === 0 ? (
              <p className="text-sm text-slate-500 mt-4">서로 공강이고 같은 학급 수업을 담당하는 교환 후보가 없습니다.</p>
            ) : !weekReady ? <p>변경 자료 확인이 필요합니다.</p> : viewMode === 'substitution' && substitutionCandidates.length === 0 ? (
              <p className="text-sm text-slate-500 mt-4">해당 시간에 대강 가능한 공강 교사가 없습니다.</p>
            ) : (
              <div className="grid md:grid-cols-2 gap-3 mt-4">
                {viewMode === 'exchange'
                  ? candidates.map(candidate => {
                      const partner = right!.teachers[candidate.partnerTeacherIndex]
                      const selectedClass = teacher.slots[selectedSlot].value
                      const partnerClass = partner.slots[candidate.partnerSlotIndex].value
                      return (
                        <CandidateButton
                          key={`${candidate.partnerTeacherIndex}-${candidate.partnerSlotIndex}`}
                          name={partner.label}
                          badge="교환 가능"
                          active={preview?.mode === 'exchange' && preview.teacherIndex === candidate.partnerTeacherIndex && preview.partnerSlotIndex === candidate.partnerSlotIndex}
                          onClick={() => setPreview({
                            mode: 'exchange',
                            teacherIndex: candidate.partnerTeacherIndex,
                            partnerSlotIndex: candidate.partnerSlotIndex,
                          })}
                          rows={[
                            ['내 수업', `${slotDate(ownWeek,selectedSlot)} ${slotLabel(selectedSlot)} · ${oneLine(selectedClass)}`],
                            ['상대 수업', `${slotDate(otherWeek,candidate.partnerSlotIndex)} ${slotLabel(candidate.partnerSlotIndex)} · ${oneLine(partnerClass)}`],
                          ]}
                        />
                      )
                    })
                  : substitutionCandidates.map(candidate => {
                      const candidateIndex = candidate.teacherIndex
                      const substitute = timetable.teachers[candidateIndex]
                      const dayIndex = Math.floor(selectedSlot / PERIODS_PER_DAY)
                      const dayLoad = substitute.slots
                        .slice(dayIndex * PERIODS_PER_DAY, (dayIndex + 1) * PERIODS_PER_DAY)
                        .filter(slot => slot.value).length
                      return (
                        <CandidateButton
                          key={candidateIndex}
                          name={substitute.label}
                          badge={candidate.isSameSubject ? '동교과 · 현재 공강' : '현재 공강'}
                          sameSubject={candidate.isSameSubject}
                          active={preview?.mode === 'substitution' && preview.teacherIndex === candidateIndex}
                          onClick={() => setPreview({
                            mode: 'substitution',
                            teacherIndex: candidateIndex,
                            partnerSlotIndex: selectedSlot,
                          })}
                          rows={[
                            ['담당 교과', candidate.teacherSubject || '교과 미등록'],
                            ['대강 수업', oneLine(teacher.slots[selectedSlot].value)],
                            ['당일 수업', `${slotDate(ownWeek,selectedSlot)} ${slotDay(selectedSlot)}요일 현재 ${dayLoad}시간 · 대강 후 ${dayLoad + 1}시간`],
                          ]}
                        />
                      )
                    })}
              </div>
            )}
          </section>

        </>
      ))}
    </div>
  )
}

function TemporaryPlanSummary({ days, weeks }: {days:Record<string,string[][]>; weeks:string[]}) {
  const dates = [...new Set(weeks.flatMap(weekDates))].sort().filter(date=>days[date])
  if (!dates.length) return null
  return <details className="card p-3"><summary className="cursor-pointer font-bold">학교 임시시간표 적용 · {dates.map(d=>d.slice(5)).join(', ')}</summary>
    {dates.map(date=><div key={date} className="mt-3"><strong>{date}</strong>
      {days[date].map((periods,g)=><p key={g} className="text-sm mt-1">{g===0?'1·2학년':'3학년'} · {periods.map((v,i)=>`${i+1}교시 ${v==='—'?'수업 없음':v}`).join(' / ')}</p>)}</div>)}
  </details>
}

function CommonFreeTimePanel({
  dates, ready,
  timetable,
  selectedTeacherIndexes,
  onChange,
}: {
  timetable: SchoolTimetable
  dates: string[]
  ready: boolean
  selectedTeacherIndexes: number[]
  onChange: (indexes: number[]) => void
}) {
  const [query, setQuery] = useState('')
  const selectedSet = useMemo(() => new Set(selectedTeacherIndexes), [selectedTeacherIndexes])
  const commonFreeSlots = useMemo(
    () => ready ? findCommonFreeSlots(timetable, selectedTeacherIndexes) : [],
    [ready, timetable, selectedTeacherIndexes],
  )
  const commonFreeSlotSet = useMemo(() => new Set(commonFreeSlots), [commonFreeSlots])
  const filteredTeachers = useMemo(() => {
    const keyword = query.trim().toLocaleLowerCase('ko-KR')
    return timetable.teachers
      .map((teacher, index) => ({ teacher, index }))
      .filter(({ teacher }) => !keyword || `${teacher.name} ${teacher.label}`.toLocaleLowerCase('ko-KR').includes(keyword))
  }, [query, timetable.teachers])

  const toggleTeacher = (index: number) => {
    onChange(selectedSet.has(index)
      ? selectedTeacherIndexes.filter(item => item !== index)
      : [...selectedTeacherIndexes, index])
  }

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-black text-white">
              <Users size={18} className="text-violet-400" /> 공동 공강 확인
            </h2>
            <p className="mt-1 text-xs font-semibold text-slate-400">
              교사를 2명 이상 선택하면 모든 선생님에게 수업이 없는 요일·교시를 동시에 찾습니다.
            </p>
          </div>
          <button type="button" className="btn-ghost text-xs" onClick={() => onChange([])} disabled={!selectedTeacherIndexes.length}>
            전체 해제
          </button>
        </div>

        <div className="mt-4 flex min-h-10 flex-wrap gap-2 rounded-xl border border-white/10 bg-white/[0.025] p-2.5">
          {selectedTeacherIndexes.map(index => {
            const teacher = timetable.teachers[index]
            if (!teacher) return null
            return (
              <button
                key={index}
                type="button"
                onClick={() => toggleTeacher(index)}
                className="inline-flex items-center gap-1.5 rounded-full border border-violet-400/40 bg-violet-500/15 px-3 py-1.5 text-xs font-black text-violet-200"
                title={`${teacher.name} 선택 해제`}
              >
                {teacher.label}<X size={12} />
              </button>
            )
          })}
          {!selectedTeacherIndexes.length && <span className="self-center text-xs font-semibold text-slate-500">아래에서 교사를 선택하세요.</span>}
        </div>

        <label className="relative mt-4 block">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={query}
            onChange={event => setQuery(event.target.value)}
            className="input-field w-full !pl-9"
            placeholder="교사 이름 검색"
          />
        </label>

        <div className="mt-3 grid max-h-56 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-5">
          {filteredTeachers.map(({ teacher, index }) => {
            const selected = selectedSet.has(index)
            return (
              <button
                key={`${teacher.name}-${index}`}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleTeacher(index)}
                className={clsx(
                  'rounded-lg border px-3 py-2 text-left text-xs font-extrabold transition-colors',
                  selected
                    ? 'border-violet-400/60 bg-violet-500/20 text-violet-200'
                    : 'border-white/10 bg-white/[0.025] text-slate-200 hover:border-violet-400/35 hover:bg-violet-500/10',
                )}
              >
                {teacher.label}
              </button>
            )
          })}
          {!filteredTeachers.length && <p className="col-span-full py-5 text-center text-xs font-semibold text-slate-500">검색 결과가 없습니다.</p>}
        </div>
      </section>

      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-black text-white">공동 공강 결과</h2>
            <p className="mt-1 text-xs font-semibold text-slate-400">
              {!ready ? '주간 자료 확인 전에는 공강을 계산하지 않습니다.' : selectedTeacherIndexes.length < 2
                ? '교사를 2명 이상 선택하면 결과가 표시됩니다.'
                : `선택한 ${selectedTeacherIndexes.length}명 모두가 비는 시간은 총 ${commonFreeSlots.length}개입니다.`}
            </p>
          </div>
          {selectedTeacherIndexes.length >= 2 && commonFreeSlots.length > 0 && (
            <span className="rounded-full bg-emerald-500/15 px-3 py-1.5 text-xs font-black text-emerald-300">
              공동 공강 {commonFreeSlots.length}개
            </span>
          )}
        </div>

        {ready && selectedTeacherIndexes.length >= 2 && (
          <div className="mt-4 grid gap-3 lg:grid-cols-5">
            {TIMETABLE_DAYS.map((day, dayIndex) => {
              const daySlots = Array.from({ length: PERIODS_PER_DAY }, (_, periodOffset) =>
                dayIndex * PERIODS_PER_DAY + periodOffset,
              )
              const freePeriods = daySlots.filter(slotIndex => commonFreeSlotSet.has(slotIndex))
              return (
                <div key={day} className="overflow-hidden rounded-xl border border-white/10">
                  <div className="flex items-center justify-between bg-white/5 px-3 py-2">
                    <strong className="text-sm text-slate-100">{day}요일 {dates[dayIndex]?.slice(5)}</strong>
                    <span className="text-[10px] font-black text-emerald-300">{freePeriods.length}개</span>
                  </div>
                  <div className="divide-y divide-white/5">
                    {daySlots.map((slotIndex, periodOffset) => {
                      const isFree = commonFreeSlotSet.has(slotIndex)
                      const busyTeachers = isFree ? [] : selectedTeacherIndexes
                        .map(index => timetable.teachers[index])
                        .filter(teacher => teacher.slots[slotIndex]?.value || teacher.slots[slotIndex]?.locked)
                      const reason = busyTeachers.find(t=>t.slots[slotIndex]?.unavailable)?.slots[slotIndex]?.unavailable
                      return (
                        <div
                          key={slotIndex}
                          className={clsx(
                            'min-h-14 px-3 py-2',
                            isFree
                              ? 'bg-emerald-500/20 ring-1 ring-inset ring-emerald-400/35'
                              : 'bg-white/[0.015]',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-black text-slate-400">{periodOffset + 1}교시</span>
                            <span className={clsx('text-[11px] font-black', isFree ? 'text-emerald-300' : 'text-slate-400')}>
                              {isFree ? '모두 공강' : reason || `${busyTeachers.length}명 수업`}
                            </span>
                          </div>
                          {!isFree && (
                            <p className="mt-1 truncate text-[9px] font-semibold text-slate-500" title={busyTeachers.map(item => item.label).join(', ')}>
                              {busyTeachers.slice(0, 3).map(item => item.name).join(', ')}{busyTeachers.length > 3 ? ` 외 ${busyTeachers.length - 3}명` : ''}
                            </p>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {ready && selectedTeacherIndexes.length >= 2 && commonFreeSlots.length === 0 && (
          <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-6 text-center text-sm font-bold text-amber-300">
            선택한 교사 전원이 동시에 공강인 시간이 없습니다.
          </div>
        )}
      </section>
    </div>
  )
}

function ChangeRequestHistory({ items, teacherName, onChanged }: { items: TimetableChangeRequest[]; teacherName: string; onChanged: () => Promise<void> }) {
  const focus = useChangeFocus()
  const historyRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!focus) return
    const target = [...(historyRef.current?.querySelectorAll<HTMLElement>('[data-change-id]') ?? [])].find(node => node.dataset.changeId === focus.id)
    target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); target?.focus({ preventScroll: true })
  }, [focus, items.length])
  const applyForMeOnly = async (item: TimetableChangeRequest) => {
    if (!window.confirm(`상대 교사가 승인하기 전까지 ${teacherName} 교사의 캘린더와 날짜별 시간표에만 우선 반영합니다.\n상대 교사의 승인 요청은 그대로 유지되며, 승인하면 상대 교사와 학급에도 반영됩니다.\n\n이 기능은 NEIS와 별개인 업무 편의 기능입니다. 계속하시겠습니까?\n\n${timetableChangeSummary(item)}`)) return
    try {
      await applyTimetableChangeForRequester(item.id, teacherName)
      await onChanged()
      window.dispatchEvent(new Event('timetableChanges:updated'))
    } catch (error) { window.alert(error instanceof Error ? error.message : String(error)) }
  }
  const cancel = async (item: TimetableChangeRequest) => {
    if (!window.confirm(`'${timetableChangeSummary(item)}' 반영 요청을 취소할까요?\n승인된 요청이라면 날짜별 반영도 함께 해제됩니다.`)) return
    try { await cancelTimetableChange(item.id, teacherName); await onChanged(); window.dispatchEvent(new Event('timetableChanges:updated')) }
    catch (error) { window.alert(error instanceof Error ? error.message : String(error)) }
  }
  const labels: Record<TimetableChangeRequest['status'], string> = { pending: '승인 대기', approved: '승인·전체 반영', held: '보류', rejected: '보류', cancelled: '취소' }
  return <section ref={historyRef} className="card p-4"><h2 className="font-bold text-white">반영 요청·처리 내역</h2><p className="mt-1 text-xs text-slate-500">‘나만 우선 반영’은 상대 승인 전까지 내 캘린더와 날짜별 시간표에만 적용합니다. 상대가 승인하면 상대 교사와 학급에도 반영되고 내게 승인 완료 알림이 옵니다. 학교 공유 원본과 NEIS는 바뀌지 않습니다.</p><div className="mt-3 space-y-2">{items.map(item => <div key={item.id} tabIndex={-1} data-change-id={item.id} className={clsx("flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3", focus?.id === item.id && "ring-2 ring-sky-500")}><div className="min-w-0 flex-1"><p className="text-xs font-semibold text-slate-200">{timetableChangeSummary(item)}</p><p className="mt-1 text-[10px] text-slate-500">요청 {item.requesterName} → {item.targetTeacherName}</p></div><span className={clsx('rounded-full px-2 py-1 text-[10px] font-bold', item.status === 'approved' ? 'bg-emerald-500/15 text-emerald-300' : item.requesterAppliedAt ? 'bg-cyan-500/15 text-cyan-300' : ['pending', 'held', 'rejected'].includes(item.status) ? 'bg-amber-500/15 text-amber-300' : 'bg-slate-500/15 text-slate-400')}>{item.status !== 'approved' && item.requesterAppliedAt ? '나만 우선 반영' : labels[item.status]}</span>{item.requesterName === teacherName && ['pending', 'held', 'rejected'].includes(item.status) && !item.requesterAppliedAt && <button onClick={() => void applyForMeOnly(item)} className="btn-secondary text-[10px] text-cyan-200">나만 우선 반영</button>}{item.requesterName === teacherName && ['pending', 'held', 'rejected', 'approved'].includes(item.status) && <button onClick={() => void cancel(item)} className="btn-ghost text-[10px] text-rose-300">취소·반영 해제</button>}</div>)}{!items.length && <p className="py-6 text-center text-xs text-slate-500">반영 요청 내역이 없습니다.</p>}</div></section>
}

function SlotContent({
  value,
  locked,
  substitutionMode = false,
}: {
  value: string
  locked: boolean
  substitutionMode?: boolean
}) {
  if (!value) return <span className="text-xs text-slate-700 self-center">{locked ? '교환 제한' : '공강'}</span>
  const lines = value.split('\n').filter(Boolean)
  return (
    <span className="min-w-0 flex-1">
      <span className="text-xs font-semibold text-slate-200 break-words">{lines[0]}</span>
      {lines.slice(1).map((line, index) => <span key={index} className="block text-[10px] text-slate-500 break-words mt-0.5">{line}</span>)}
      {locked && (
        <span className={clsx(
          'inline-flex items-center gap-1 text-[9px] mt-1',
          substitutionMode ? 'text-violet-400' : 'text-slate-500',
        )}>
          {substitutionMode ? <UserRoundSearch size={9} /> : <LockKeyhole size={9} />}
          {substitutionMode ? '대강 선택 가능' : '교환 제한'}
        </span>
      )}
    </span>
  )
}

function InlineSwapCandidates({
  timetable,
  candidates,
}: {
  timetable: SchoolTimetable
  candidates: ReturnType<typeof findSwapCandidates>
}) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block text-[9px] font-bold text-orange-500 mb-1">교환 후보 · 클릭하여 미리보기</span>
      {candidates.slice(0, 2).map(candidate => {
        const partner = timetable.teachers[candidate.partnerTeacherIndex]
        const lesson = partner.slots[candidate.partnerSlotIndex].value
        return (
          <span key={`${candidate.partnerTeacherIndex}-${candidate.partnerSlotIndex}`} className="block leading-tight mb-1 last:mb-0">
            <span className="block text-[11px] font-extrabold text-orange-400">{partner.name}</span>
            <span className="block text-[9px] text-slate-400 break-words">{oneLine(lesson)}</span>
          </span>
        )
      })}
      {candidates.length > 2 && <span className="block text-[9px] text-orange-400">외 {candidates.length - 2}명</span>}
    </span>
  )
}

function Legend({ className, text, icon }: { className: string; text: string; icon?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`w-4 h-4 rounded border ${className}`} />
      {icon}{text}
    </span>
  )
}

function ModeButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors',
        active ? 'bg-violet-500 text-white' : 'text-slate-400 hover:bg-white/5 hover:text-white',
      )}
    >
      {icon}{label}
    </button>
  )
}

function CandidateButton({
  name,
  badge,
  sameSubject = false,
  rows,
  active,
  onClick,
}: {
  name: string
  badge: string
  sameSubject?: boolean
  rows: [string, string][]
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'rounded-xl border p-4 text-left transition-colors',
        active
          ? sameSubject
            ? 'border-emerald-400/80 bg-emerald-500/20 ring-2 ring-emerald-400/45'
            : 'border-violet-400/70 bg-violet-500/15 ring-1 ring-violet-400/40'
          : sameSubject
            ? 'border-emerald-400/60 bg-emerald-500/15 hover:bg-emerald-500/25'
            : 'border-orange-400/40 bg-orange-500/10 hover:bg-orange-500/15',
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className={clsx('font-bold', sameSubject ? 'same-subject-candidate-text' : active ? 'text-violet-300' : 'text-orange-400')}>{name}</span>
        <span className={clsx(
          'text-[10px] font-semibold rounded-full px-2 py-1',
          sameSubject
            ? 'same-subject-candidate-badge bg-emerald-400/25 ring-1 ring-emerald-300/50'
            : active
              ? 'bg-violet-500/20 text-violet-300'
              : 'bg-orange-500/20 text-orange-400',
        )}>{badge}</span>
      </span>
      <span className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-xs">
        {rows.map(([label, value]) => (
          <span key={`${label}-${value}`} className="contents">
            <span className="text-slate-600">{label}</span>
            <span className="text-slate-300">{value}</span>
          </span>
        ))}
      </span>
      <span className="block text-[10px] text-violet-400 mt-3">클릭하여 예상 시간표 보기</span>
    </button>
  )
}

function oneLine(value: string) {
  return value.split('\n').filter(Boolean).join(' · ')
}

function formatDate(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ko-KR')
}

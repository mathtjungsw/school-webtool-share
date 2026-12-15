import TextScale from './shared/workCenter/TextScale'
'use client'

import { lazy, Suspense, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock3, CloudOff, Download, Eye, EyeOff, Filter, LockKeyhole, LogOut, Moon, RefreshCw, Sun, UserRound, UtensilsCrossed, X, Zap } from 'lucide-react'
import { addDays, format } from 'date-fns'
import { ko } from 'date-fns/locale'
import { friendlyLoginError, isSessionExpiredError, loadAttendanceRoster, loadDashboard, markDashboardCached, mergeDashboardWithCache, MobileRequestTimeoutError, SESSION_EXPIRED_MESSAGE, verifyViewer } from './api'
import { clearDirectSession, loadPersonalSchedule, staffViewsAvailable, MobileQuotaError, QUOTA_MESSAGE, secureReadAction, TIMETABLE_RESOURCE_KEYS } from './api'
import { readSavedDay } from './savedWeek'
import { deleteUserCache, readUserCache, writeUserCache, upgradeDashboardCache } from './cache'
import { attendanceEntryCounts, isSelfStudyEntry, summaryOnly } from './attendanceSummary'
import { registerScheduleWorker } from './serviceWorker'
import { projectOfflineRange } from './offlineRange'
import { useOfflineFortnight } from './useOfflineFortnight'
import { DAYS, DEFAULT_VISIBILITY, SOURCE_LABELS, buildMobileTimelineRows, collectEvents, eventFingerprint, findTeacher, lessonFocus, newEventFingerprints, parseSlot, rangeForToday, schoolClock, sortMealsByType, timetableForDate, ymd } from './domain'
import type { DashboardPayload, LessonView, MealInfo, MobileAttendanceRoster, MobileAttendanceSummary, MobileEvent, MobileResourceKey, ScheduleSource } from './types'
import { formatCheckedAt, RESOURCE_LABELS, resourceStatus, summarizeStatus, type StatusSummary } from './dataStatus'
import { VISUAL_NAME, visualFixture } from './visualFixture'
import { getSpecialTimetableDay } from './shared/specialTimetableDays'
import { SESSION_KEY, readStoredSession, type MobileSession } from './session'

const FILTER_KEY = 'ungcheon.mobile.filters.v1'
const THEME_KEY = 'ungcheon.mobile.theme.v1'
const Center=lazy(()=>import('./shared/workCenter/Center'))
const SESSION_MS = 360 * 60 * 60 * 1000
const RESUME_COALESCE_MS = 1_500
const AUTO_REFRESH_MS = 15 * 60_000
type View = 'today' | 'week' | 'next' | 'timetable'
const visualMode = import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('visual') === '1'

function readSession() {
  const empty = { session: null as MobileSession | null, notice: '' }
  if (typeof window === 'undefined') return empty
  try {
    const value = readStoredSession()
    if (value.name && value.accessToken && Number(value.expiresAt) > Date.now()) return { session: { name: value.name, accessToken: value.accessToken, expiresAt: Number(value.expiresAt) }, notice: '' }
    if (value.name) void deleteUserCache(value.name)
    localStorage.removeItem(SESSION_KEY)
    return { ...empty, notice: value.name && value.accessToken ? SESSION_EXPIRED_MESSAGE : '' }
  } catch { return empty }
}

function safeTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)
}

function StatusBadge({ status }: { status: StatusSummary }) {
  const time = status.checkedAt ? formatCheckedAt(status.checkedAt) : ''
  return <span className={`status-badge status-${status.state}`} title={time ? `마지막 정상 확인 ${time}` : status.label}>
    {status.state === 'unavailable' ? <AlertTriangle size={12} /> : <CheckCircle2 size={12} />}
    {status.label}{time && <small>{time}</small>}
  </span>
}

function EventCard({ event, isNew = false, onOpen }: { event: MobileEvent; isNew?: boolean; onOpen?: (event: MobileEvent) => void }) {
  return <article className={`event-card source-${event.source} ${isNew ? 'is-new' : ''}`}>
    <div className="event-dot" aria-hidden="true" />
    <div className="event-copy"><div className="event-meta"><span>{event.label}</span>{event.time && <span>{event.time}</span>}{isNew && <b className="new-badge">NEW</b>}</div><button className="event-title-button" onClick={() => onOpen?.(event)}>{event.title}</button></div>
  </article>
}

export function MealPanel({ meals, status, isToday = true }: { meals: MealInfo[]; status?: StatusSummary; isToday?: boolean }) {
  const title = isToday ? '오늘 급식' : '선택한 날의 급식'
  const emptyText = status?.state === 'unavailable'
    ? '급식 자료를 확인하지 못했습니다.'
    : status?.state === 'cached'
      ? `이 기기에 저장된 ${isToday ? '오늘' : '이 날짜의'} 급식 자료가 없습니다.`
      : `${isToday ? '오늘' : '선택한 날짜에'} 공유된 급식 정보가 없습니다.`
  const orderedMeals = sortMealsByType(meals)
  return <section className="panel meal-panel"><div className="panel-title"><div className="panel-icon meal"><UtensilsCrossed size={17} /></div><div><p>{isToday ? 'TODAY MEAL' : 'DAY PREVIEW'}</p><h2>{title}</h2></div>{status ? <StatusBadge status={status} /> : <span>{meals.length ? `${meals.length}식` : '없음'}</span>}</div><div className="meal-list">{orderedMeals.map((meal, index) => <article className="meal-block" key={`${meal.date}-${meal.mealType}-${index}`}><div className="meal-heading"><strong>{meal.mealType || '급식'}</strong>{meal.calories && <span>{meal.calories}</span>}</div><div className="meal-dishes">{meal.dishNames.map((dish, dishIndex) => <span key={`${dish}-${dishIndex}`}>{dish}</span>)}</div></article>)}{!meals.length && <div className="empty">{emptyText}</div>}</div></section>
}

function attendanceButtonLabel(summary: MobileAttendanceSummary) {
  if (summary.requiresReview) return '출결 확인 필요'
  if (summary.state === 'pending') return '입력 전'
  const { attendanceCount, selfStudyCount } = attendanceEntryCounts(summary)
  const details = [attendanceCount ? `출결 ${attendanceCount}명` : '', selfStudyCount ? `자습 ${selfStudyCount}명` : ''].filter(Boolean).join(' · ')
  if (summary.state === 'partial') return `부분 입력${details ? ` · ${details}` : ''}`
  return details || '출결 없음'
}

export function DailyTimeline({ lessons, events, teacherFound, attendance = [], onOpenAttendance, onOpenEvent, isNew = () => false }: {
  lessons: LessonView[]; events: MobileEvent[]; teacherFound: boolean; attendance?: MobileAttendanceSummary[]; onOpenAttendance?: (summary: MobileAttendanceSummary) => void; onOpenEvent?: (event: MobileEvent) => void; isNew?: (event: MobileEvent) => boolean
}) {
  if (!teacherFound) return <div className="empty">등록된 교사 시간표를 찾지 못했습니다.</div>
  const rows = buildMobileTimelineRows(lessons, events)
  if (!rows.length) return <div className="empty">표시할 수업이나 시간 지정 일정이 없습니다.</div>
  return <div className="daily-timeline">
    <div className="daily-timeline-head"><strong>수업</strong><strong>시간 지정 일정</strong></div>
    {rows.map(row => {
      const parsed = parseSlot(row.lesson?.value ?? '')
      const attendanceSummary = row.kind === 'period' ? attendance.find(item => item.period === row.lesson?.period) : undefined
      const thirdGradeLesson = row.kind === 'period' && Boolean(row.lesson?.value) && /^3-/.test(parsed.className)
      return <div className={`daily-timeline-row row-${row.kind} ${row.lesson?.changed ? 'changed' : ''}`} key={row.id}>
        <div className="timeline-lesson"><div className="timeline-clock"><b>{row.label}</b><small>{row.start}~{row.end}</small></div>{row.kind === 'period' && <div className="lesson-copy"><strong>{row.lesson?.value ? (parsed.subject || parsed.className) : '공강'}</strong>{row.lesson?.value && parsed.subject && <small>{parsed.className}</small>}{row.lesson?.note && <em>{row.lesson.note}</em>}</div>}{attendanceSummary ? <button type="button" className={`attendance-pill attendance-${attendanceSummary.state}`} aria-label={`${row.label} 수강생 출결 ${attendanceButtonLabel(attendanceSummary)}`} onClick={() => onOpenAttendance?.(attendanceSummary)}>{attendanceSummary.changeType && <small>{attendanceSummary.changeType === 'pulled' ? '당김' : attendanceSummary.changeType === 'exchange' ? '교체' : attendanceSummary.changeType === 'substitution' ? '대강' : '예외'}</small>}{attendanceButtonLabel(attendanceSummary)}<ChevronRight size={12} /></button> : thirdGradeLesson ? <span className="attendance-pill attendance-unavailable" role="status" aria-label={`${row.label} 수강생 출결 연결 확인`}><AlertTriangle size={11} />연결 확인</span> : null}</div>
        <div className="timeline-events">{row.events.map(event => <article className={`timeline-event source-${event.source} ${isNew(event) ? 'is-new' : ''}`} key={`${row.id}-${event.id}`}><div><button className="timeline-event-title" onClick={() => onOpenEvent?.(event)}>{event.title}</button><small>{[event.startTime ? `${event.startTime}${event.endTime ? `~${event.endTime}` : ''}` : event.time, event.label].filter(Boolean).join(' · ')}</small></div>{isNew(event) && <b className="new-badge">NEW</b>}</article>)}{!row.events.length && <span className="timeline-empty">—</span>}</div>
      </div>
    })}
  </div>
}

export function AttendanceSheet({ summary, roster, loading = false, error = '', onRetry, onClose }: {
  summary: MobileAttendanceSummary
  roster: MobileAttendanceRoster | null
  loading?: boolean
  error?: string
  onRetry?: () => void
  onClose: () => void
}) {
  const [filter, setFilter] = useState<'all' | 'remarks'>('all')
  const detail = roster ?? summary
  const completeCount = summary.classStatus.filter(item => item.complete).length
  const orderedEntries = [...(roster?.entries ?? [])].sort((left, right) => Number(left.className) - Number(right.className) || Number(left.number) - Number(right.number) || left.name.localeCompare(right.name, 'ko'))
  const visibleEntries = filter === 'remarks' ? orderedEntries.filter(entry => Boolean(entry.remark.trim())) : orderedEntries
  const remarkCount = orderedEntries.filter(entry => Boolean(entry.remark.trim())).length
  const statusText = summary.state === 'complete'
    ? `${summary.classStatus.length}개 반 모두 입력 완료`
    : summary.state === 'partial'
      ? `${summary.classStatus.length}개 반 중 ${completeCount}개 반 입력 완료`
      : `${summary.classStatus.length}개 반 모두 입력 전`
  const checkedAt = safeTime(detail.checkedAt)
  return <div className="attendance-backdrop" role="presentation" onClick={onClose}>
    <section className="attendance-sheet" role="dialog" aria-modal="true" aria-labelledby="attendance-title" onClick={event => event.stopPropagation()}>
      <div className="attendance-handle" aria-hidden="true" />
      <button type="button" className="attendance-close" aria-label="출결 현황 닫기" onClick={onClose}><X size={21} /></button>
      <div className="attendance-heading">
        <h2 id="attendance-title">{summary.period}교시 · {detail.courseNames.join(' · ') || '3학년 수업'} 수강생 출결</h2>
        <p>{detail.classrooms.length ? `${detail.classrooms.join(' · ')} · ` : ''}실제 수강생 기준</p>
        {summary.originalLabel && <p>{summary.changeType === 'pulled' ? '당김수업' : summary.changeType === 'exchange' ? '교체수업' : '변경수업'} · {summary.originalLabel}</p>}
      </div>
      {summary.requiresReview && <p className="attendance-warning"><AlertTriangle size={13} /> 출결 대상을 안전하게 확정하지 못했습니다. 원래 수업 자료를 확인해 주세요.</p>}
      <div className={`attendance-summary attendance-${summary.state}`}><CheckCircle2 size={16} /><strong>{statusText}</strong>{checkedAt && <span>마지막 확인 {checkedAt}</span>}</div>
      <div className="attendance-class-status" aria-label="반별 입력 상태">{summary.classStatus.map(item => <span className={item.complete ? 'complete' : 'pending'} key={item.className}>{item.className}반 {item.complete ? '입력 완료' : '입력 전'}</span>)}</div>
      <div className="attendance-filter" aria-label="출결 명렬 표시 범위">
        <button type="button" className={filter === 'all' ? 'active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>전체 명렬 <b>{roster?.enrolledCount ?? summary.enrolledCount}</b></button>
        <button type="button" className={filter === 'remarks' ? 'active' : ''} aria-pressed={filter === 'remarks'} onClick={() => setFilter('remarks')}>비고만 <b>{remarkCount}</b></button>
      </div>
      <div className="attendance-columns"><span>반·번호</span><span>이름</span><span>출결 비고</span></div>
      <div className="attendance-list">{loading && <div className="attendance-empty attendance-loading"><RefreshCw className="spin" size={17} />수강생 명렬을 안전하게 불러오는 중입니다…</div>}{error && !loading && <div className="attendance-empty attendance-error"><AlertTriangle size={17} /><span>{error}</span>{onRetry && <button type="button" onClick={onRetry}>다시 시도</button>}</div>}{!loading && !error && visibleEntries.map((entry, index) => {
        const selfStudy = isSelfStudyEntry(entry)
        return <div className={`attendance-entry ${selfStudy ? 'self-study' : ''}`} key={`${entry.className}-${entry.number}-${index}`}><b>{entry.className}반 {entry.number}번</b><strong>{entry.name}</strong><span className={`attendance-remark ${entry.remark ? '' : 'empty-remark'}`}>{entry.remark || '비고 없음'}{selfStudy && <small>자습 · 장소 이동</small>}</span></div>
      })}{!loading && !error && roster && !visibleEntries.length && <div className="attendance-empty">{filter === 'remarks' ? '비고가 입력된 학생이 없습니다.' : '확인할 수강생이 없습니다.'}</div>}</div>
      {detail.mismatchCount > 0 && <p className="attendance-warning"><AlertTriangle size={13} /> 수강생 명렬과 출결 시트가 일치하지 않는 항목 {detail.mismatchCount}건은 비고를 확인하지 못했습니다.</p>}
      <p className="attendance-foot">5분 이내 서버 조회 캐시 · 팝업을 닫으면 기기 메모리에서 삭제</p>
    </section>
  </div>
}

export function EventDetail({ event, onClose }: { event: MobileEvent; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') { event.preventDefault(); closeRef.current?.focus() }
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); previous?.focus() }
  }, [onClose])
  return <div className="event-detail-backdrop" onClick={onClose}><section className="event-detail" role="dialog" aria-modal="true" aria-labelledby="event-detail-title" onClick={event => event.stopPropagation()}>
    <h2 id="event-detail-title">{event.title}</h2><dl>
      <dt>날짜</dt><dd>{event.date}</dd>
      <dt>시간</dt><dd>{event.startTime ? `${event.startTime}${event.endTime ? `~${event.endTime}` : ''}` : event.time || (event.periodStart ? `${event.periodStart}${event.periodEnd && event.periodEnd !== event.periodStart ? `~${event.periodEnd}` : ''}교시` : '시간 미지정')}</dd>
      <dt>장소</dt><dd>{event.location || '별도 안내 없음'}</dd>
      <dt>출처</dt><dd>{SOURCE_LABELS[event.source]} · {event.label}</dd>
    </dl><button ref={closeRef} onClick={onClose}>닫기</button>
  </section></div>
}

function startMinutes(time: string | undefined) {
  const match = String(time ?? '').match(/^(\d{1,2}):(\d{2})/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

function NowNextCard({ lessons, events, minuteOfDay }: { lessons: LessonView[]; events: MobileEvent[]; minuteOfDay: number }) {
  const focus = lessonFocus(lessons, minuteOfDay)
  const current = parseSlot(focus.currentLesson?.value ?? '')
  const next = parseSlot(focus.nextLesson?.value ?? '')
  const upcoming = events.map(event => ({ event, minute: startMinutes(event.time) }))
    .filter(item => item.minute !== null && item.minute >= minuteOfDay - 30)
    .sort((a, b) => Number(a.minute) - Number(b.minute))[0]?.event

  const currentLabel = focus.state === 'during'
    ? `${focus.currentPeriod}교시 · ${focus.currentTime}`
    : focus.state === 'before' ? '수업 시작 전' : focus.state === 'after' ? '오늘 수업 종료' : focus.state === 'none' ? '정규 수업 없음' : '쉬는 시간'
  const currentValue = focus.state === 'during'
    ? (focus.currentLesson?.value ? `${current.subject || current.className}${current.subject ? ` · ${current.className}` : ''}` : '공강')
    : focus.state === 'before' ? '첫 수업을 준비하세요.' : focus.state === 'between' ? '다음 일정을 확인하세요.' : '오늘 일정을 마무리하세요.'

  return <section className="focus-panel" aria-label="지금과 다음 일정">
    <div className="focus-heading">
      <span className="focus-kicker"><Zap size={13} /> NOW</span>
      <div className="focus-current-line"><small>{currentLabel}</small><strong>{currentValue}</strong>{focus.currentLesson?.note && <em>{focus.currentLesson.note}</em>}</div>
      <small className="focus-basis">교시 기준</small>
    </div>
    <div className="focus-grid">
      <article><span>다음 수업</span>{focus.nextLesson ? <><strong>{focus.nextPeriod}교시 · {next.subject || next.className}</strong><small>{next.subject && next.className}{focus.nextStart && ` · ${focus.nextStart} 시작`}{focus.minutesUntil !== undefined && ` · ${focus.minutesUntil}분 후`}</small></> : <strong>남은 수업 없음</strong>}</article>
      <article><span>곧 할 일정</span>{upcoming ? <><strong>{upcoming.title}</strong><small>{[upcoming.time, upcoming.label].filter(Boolean).join(' · ')}</small></> : <strong>시간이 지정된 일정 없음</strong>}</article>
    </div>
  </section>
}

function DateNavigator({ dates, selected, today, onSelect }: { dates: string[]; selected: string; today: string; onSelect: (date: string) => void }) {
  const index = Math.max(0, dates.indexOf(selected))
  const tomorrow = dates[dates.indexOf(today) + 1]
  return <section className="date-navigator" aria-label="날짜 미리보기">
    <button className="date-arrow" aria-label="이전 날짜" disabled={index <= 0} onClick={() => onSelect(dates[index - 1])}><ChevronLeft size={18} /></button>
    <div className="date-strip">{dates.map(date => <button key={date} className={selected === date ? 'selected' : ''} aria-pressed={selected === date} aria-current={date === today ? 'date' : undefined} onClick={() => onSelect(date)}><small>{date === today ? '오늘' : date === tomorrow ? '내일' : format(new Date(`${date}T12:00:00`), 'EEE', { locale: ko })}</small><strong>{format(new Date(`${date}T12:00:00`), 'M.d')}</strong></button>)}</div>
    <button className="date-arrow" aria-label="다음 날짜" disabled={index >= dates.length - 1} onClick={() => onSelect(dates[index + 1])}><ChevronRight size={18} /></button>
  </section>
}

export function Login({ onLogin, notice = '' }: { onLogin: (name: string, password: string) => Promise<string>; notice?: string }) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setLoading(true); setError('')
    try { const next = await onLogin(name, password); if (next) setError(next) } finally { setLoading(false) }
  }
  return <main className="login-shell">
    <div className="mobile-login-scale"><TextScale surface="mobile" /></div>
    <section className="login-card">
      <div className="school-mark"><img className="school-logo" src="./icon-192.png" alt="웅천고등학교 로고" /></div>
      <p className="eyebrow">UNG CHEON HIGH SCHOOL</p>
      <h1>웅천고<br />모바일 일정</h1>
      <p className="login-lead">오늘 필요한 학교 일정과 내 시간표를 빠르게 확인하세요.</p>
      <div className="security-note"><strong>교직원 확인 안내</strong><p>교직원 명렬에 등록된 이름과 학교 공통 비밀번호를 함께 확인합니다. 공용 기기에서는 사용하지 마세요.</p></div>
      <form onSubmit={submit}>
        <label><span><UserRound size={15} /> 교직원 이름</span><input autoFocus autoComplete="name" maxLength={20} value={name} onChange={event => setName(event.target.value)} placeholder="이름을 직접 입력하세요" /></label>
        <div className="password-field"><label htmlFor="shared-password"><span><LockKeyhole size={15} /> 공통 비밀번호</span></label><div className="password-input-wrap"><input id="shared-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" maxLength={40} value={password} onChange={event => setPassword(event.target.value)} placeholder="공통 비밀번호 입력" /><button type="button" className="password-toggle" aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보이기'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}<span>{showPassword ? '숨기기' : '보기'}</span></button></div></div>
        {(error || notice) && <p className="form-error" role="alert">{error || notice}</p>}
        <button className="primary-button" disabled={loading || !name.trim() || !password}>{loading ? '로그인 확인 중…' : <>내 일정 확인 <ChevronRight size={18} /></>}</button>
      </form>
      <p className="session-note"><Clock3 size={14} /> 이 기기에서 15일(360시간) 로그인 상태가 유지됩니다.</p>
      <a className="guide-link" href="./ungcheon-mobile-install-guide.pdf" target="_blank" rel="noreferrer"><Download size={15} /> 홈 화면 설치 안내서 PDF</a>
    </section>
  </main>
}

type OfflineProjection = ReturnType<typeof projectOfflineRange>

function completeProjection(prepared: OfflineProjection) {
  return prepared && !prepared.partial && !Object.values(prepared.data.bundle?.sourceStatus ?? {})
    .some(status => status.state === 'unavailable' || status.errorCode)
}

function preferredSnapshot(exact: DashboardPayload | null, fromDevice: boolean, prepared: OfflineProjection) {
  if (!exact) return prepared?.data ?? null
  if (fromDevice && prepared && completeProjection(prepared) && Date.parse(prepared.data.cachedAt) > Date.parse(exact.cachedAt)) {
    return prepared.data
  }
  return exact
}

// A late device read can fill missing lessons, never replace a live response.
function withSavedLessons(base:DashboardPayload|null, saved:OfflineProjection) {
  if (!saved || saved.partial || !saved.data.bundle?.teacherTimetable) return base
  if (!base?.bundle) return saved.data
  const old=base.bundle.sourceStatus?.timetable
  if (old?.state==='fresh' || old?.state==='empty' ||
      (old?.state==='cached' && Date.parse(old.lastSuccessAt || base.cachedAt)>=Date.parse(saved.data.cachedAt))) return base
  const lessons=saved.data.bundle
  const sourceStatus={...base.bundle.sourceStatus}
  for (const key of TIMETABLE_RESOURCE_KEYS) sourceStatus[key]=lessons.sourceStatus?.[key]
  return {...base,timetable:saved.data.timetable,changes:saved.data.changes,bundle:{
    ...base.bundle,teacherTimetable:lessons.teacherTimetable,timetableChanges:lessons.timetableChanges,
    timetableOverrides:lessons.timetableOverrides,sourceStatus,revision:undefined}}
}

export default function App() {
  useEffect(() => {
    void upgradeDashboardCache()
    if (import.meta.env.PROD) return registerScheduleWorker()
  }, [])
  const initialDate = schoolClock().date
  const [initialAuth] = useState(() => visualMode ? { session: { name: VISUAL_NAME, accessToken: 'visual-test-token', expiresAt: Date.now() + SESSION_MS }, notice: '' } : readSession())
  const [center,showCenter]=useState<''|'work'|'help'>('')
  const [session, setSession] = useState<MobileSession | null>(initialAuth.session)
  const [savedLessons,setSavedLessons]=useState<{session:MobileSession;copy:DashboardPayload}|null>(null)
  useEffect(()=>{
    if (!session || visualMode) return
    let active=true
    void readUserCache(session.name,'personal-v1/'+session.expiresAt).then(copy=>{
      if (!active || !copy || copy.bundle?.teacherTimetable?.name!==session.name || !copy.bundle?.revision?.startsWith('direct-')) return
      setSavedLessons(old=>old?.session===session && Date.parse(old.copy.cachedAt)>=Date.parse(copy.cachedAt)
        ? old : {session,copy})
    }).catch(()=>undefined)
    return ()=>{active=false}
  },[session])
  const [sessionNotice, setSessionNotice] = useState(initialAuth.notice)
  const [exactData, setData] = useState<DashboardPayload | null>(() => visualMode ? visualFixture(initialDate) : null)
  const [readyToken, setReadyToken] = useState('')
  const cancelFortnight = useRef<() => void>(() => {})
  const [view, setView] = useState<View>('today')
  const [weekOffset, setWeekOffset] = useState(0)
  const [eventDetail, setEventDetail] = useState<MobileEvent | null>(null)
  const [selectedDate, setSelectedDate] = useState(initialDate)
  const [now, setNow] = useState(() => new Date())
  const [loading, setLoading] = useState(false)
  const [refreshElapsed, setRefreshElapsed] = useState(0)
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && !navigator.onLine)
  const [message, setMessage] = useState('')
  const quotaRetryAt = useRef(0)
  const [savedDay, setSavedDay] = useState<{ session: MobileSession; key: string; data: DashboardPayload } | null>(null)
  const [cacheWarning, setCacheWarning] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [newKeys, setNewKeys] = useState<string[]>([])
  const [selectedAttendancePeriod, setSelectedAttendancePeriod] = useState<number | null>(null)
  const [attendanceRoster, setAttendanceRoster] = useState<MobileAttendanceRoster | null>(null)
  const [attendanceRosterLoading, setAttendanceRosterLoading] = useState(false)
  const [attendanceRosterError, setAttendanceRosterError] = useState('')
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (typeof window !== 'undefined' && localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light'))
  const [visibility, setVisibility] = useState<Record<ScheduleSource, boolean>>(() => {
    if (typeof window === 'undefined') return DEFAULT_VISIBILITY
    try { return { ...DEFAULT_VISIBILITY, ...JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}') } } catch { return DEFAULT_VISIBILITY }
  })
  const requestSequence = useRef(0)
  const requestController = useRef<AbortController | null>(null)
  const attendanceRosterController = useRef<AbortController | null>(null)
  const activeRequest = useRef<string | null>(null)
  const lastRequest = useRef({ key: '', at: 0 })
  const lastComplete = useRef({ key: '', at: 0 })
  const sessionRef = useRef(session)
  sessionRef.current = session
  const dataRef = useRef(exactData)
  const exactFromDevice = useRef(false)
  const previousToday = useRef(initialDate)
  const clock = schoolClock(now)
  const today = clock.date
  const range = useMemo(() => rangeForToday(new Date(`${today}T12:00:00`)), [today])
  const previewDates = useMemo(() => Array.from({ length: 14 }, (_, index) => ymd(addDays(new Date(today + 'T12:00:00'), index))), [today])

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem(THEME_KEY, theme) }, [theme])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (previousToday.current !== today) {
      const prior = previousToday.current
      setSelectedDate(current => current === prior || current < today || !previewDates.includes(current) ? today : current)
      previousToday.current = today
    }
  }, [previewDates, today])
  useEffect(() => {
    if (!loading) { setRefreshElapsed(0); return }
    const startedAt = Date.now()
    setRefreshElapsed(0)
    const timer = window.setInterval(() => setRefreshElapsed(Math.max(1, Math.floor((Date.now() - startedAt) / 1000))), 1_000)
    return () => window.clearInterval(timer)
  }, [loading])

  const clearSession = useCallback((notice = '', removeStored = true) => {
    showCenter('')
    const name = sessionRef.current?.name ?? ''
    cancelFortnight.current()
    clearDirectSession()
    setReadyToken('')
    ++requestSequence.current
    requestController.current?.abort()
    attendanceRosterController.current?.abort()
    requestController.current = null
    activeRequest.current = null
    lastRequest.current = { key: '', at: 0 }
    lastComplete.current = { key: '', at: 0 }
    sessionRef.current = null
    dataRef.current = null
    setSavedDay(null)
    setSavedLessons(null)
    quotaRetryAt.current = 0
    try { if(removeStored) localStorage.removeItem(SESSION_KEY) } catch { /* 저장소가 막혀도 화면의 세션은 종료한다. */ }
    setSession(null); setData(null); setNewKeys([]); setSelectedAttendancePeriod(null); setAttendanceRoster(null); setAttendanceRosterLoading(false); setAttendanceRosterError(''); setLoading(false)
    setEventDetail(null); setFilterOpen(false)
    setMessage(''); setCacheWarning(''); setSessionNotice(notice)
    if (name) void deleteUserCache(name)
  }, [])

  const fortnight = useOfflineFortnight(visualMode ? null : session, today, !!session && readyToken === session.accessToken, () => clearSession(SESSION_EXPIRED_MESSAGE))
  cancelFortnight.current = fortnight.cancel

  useEffect(() => {
    if (!session || visualMode) return
    const remaining = session.expiresAt - Date.now()
    if (remaining <= 0) { clearSession(SESSION_EXPIRED_MESSAGE); return }
    const timer = window.setTimeout(() => clearSession(SESSION_EXPIRED_MESSAGE), remaining)
    return () => window.clearTimeout(timer)
  }, [clearSession, session])

  useEffect(() => () => {
    ++requestSequence.current
    requestController.current?.abort()
    attendanceRosterController.current?.abort()
    activeRequest.current = null
  }, [])

  const loadedRange = useRef('')
  const start = view === 'today' ? selectedDate : view === 'next' ? range.nextWeek[0] : view === 'timetable' ? ymd(addDays(new Date(range.thisWeek[0]+'T12:00:00'), 7*weekOffset)) : range.thisWeek[0]
  const end = view === 'today' ? selectedDate : ymd(addDays(new Date(start+'T12:00:00'), 6))
  const timetableOnly = view === 'timetable'
  const rangeKey = session ? [session.name, session.expiresAt, start, end, timetableOnly].join('|') : ''
  const prepared = useMemo(() => projectOfflineRange(fortnight.snapshot, start, end, today), [fortnight.snapshot, start, end, today])
  const preparedRef = useRef(prepared)
  preparedRef.current = prepared
  const currentExact = visualMode || loadedRange.current === rangeKey ? exactData : null
  const snapshot = preferredSnapshot(currentExact, exactFromDevice.current, prepared)
  const localLessons=useMemo(()=>savedLessons && savedLessons.session===session && (timetableOnly || start===end)
    ? projectOfflineRange(savedLessons.copy,start,end,today) : null,[session,savedLessons,start,end,today,timetableOnly])
  const data = withSavedLessons(snapshot ?? (savedDay?.session === session && savedDay.key === rangeKey ? savedDay.data : null),localLessons)
  useEffect(() => {
    if (!session || snapshot || view !== 'today' || session.expiresAt <= Date.now()) return
    let cancelled = false
    void readSavedDay(session.name, start, today).then(day => {
      if (!cancelled && day && sessionRef.current === session && session.expiresAt > Date.now()) {
        setSavedDay({ session, key: rangeKey, data: day })
      }
    }).catch(() => { /* A damaged or disabled cache cannot replace the server error. */ })
    return () => { cancelled = true }
  }, [snapshot, session, rangeKey, view, start, today])
  const missingDay = (date: string) => !currentExact && (!localLessons || localLessons.partial) && !!prepared && (date < prepared.from || date > prepared.to)

  const [retrying,setRetrying]=useState('')
  const retryInFlight=useRef(false)
  const retrySource = async (resource:'meals'|'attendance')=>{
    const active=sessionRef.current, current=data, sequence=requestSequence.current
    if (retryInFlight.current || !active || !current?.bundle || active.expiresAt<=Date.now()) return
    retryInFlight.current=true;setRetrying(resource)
    try {
      const response=await secureReadAction<{items: (MealInfo|MobileAttendanceSummary)[];status:import('./types').MobileResourceStatus}>('getMobileResource',{viewerName:active.name,accessToken:active.accessToken,date:selectedDate,resource})
      if (sequence!==requestSequence.current || sessionRef.current!==active) return
      if(!Array.isArray(response.items) || !['fresh','empty'].includes(response.status?.state)) throw Error('해당 자료를 확인할 수 없습니다.')
      const prev=preferredSnapshot(dataRef.current, exactFromDevice.current, preparedRef.current) ?? current, bundle={...prev.bundle!,revision:undefined,sourceStatus:{...prev.bundle!.sourceStatus,[resource]:response.status}}
      if(resource==='meals') {bundle.meals=response.items as MealInfo[];if(selectedDate===today)bundle.todayMeals=bundle.meals} else bundle.attendanceSummaries=(response.items as MobileAttendanceSummary[]).map(summaryOnly)
      const next={...prev,bundle};loadedRange.current=rangeKey;exactFromDevice.current=false;dataRef.current=next;setData(next);await writeUserCache(active.name,next,selectedDate+'/'+selectedDate)
    } catch(error){if(sequence===requestSequence.current){if(isSessionExpiredError(error))clearSession(SESSION_EXPIRED_MESSAGE);else setMessage('자료를 다시 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.')}}
    finally{retryInFlight.current=false;setRetrying('')}
  }
  const refresh = useCallback(async (name: string, silent = false, navigating = false) => {
    const currentSession = sessionRef.current
    if (!currentSession || currentSession.name !== name) return
    if (currentSession.expiresAt <= Date.now()) { clearSession(SESSION_EXPIRED_MESSAGE); return }
    const key = rangeKey
    // pageshow/visibilitychange/online는 같은 요청을 취소하거나 중복 실행하지 않는다.
    if (activeRequest.current === key) return
    if (silent && lastRequest.current.key === key && Date.now() - lastRequest.current.at < RESUME_COALESCE_MS) return
    if (silent && lastComplete.current.key === key && loadedRange.current === key &&
        dataRef.current && Date.now() - lastComplete.current.at < AUTO_REFRESH_MS) return
    if (loadedRange.current !== key) { dataRef.current = null; setData(null); setMessage('') }
    const sequence = ++requestSequence.current
    requestController.current?.abort()
    const controller = new AbortController()
    requestController.current = controller
    activeRequest.current = key
    lastRequest.current = { key, at: Date.now() }
    const copy = preparedRef.current
    const useRecentCopy = navigating && start !== today && copy && completeProjection(copy) &&
      (!timetableOnly || Boolean(copy.data.bundle?.teacherTimetable)) &&
      Date.now() - Date.parse(copy.data.cachedAt) < 5 * 60 * 1000
    // Suppress auto-refreshes and tab switches during a quota incident. Manual refresh still works.
    const quotaPaused = (silent || navigating) && Date.now() < quotaRetryAt.current
    const canReadSchedule = (timetableOnly || start===end) && staffViewsAvailable(currentSession.accessToken)
    const useLocalOnly = !!useRecentCopy || !navigator.onLine || (quotaPaused && !canReadSchedule)
    setLoading(!useLocalOnly)
    // IndexedDB가 느리거나 차단되어도 API 요청은 즉시 시작한다.
    const scope = (timetableOnly ? 'timetable/' : '') + start + '/' + end
    void readUserCache(name, scope).then(cached => {
      if (cached && (!dataRef.current || loadedRange.current !== key) && sequence === requestSequence.current && !controller.signal.aborted) {
        loadedRange.current = key; exactFromDevice.current = true; const marked = markDashboardCached(cached); dataRef.current = marked; setData(marked)
      }
    }).catch(() => undefined)
    if (useLocalOnly) {
      activeRequest.current = null; requestController.current = null
      lastRequest.current = { key: '', at: 0 }
      if (quotaPaused) setMessage(QUOTA_MESSAGE)
      if (!navigator.onLine || quotaPaused) setOffline(true)
      return
    }
    lastComplete.current = { key: '', at: 0 }
    const previousForRange = () => {
      const snapshot = preparedRef.current
      const coveringSnapshot = snapshot?.from === start && snapshot.to === end ? snapshot : null
      return preferredSnapshot(loadedRange.current === key ? dataRef.current : null, exactFromDevice.current, coveringSnapshot)
    }
    let direct:DashboardPayload|null=null
    try {
      const manual=!silent && !navigating
      if (canReadSchedule) {
        direct=await loadPersonalSchedule(name,currentSession.accessToken,start,end,manual,copy=>{
          if (sessionRef.current!==currentSession || currentSession.expiresAt<=Date.now()) return
          setSavedLessons({session:currentSession,copy})
          void writeUserCache(name,copy,'personal-v1/'+currentSession.expiresAt).catch(()=>{
            if (sequence===requestSequence.current) setCacheWarning('내 시간표를 기기에 저장하지 못했습니다.')
          })
        })
        if (sequence!==requestSequence.current || controller.signal.aborted) return
        if (direct && !timetableOnly) {
          const early=mergeDashboardWithCache(direct,previousForRange())
          loadedRange.current=key
          exactFromDevice.current=false
          dataRef.current=early
          setData(early)
          setOffline(false)
          setMessage('내 수업을 확인했습니다. 다른 일정을 불러오는 중입니다.')
        }
        if (quotaPaused && !(direct && timetableOnly)) throw new MobileQuotaError()
      }
      const fresh = (timetableOnly && direct) || await loadDashboard(name, currentSession.accessToken, start, end, controller.signal, previousForRange(), timetableOnly ? 'timetable' : 'dashboard', manual)
      if (sequence !== requestSequence.current) return
      if (!(direct && timetableOnly)) quotaRetryAt.current = 0
      setSavedDay(null)
      const previous = previousForRange()
      loadedRange.current = key
      const merged = mergeDashboardWithCache(fresh, previous)
      // A partial legacy response must not mix old changes with the direct timetable.
      if (direct && !timetableOnly && TIMETABLE_RESOURCE_KEYS.some(k=>fresh.bundle?.sourceStatus?.[k]?.state==='unavailable')) {
        merged.timetable=direct.timetable
        merged.changes=direct.changes
        if (merged.bundle?.sourceStatus && direct.bundle) {
          merged.bundle.teacherTimetable=direct.bundle.teacherTimetable
          merged.bundle.timetableChanges=direct.bundle.timetableChanges
          merged.bundle.timetableOverrides=direct.bundle.timetableOverrides
          for (const key of TIMETABLE_RESOURCE_KEYS) merged.bundle.sourceStatus[key]=direct.bundle.sourceStatus?.[key]
          delete merged.bundle.revision
        }
      }
      const additions = newEventFingerprints(previous, merged, name, today)
      if (additions.length) setNewKeys(current => [...new Set([...current, ...additions])])
      exactFromDevice.current = false; setData(merged); dataRef.current = merged
      if (!(direct && timetableOnly)) setReadyToken(currentSession.accessToken)
      const statuses = merged.bundle?.sourceStatus ?? {}
      const visibleStatuses = timetableOnly ? TIMETABLE_RESOURCE_KEYS.map(key => statuses[key]) : Object.values(statuses)
      const partial = visibleStatuses.some(status => status?.state === 'cached' || status?.state === 'unavailable')
      if (!partial) lastComplete.current = { key, at: lastRequest.current.at }
      setMessage(partial ? '일부 자료는 마지막 정상 조회 자료를 표시합니다.' : '')
      setOffline(false)
      setCacheWarning('')
      // 캐시 저장 실패는 정상 API 응답을 오프라인/연결 실패로 바꾸지 않는다.
      if (!previous?.bundle?.revision || previous.bundle.revision!==fresh.bundle?.revision) void writeUserCache(name, merged, scope).catch(() => {
        if (sequence === requestSequence.current) setCacheWarning('최신 자료를 조회했지만 이 기기에 저장하지 못했습니다. 인터넷 연결 중에는 계속 볼 수 있습니다.')
      })
    } catch (error) {
      if (sequence !== requestSequence.current) return
      if (isSessionExpiredError(error)) { clearSession(SESSION_EXPIRED_MESSAGE); return }
      const fallback = loadedRange.current === key ? dataRef.current : null
      if (direct && fallback) {
        void writeUserCache(name,fallback,scope).catch(()=>{
          if (sequence===requestSequence.current) setCacheWarning('시간표를 이 기기에 저장하지 못했습니다.')
        })
        if (error instanceof MobileQuotaError) {
          if (!quotaPaused) quotaRetryAt.current=Date.now()+5*60*1000
          setReadyToken('')
        }
        setMessage('내 수업을 확인했습니다. 다른 일정은 최신 자료를 확인하지 못했습니다.')
        setOffline(false)
        return
      }
      if (fallback) {
        const marked = markDashboardCached(fallback); setData(marked); dataRef.current = marked
      }
      if (error instanceof MobileQuotaError) {
        if (!quotaPaused) quotaRetryAt.current = Date.now() + 5 * 60 * 1000
        setReadyToken('')
        setMessage(QUOTA_MESSAGE)
      } else setMessage(error instanceof MobileRequestTimeoutError ? error.message : '학교 공유 자료를 불러오지 못했습니다. 잠시 후 다시 확인해 주세요.')
      setOffline(true)
    } finally {
      if (sequence === requestSequence.current) {
        activeRequest.current = null; requestController.current = null; setLoading(false)
      }
    }
  }, [clearSession, start, end, today, rangeKey, timetableOnly])

  useEffect(() => { if (session && !visualMode) void refresh(session.name, false, true) }, [session, refresh])
  useEffect(() => {
    if (!session || visualMode) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(session.name, true)
    }, AUTO_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh, session])
  useEffect(() => {
    if (!session || visualMode) return
    const updateAndRefresh = () => {
      const resumedAt = new Date()
      setNow(resumedAt)
      // 날짜가 바뀌었다면 새 범위로 렌더된 effect가 한 번만 조회한다.
      if (schoolClock(resumedAt).date === today) void refresh(session.name, true)
    }
    const online = () => { if (Date.now() >= quotaRetryAt.current) setOffline(false); updateAndRefresh() }
    const offlineHandler = () => setOffline(true)
    const visible = () => { if (document.visibilityState === 'visible') updateAndRefresh() }
    window.addEventListener('online', online); window.addEventListener('offline', offlineHandler); window.addEventListener('pageshow', updateAndRefresh); document.addEventListener('visibilitychange', visible)
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', offlineHandler); window.removeEventListener('pageshow', updateAndRefresh); document.removeEventListener('visibilitychange', visible) }
  }, [refresh, session, today])

  const login = async (rawName: string, password: string) => {
    const name = rawName.trim()
    if (!name) return '이름을 입력해 주세요.'
    try {
      const verified = await verifyViewer(name, password)
      if (!verified.verified || !verified.accessToken) return '이름 또는 공통 비밀번호가 올바르지 않습니다.'
      const expiresAt = Date.parse(verified.expiresAt)
      const next: MobileSession = { name, accessToken: verified.accessToken, expiresAt: Number.isFinite(expiresAt) ? expiresAt : Date.now() + SESSION_MS }
      try { localStorage.setItem(SESSION_KEY, JSON.stringify(next)) } catch { return '이 브라우저에서 로그인 상태를 저장할 수 없습니다. 저장소 설정을 확인해 주세요.' }
      dataRef.current = null; setData(null); setNewKeys([]); setSessionNotice(''); setCacheWarning('')
      sessionRef.current = next; setSession(next); return ''
    } catch (error) { return friendlyLoginError(error) }
  }
  useEffect(() => {
    const synchronize = (event: StorageEvent) => {
      if (event.key !== SESSION_KEY && event.key !== null) return
      const next = readSession().session, current=sessionRef.current
      if (next?.accessToken === current?.accessToken) return
      clearSession('',false)
      if(next){sessionRef.current=next;setSession(next)}
    }
    window.addEventListener('storage', synchronize)
    return () => window.removeEventListener('storage', synchronize)
  }, [clearSession])
  const logout = () => {
    const current = sessionRef.current
    clearSession()
    if (current) void secureReadAction('logoutMobileViewer', { viewerName: current.name, accessToken: current.accessToken }).catch(() => setSessionNotice('이 기기에서 로그아웃했습니다. 서버 종료를 확인할 수 없습니다.'))
  }
  const closeAttendance = useCallback(() => {
    attendanceRosterController.current?.abort()
    attendanceRosterController.current = null
    setSelectedAttendancePeriod(null)
    setAttendanceRoster(null)
    setAttendanceRosterLoading(false)
    setAttendanceRosterError('')
  }, [])
  const openAttendance = useCallback(async (summary: MobileAttendanceSummary) => {
    const currentSession = sessionRef.current
    if (!currentSession) return
    attendanceRosterController.current?.abort()
    const controller = new AbortController()
    attendanceRosterController.current = controller
    setSelectedAttendancePeriod(summary.period)
    setAttendanceRoster(null)
    setAttendanceRosterError('')
    setAttendanceRosterLoading(true)
    try {
      const roster = await loadAttendanceRoster(currentSession.name, currentSession.accessToken, summary.date, summary.period, controller.signal)
      if (!controller.signal.aborted) setAttendanceRoster(roster)
    } catch (error) {
      if (controller.signal.aborted) return
      if (isSessionExpiredError(error)) { clearSession(SESSION_EXPIRED_MESSAGE); return }
      setAttendanceRosterError(error instanceof MobileRequestTimeoutError ? error.message : '수강생 명렬을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.')
    } finally {
      if (attendanceRosterController.current === controller) {
        attendanceRosterController.current = null
        setAttendanceRosterLoading(false)
      }
    }
  }, [clearSession])
  const toggleSource = (source: ScheduleSource) => setVisibility(current => {
    const next = { ...current, [source]: !current[source] }; localStorage.setItem(FILTER_KEY, JSON.stringify(next)); return next
  })

  if (!session) return <Login onLogin={login} notice={sessionNotice} />
  const allEvents = data ? collectEvents(data, session.name).filter(event => visibility[event.source]) : []
  const selectedEvents = allEvents.filter(event => event.date === selectedDate)
  const sharedMeals = data?.bundle?.meals ?? data?.bundle?.todayMeals ?? []
  const selectedMeals = sharedMeals.filter(meal => meal.date === selectedDate)
  const selectedAttendanceSummaries = selectedDate === today ? data?.bundle?.attendanceSummaries?.filter(item => item.date === selectedDate) ?? [] : []
  const selectedAttendance = selectedAttendanceSummaries.find(item => item.period === selectedAttendancePeriod) ?? null
  const teacher = data ? findTeacher(data.timetable, session.name) : null
  const selectedLessons = data ? timetableForDate(teacher, selectedDate, data.changes, session.name, data.bundle?.timetableOverrides ?? []) : []
  const selectedClassCount = selectedLessons.filter(lesson => Boolean(lesson.value)).length
  const selectedSpecialDay = getSpecialTimetableDay(selectedDate)
  const dateSet = view === 'today' ? [selectedDate] : view === 'week' ? range.thisWeek : range.nextWeek
  const heading = view === 'today' ? format(new Date(`${selectedDate}T12:00:00`), 'M월 d일 EEEE', { locale: ko }) : view === 'week' ? '이번 주 일정' : view === 'next' ? '다음 주 일정' : '주간 교사 시간표'
  const timetableStatus = summarizeStatus(data, ['timetable', 'changes', 'overrides'])
  const scheduleStatus = summarizeStatus(data, ['weekly', 'creative', 'gateDuty', 'mealDuty', 'committee', 'changes'])
  const mealStatus = summarizeStatus(data, ['meals'], '자료 없음')
  const displayedWeek = Array.from({ length: 5 }, (_, index) => ymd(addDays(new Date(`${range.from}T12:00:00`), 7 + weekOffset * 7 + index)))
  const weekLessons = timetableOnly && data && teacher ? displayedWeek.map(date => timetableForDate(teacher, date, data.changes, session.name, data.bundle?.timetableOverrides ?? [])) : []
  const weeklyPeriodCount = Math.max(7, ...weekLessons.map(lessons => lessons.length))
  const baseStatus = resourceStatus(data, 'timetable')
  const missingTeacherMessage = loading ? '교사 시간표를 확인하고 있습니다…'
    : baseStatus.state === 'unavailable' || baseStatus.state === 'cached' ? '이 기기에서 내 시간표를 확인할 수 없습니다. 인터넷 연결 후 새로고침해 주세요.'
    : '학교 시간표에 현재 로그인한 이름으로 배정된 수업이 없습니다.'
  const isNew = (event: MobileEvent) => newKeys.includes(eventFingerprint(event))
  const visibleNewCount = allEvents.filter(isNew).length
  const savedRange = fortnight.snapshot?.offlineRange
  const offlineLabels = { idle: '', loading: '14일치 일정을 기기에 저장하는 중…', ready: '오프라인 일정 저장 완료', partial: '오프라인 일정 저장을 마치지 못했습니다.', unavailable: '14일치 일정을 아직 저장하지 못했습니다.' }

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand-lockup"><span><img className="school-logo" src="./icon-192.png" alt="웅천고등학교 로고" /></span><div><p>웅천고등학교</p><strong>모바일 일정</strong></div></div>
      <TextScale surface="mobile" />
      <div className="header-actions"><a href="./ungcheon-mobile-install-guide.pdf" target="_blank" rel="noreferrer" aria-label="홈 화면 설치 안내서"><Download /></a><button aria-label="테마 전환" onClick={() => setTheme(value => value === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon /> : <Sun />}</button><button aria-label="로그아웃" onClick={logout}><LogOut /></button></div>
    </header>
    {(import.meta.env.MODE === 'preview' || typeof window !== 'undefined' && ['ungcheon-school-helper-mobile.web.app', 'ungcheon-school-helper-mobile.firebaseapp.com'].includes(window.location.hostname)) &&
      <a className="lab-preview-link" href="./attendance-lab.html">웅천고 도우미 실험실 <ChevronRight size={16} /></a>}
    <nav className="uc-shortcuts"><a href="./attendance-lab.html?current=1">현재 수업 출결</a><button onClick={()=>showCenter('work')}>업무센터 · 공지</button><button onClick={()=>showCenter('help')}>사용법 · 일과표</button></nav>
    {center && <Suspense fallback={<span>여는 중…</span>}><Center key={session.accessToken} name={session.name} help={center==='help'} onClose={()=>showCenter('')}
      request={async <T,>(action:string,body:Record<string,unknown>)=>{
        try{return await secureReadAction<T>(action,{...body,viewerName:session.name,accessToken:session.accessToken})}
        catch(e){if(isSessionExpiredError(e))clearSession(SESSION_EXPIRED_MESSAGE);throw e}
      }}/></Suspense>}
    <details className="pc-only-note"><summary>이용 안내 · 개인 업무·일정은 PC에서</summary><p>개인 업무와 개인 일정은 <strong>PC용 웅천고 업무도우미</strong>에서만 확인할 수 있습니다.</p></details>
    {(offline || message) && <div className="offline-note" aria-live="polite"><CloudOff size={16} /><span>{message === QUOTA_MESSAGE ? message + (data ? ' 이 기기에 저장된 이전 자료를 표시합니다.' : '') : offline && data ? '연결이 불안정해 마지막 정상 조회 자료를 표시합니다.' : message || '오프라인입니다. 이 기간의 저장 자료를 확인해 주세요.'}</span></div>}
    {cacheWarning && <div className="offline-note" role="status"><AlertTriangle size={16} /><span>{cacheWarning}</span></div>}
    {fortnight.status !== 'idle' && <div className="offline-download" role="status"><Download size={15} /><span>{offlineLabels[fortnight.status]}{savedRange && <> · {savedRange.from.slice(5).replace('-', '.')}~{savedRange.to.slice(5).replace('-', '.')}</>}</span>{(fortnight.status === 'partial' || fortnight.status === 'unavailable') && <button onClick={fortnight.retry}>다시 받기</button>}</div>}
    {data && <details className="data-health"><summary>자료 상태 · 시간표 <StatusBadge status={timetableStatus} /> <span>출처별 확인</span></summary><div className="resource-status-list">{(timetableOnly ? TIMETABLE_RESOURCE_KEYS : Object.keys(RESOURCE_LABELS) as MobileResourceKey[]).map(key => {
      const status = resourceStatus(data, key)
      return <div key={key}><b>{RESOURCE_LABELS[key]}</b><span className={`resource-state status-${status.state}`}>{status.state === 'fresh' ? '정상 조회' : status.state === 'empty' ? '등록 자료 없음' : status.state === 'cached' ? '이전 자료' : '확인 필요'}</span><small>정상 확인 {formatCheckedAt(status.lastSuccessAt)}{status.dataUpdatedAt && ` · 원본 갱신 ${formatCheckedAt(status.dataUpdatedAt)}`}{status.state === 'unavailable' && ` · 조회 시도 ${formatCheckedAt(status.lastAttemptAt)}`}</small></div>
    })}</div></details>}
    <nav className="view-tabs" aria-label="일정 범위"><button role="tab" aria-selected={view === 'today'} className={view === 'today' ? 'active' : ''} onClick={() => setView('today')}>날짜</button><button role="tab" aria-selected={view === 'timetable'} className={view === 'timetable' ? 'active' : ''} onClick={() => setView('timetable')}>주간 시간표</button><button role="tab" aria-selected={view === 'week' || view === 'next'} className={view === 'week' || view === 'next' ? 'active' : ''} onClick={() => setView('week')}>주간 일정</button></nav>
    {(view === 'week' || view === 'next') && <div className="week-navigation"><button aria-pressed={view === 'week'} onClick={() => setView('week')}>이번 주</button><strong>{start.slice(5)} ~ {end.slice(5)}</strong><button aria-pressed={view === 'next'} onClick={() => setView('next')}>다음 주</button></div>}
    <main className="content">
      <div className="section-heading"><div><p>{view === 'today' ? `${session.name} 선생님` : 'SCHEDULE'}</p><h1>{heading}</h1>{view === 'today' && <div className="today-stats"><span>수업 <b>{timetableStatus.state === 'unavailable' ? (loading ? '조회 중' : '미확인') : selectedClassCount}</b></span><span>일정 <b>{scheduleStatus.state === 'unavailable' ? (loading ? '조회 중' : '미확인') : selectedEvents.length}</b></span>{visibleNewCount > 0 && <span className="new-stat"><b>{visibleNewCount}</b> 새 소식</span>}</div>}</div><div className="section-tools"><button className="icon-button" aria-label="일정 종류 설정" aria-expanded={filterOpen} onClick={() => setFilterOpen(value => !value)}><Filter size={18} /></button><button className="icon-button refresh-button" aria-label={loading ? `자료 조회 중 ${refreshElapsed}초` : '새로고침'} aria-busy={loading} onClick={() => refresh(session.name)} disabled={loading}><RefreshCw className={loading ? 'spin' : ''} size={18} />{loading && <small className="refresh-elapsed">{refreshElapsed}초</small>}</button></div></div>
      {filterOpen && <section className="filter-panel"><h2>표시할 일정</h2><div className="filter-grid">{(Object.keys(SOURCE_LABELS) as ScheduleSource[]).map(source => <button key={source} className={visibility[source] ? 'selected' : ''} aria-pressed={visibility[source]} onClick={() => toggleSource(source)}><span>{visibility[source] && <Check size={13} />}</span>{SOURCE_LABELS[source]}</button>)}</div></section>}
      {!data && loading && <div className="loading-card">마지막 일정과 시간표를 확인하고 있습니다…</div>}
      {view === 'today' && <DateNavigator dates={previewDates} selected={selectedDate} today={today} onSelect={setSelectedDate} />}
      {!data && offline && !loading && <div className="empty">이 기기에 해당 기간의 저장 자료가 없어 수업과 일정을 확인할 수 없습니다.</div>}
      {data && view === 'today' && <>
        {selectedDate === today && timetableStatus.state !== 'unavailable' && <details className="focus-disclosure"><summary>현재·다음 수업 요약</summary><NowNextCard lessons={selectedLessons} events={selectedEvents} minuteOfDay={clock.minutes} /></details>}
        <section className="panel timetable-primary"><div className="panel-title"><div className="panel-icon"><Clock3 size={17} /></div><div><p>{selectedDate === today ? 'TODAY' : 'DAY PREVIEW'}</p><h2>{selectedDate === today ? '오늘의 교사 시간표' : '선택한 날의 교사 시간표'}</h2></div><StatusBadge status={timetableStatus} /></div>{selectedSpecialDay && <p className="special-timetable-note" role="note">{selectedSpecialDay.message}</p>}{!teacher && baseStatus.state === 'unavailable' ? <p className="empty" role="status">{missingTeacherMessage}</p> : <DailyTimeline lessons={selectedLessons} events={selectedEvents} attendance={selectedAttendanceSummaries} onOpenAttendance={openAttendance} onOpenEvent={setEventDetail} teacherFound={Boolean(teacher)} isNew={isNew} />}</section>
        <section className="panel"><div className="panel-title"><div className="panel-icon secondary"><CalendarDays size={17} /></div><div><p>{selectedDate === today ? 'TODAY' : 'DAY PREVIEW'}</p><h2>{selectedDate === today ? '오늘 일정' : '선택한 날의 일정'}</h2></div><StatusBadge status={scheduleStatus} /></div><div className="event-list">{selectedEvents.map(event => <EventCard key={event.id} event={event} onOpen={setEventDetail} isNew={isNew(event)} />)}{!selectedEvents.length && <div className="empty">{scheduleStatus.state === 'unavailable' ? '일정 자료를 확인하지 못했습니다.' : '표시할 일정이 없습니다.'}</div>}</div></section>
        <div className="week-switch">{message !== QUOTA_MESSAGE && (['meals','attendance'] as const).filter(key=>(key==='meals' || selectedDate===today) && ['cached','unavailable'].includes(data.bundle?.sourceStatus?.[key]?.state ?? '')).map(key=><button key={key} disabled={!!retrying || loading || !navigator.onLine} onClick={()=>void retrySource(key)}>{key==='meals'?'급식':'출결 요약'} 다시 확인</button>)}</div>
        <MealPanel meals={selectedMeals} status={mealStatus} isToday={selectedDate === today} />
      </>}
      {data && (view === 'week' || view === 'next') && <div className="day-stack">{dateSet.map(date => {
        const dayEvents = allEvents.filter(event => event.date === date)
        return <section className={`day-panel ${date === today ? 'today' : ''}`} key={date}><div className="day-heading"><strong>{format(new Date(`${date}T12:00:00`), 'M.d')}</strong><span>{format(new Date(`${date}T12:00:00`), 'EEE', { locale: ko })}</span><i>{missingDay(date) || scheduleStatus.state === 'unavailable' ? '—' : dayEvents.length}</i></div><div className="event-list">{dayEvents.map(event => <EventCard key={event.id} event={event} onOpen={setEventDetail} isNew={isNew(event)} />)}{!dayEvents.length && <div className="empty compact">{missingDay(date) ? '오프라인 저장 범위 밖' : scheduleStatus.state === 'unavailable' ? '일정 미확인' : '일정 없음'}</div>}</div></section>
      })}</div>}
      {data && view === 'timetable' && <section className="weekly-table"><div className="week-navigation"><button aria-label="이전 주 시간표" disabled={weekOffset <= -1} onClick={() => setWeekOffset(value => value - 1)}><ChevronLeft size={17} /></button><strong>{weekOffset === -1 ? '지난주' : weekOffset === 1 ? '다음 주' : '이번 주'} · {displayedWeek[0].slice(5)}~{displayedWeek[4].slice(5)}</strong><button aria-label="다음 주 시간표" disabled={weekOffset >= 1} onClick={() => setWeekOffset(value => value + 1)}><ChevronRight size={17} /></button><button onClick={() => setWeekOffset(0)}>이번 주</button></div>{!teacher ? <p className="empty" role="status">{missingTeacherMessage}</p> : <><div className="week-grid header"><span>교시</span>{displayedWeek.map((date, index) => <strong key={date}>{DAYS[index]}<small>{date.slice(5)}</small>{getSpecialTimetableDay(date) && <small className="special-weekday">{getSpecialTimetableDay(date)!.sourceWeekday} 시간표</small>}</strong>)}</div>{Array.from({ length: weeklyPeriodCount }, (_, periodIndex) => <div className="week-grid" key={periodIndex}><span>{periodIndex + 1}</span>{displayedWeek.map((date, dayIndex) => {
          if (missingDay(date)) return <div key={date} aria-label="오프라인 저장 범위 밖">{periodIndex === 0 ? '미저장' : '·'}</div>
          const lesson = weekLessons[dayIndex]?.[periodIndex]
          const parsed = parseSlot(lesson?.value ?? '')
          return <div key={date} className={lesson?.changed ? 'changed' : ''}><strong>{parsed.subject || (lesson?.value ? parsed.className : '—')}</strong>{parsed.subject && <small>{parsed.className}</small>}{lesson?.note && <em>{lesson.note}</em>}</div>
        })}</div>)}</>}</section>}
      {data?.cachedAt && <p className="updated-at">마지막 앱 조회 {format(new Date(data.cachedAt), 'M.d HH:mm')}</p>}
    </main>
    {eventDetail && <EventDetail event={eventDetail} onClose={() => setEventDetail(null)} />}
    {selectedAttendance && <AttendanceSheet key={`${selectedAttendance.date}-${selectedAttendance.period}`} summary={selectedAttendance} roster={attendanceRoster} loading={attendanceRosterLoading} error={attendanceRosterError} onRetry={() => void openAttendance(selectedAttendance)} onClose={closeAttendance} />}
  </div>
}

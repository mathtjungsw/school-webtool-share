import { addDays, format, startOfWeek } from 'date-fns'
import type { DailyTimetableOverride, DashboardPayload, LessonView, MealInfo, MobileEvent, ScheduleSource, TeacherTimetable, TimetableChange } from './types'
import { UNGCHEON_PERIOD_PLAN } from './shared/ungcheonSchedule'
import { getTimetableDayIndex, isCancelledGradePeriod } from './shared/specialTimetableDays'
import { applyTeacherOverrides, effectiveMobilePulledLessons } from './timetableOverrides'

export const DAYS = ['월', '화', '수', '목', '금']
export const SOURCE_LABELS: Record<ScheduleSource, string> = {
  weekly: '주간계획', creative: '창체', schoolEvent: '창체 학사일정', committee: '위원회 일정',
  gateDuty: '등교지도', mealDuty: '급식지도', timetableChange: '수업 변경', pulledLesson: '당김수업',
}
export const DEFAULT_VISIBILITY: Record<ScheduleSource, boolean> = {
  weekly: true, creative: true, schoolEvent: true, committee: true, gateDuty: true,
  mealDuty: true, timetableChange: true, pulledLesson: true,
}

export function ymd(date: Date) { return format(date, 'yyyy-MM-dd') }
export function schoolClock(date = new Date()) {
  const values: Record<string, string> = {}
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).forEach(part => { if (part.type !== 'literal') values[part.type] = part.value })
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    minutes: Number(values.hour) * 60 + Number(values.minute),
    seconds: Number(values.second),
  }
}
export function rangeForToday(today = new Date()) {
  const monday = startOfWeek(today, { weekStartsOn: 1 })
  return { from: ymd(addDays(monday, -7)), to: ymd(addDays(monday, 13)), thisWeek: Array.from({ length: 7 }, (_, index) => ymd(addDays(monday, index))), nextWeek: Array.from({ length: 7 }, (_, index) => ymd(addDays(monday, index + 7))) }
}

function minutesOf(value: string) {
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

export function sortMealsByType(meals: readonly MealInfo[]) {
  const rank = (value: string) => value.includes('조식') ? 0 : value.includes('중식') ? 1 : value.includes('석식') ? 2 : 3
  return [...meals].sort((a, b) => rank(a.mealType) - rank(b.mealType))
}

export interface MobileTimelineRow {
  id: string
  kind: 'before' | 'period' | 'break' | 'lunch' | 'after'
  label: string
  start: string
  end: string
  lesson?: LessonView
  events: MobileEvent[]
}

function eventRange(event: MobileEvent) {
  const text = [event.startTime, event.endTime].filter(Boolean).join('~') || event.time || event.title
  const matches = [...text.matchAll(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g)]
  const clock = (match: RegExpMatchArray) => `${match[1].padStart(2, '0')}:${match[2]}`
  let start = event.startTime || (matches[0] ? clock(matches[0]) : '')
  let end = event.endTime || (matches[1] ? clock(matches[1]) : '')
  let periodStart = Number.isInteger(event.periodStart) ? Number(event.periodStart) : 0
  let periodEnd = Number.isInteger(event.periodEnd) ? Number(event.periodEnd) : periodStart
  if (!start && event.source === 'creative') {
    if (!periodStart) {
      const periods = [...event.title.matchAll(/(?<!\d)([1-7])(?:\s*(?:~|～|〜|－|–|—|·|,)\s*([1-7]))?\s*교시/g)]
        .flatMap(match => [Number(match[1]), Number(match[2])].filter(value => Number.isInteger(value)))
      periodStart = periods.length ? Math.min(...periods) : 0
      periodEnd = periods.length ? Math.max(...periods) : 0
    }
    if (periodStart >= 1 && periodStart <= 7 && periodEnd >= periodStart && periodEnd <= 7) {
      const first = UNGCHEON_PERIOD_PLAN[periodStart - 1]
      const last = UNGCHEON_PERIOD_PLAN[periodEnd - 1]
      start = first?.start || ''
      end = last?.end || ''
    }
  }
  if (!start || !/^\d{2}:\d{2}$/.test(start) || (end && !/^\d{2}:\d{2}$/.test(end))) return null
  return { start, end: end && end > start ? end : start, point: !end || end <= start, periodStart, periodEnd }
}

export function buildMobileTimelineRows(lessons: LessonView[], events: MobileEvent[]): MobileTimelineRow[] {
  const timed = events.filter(event => event.source !== 'timetableChange' && event.source !== 'pulledLesson')
    .map(event => ({ event, range: eventRange(event) })).filter((item): item is { event: MobileEvent; range: NonNullable<ReturnType<typeof eventRange>> } => Boolean(item.range))
  if (!lessons.length) {
    return timed.map((item, index) => ({
      id: `timed-event-${item.event.id}-${index}`,
      kind: 'before',
      label: '시간 일정',
      start: item.range.start,
      end: item.range.end,
      events: [item.event],
    }))
  }
  const periods = UNGCHEON_PERIOD_PLAN.slice(0, Math.max(7, lessons.length))
  const first = periods[0]
  const last = periods[periods.length - 1]
  const overlaps = (start: string, end: string, period?: number) => timed.filter(item => {
    if (item.range.periodStart) {
      return period !== undefined && period >= item.range.periodStart && period <= item.range.periodEnd
    }
    return item.range.point
      ? item.range.start >= start && item.range.start < end
      : item.range.start < end && item.range.end > start
  }).map(item => item.event)
  const rows: MobileTimelineRow[] = []
  const before = timed.filter(item => item.range.start < first.start)
  if (before.length) rows.push({ id: 'before', kind: 'before', label: '수업 전', start: before.map(item => item.range.start).sort()[0], end: first.start, events: before.map(item => item.event) })
  periods.forEach((period, index) => {
    rows.push({ id: `period-${period.period}`, kind: 'period', label: `${period.period}교시`, start: period.start, end: period.end, lesson: lessons[index], events: overlaps(period.start, period.end, Number(period.period)) })
    const next = periods[index + 1]
    if (!next) return
    const gapEvents = overlaps(period.end, next.start)
    if (index === 3 || gapEvents.length) rows.push({ id: `gap-${period.period}`, kind: index === 3 ? 'lunch' : 'break', label: index === 3 ? '점심' : '쉬는 시간', start: period.end, end: next.start, events: gapEvents })
  })
  const after = timed.filter(item => item.range.point ? item.range.start >= last.end : item.range.end > last.end)
  if (after.length) rows.push({ id: 'after', kind: 'after', label: '수업 후', start: last.end, end: after.map(item => item.range.end).sort().at(-1) || last.end, events: after.map(item => item.event) })
  return rows
}

export interface LessonFocus {
  state: 'before' | 'during' | 'between' | 'after' | 'none'
  currentPeriod?: number
  currentLesson?: LessonView
  currentTime?: string
  nextPeriod?: number
  nextLesson?: LessonView
  nextStart?: string
  minutesUntil?: number
}

export function lessonFocus(lessons: LessonView[], minuteOfDay: number): LessonFocus {
  if (!lessons.length) return { state: 'none' }
  const activePlan = UNGCHEON_PERIOD_PLAN.slice(0, lessons.length)
  const currentPlan = activePlan.find(item => minuteOfDay >= minutesOf(item.start) && minuteOfDay < minutesOf(item.end))
  const nextPlan = activePlan.find(item => minutesOf(item.start) > minuteOfDay && Boolean(lessons[Number(item.period) - 1]?.value))
  const state: LessonFocus['state'] = currentPlan
    ? 'during'
    : minuteOfDay < minutesOf(activePlan[0].start)
      ? 'before'
      : minuteOfDay >= minutesOf(activePlan[activePlan.length - 1].end)
        ? 'after'
        : 'between'
  const currentPeriod = currentPlan ? Number(currentPlan.period) : undefined
  return {
    state,
    currentPeriod,
    currentLesson: currentPeriod ? lessons[currentPeriod - 1] : undefined,
    currentTime: currentPlan ? `${currentPlan.start}~${currentPlan.end}` : undefined,
    nextPeriod: nextPlan ? Number(nextPlan.period) : undefined,
    nextLesson: nextPlan ? lessons[Number(nextPlan.period) - 1] : undefined,
    nextStart: nextPlan?.start,
    minutesUntil: nextPlan ? Math.max(0, minutesOf(nextPlan.start) - minuteOfDay) : undefined,
  }
}
export function findTeacher(timetable: DashboardPayload['timetable'], name: string) {
  return timetable?.teachers.find(teacher => teacher.name.trim() === name.trim()) ?? null
}
export function parseSlot(value: string) {
  const lines = value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
  const raw = lines[0] ?? ''
  const match = raw.match(/^([1-3])0?(\d{1,2})$/)
  return { className: match ? `${match[1]}-${Number(match[2])}` : raw, subject: lines.slice(1).join(' · ') }
}
export function isApplied(change: TimetableChange, name: string) {
  return change.status === 'approved' || Boolean(change.status !== 'cancelled' && change.requesterAppliedAt && change.requesterName === name)
}
export function timetableForDate(teacher: TeacherTimetable | null, date: string, changes: TimetableChange[], teacherName: string, overrides: DailyTimetableOverride[] = []): LessonView[] {
  const dayIndex = getTimetableDayIndex(date)
  if (!teacher || dayIndex < 0 || dayIndex > 4) return []
  const pulledLessons = teacher.datedSlots?.[date] ? [] : effectiveMobilePulledLessons(teacher.pulledLessons ?? [], overrides)
  const hasEighth = pulledLessons.some(item => item.date === date && item.teacherName.trim() === teacherName.trim() && item.period === 8)
  const rawBase = Array.from({ length: 7 }, (_, index) => teacher.slots[dayIndex * 7 + index]?.value ?? '')
  const overrideBase = applyTeacherOverrides(teacher, date, rawBase, overrides)
  const dateCells = teacher.datedSlots?.[date]
  const lessons: LessonView[] = Array.from({ length: hasEighth ? 8 : 7 }, (_, index) => {
    const cell = dateCells?.[index]
    const note = dateCells ? (Array.isArray(cell) ? cell[1] : cell === undefined ? '수업 없음' : '학교 임시시간표') : ''
    return { period: index + 1, value: overrideBase[index] ?? '', ...(note ? {note, changed:true} : {}) }
  })
  pulledLessons.filter(item => item.teacherName.trim() === teacherName.trim()).forEach(item => {
    const from = item.originalDate === date && item.originalSlot?.match(/[월화수목금](\d+)/)
    if (from && lessons[Number(from[1])-1]) Object.assign(lessons[Number(from[1])-1], { value: '', changed: true, note: '당김 이동' })
    if (item.date !== date) return
    const cell = lessons[item.period - 1] ?? { period: item.period, value: '' }
    Object.assign(cell, { value: `${item.classLabel}\n${item.subject}`, changed: true, note: item.substituteTeacherName ? `당김 · ${item.substituteTeacherName} 보강` : '당김수업' })
    if (!lessons[item.period - 1]) lessons.push(cell)
  })
  changes.filter(item => isApplied(item, teacherName)).sort((a,b) => (a.respondedAt || a.createdAt || '').localeCompare(b.respondedAt || b.createdAt || '') || a.id.localeCompare(b.id)).forEach(change => {
    if (change.originalDate === date) {
      const cell = lessons[change.originalSlotIndex % 7]
      if (change.originalTeacher === teacherName) Object.assign(cell, { value: '', changed: true, note: `${change.kind === 'exchange' ? '교환' : '대강'} · ${change.replacementTeacher}` })
      if (change.replacementTeacher === teacherName) Object.assign(cell, { value: change.kind === 'exchange' ? `${change.replacementClass}\n${change.replacementSubject}` : `${change.originalClass}\n${change.originalSubject}`, changed: true, note: change.kind === 'exchange' ? '교환 수업' : '대강 수업' })
    }
    if (change.kind === 'exchange' && change.replacementDate === date) {
      const cell = lessons[change.replacementSlotIndex % 7]
      if (change.originalTeacher === teacherName) Object.assign(cell, { value: `${change.originalClass}\n${change.originalSubject}`, changed: true, note: '교환 수업' })
      if (change.replacementTeacher === teacherName) Object.assign(cell, { value: '', changed: true, note: `교환 · ${change.originalTeacher}` })
    }
  })
  return lessons.map(lesson => isCancelledGradePeriod(date, lesson.value, lesson.period)
    ? { period: lesson.period, value: '', changed: true, note: '3학년 오후 수업 없음' }
    : lesson)
}
export function collectEvents(data: DashboardPayload, name: string): MobileEvent[] {
  const events: MobileEvent[] = (data.bundle?.events ?? []).map((item, index) => ({ ...item, id: `bundle-${item.source}-${item.date}-${index}` }))
  data.committees.events.filter(event => event.memberNames.includes(name)).forEach(event => events.push({ id: `committee-${event.id}`, date: event.date, title: event.title, source: 'committee', label: event.committeeName, location: event.location, time: event.startTime, startTime: event.startTime, endTime: event.endTime }))
  data.changes.filter(item => isApplied(item, name)).forEach(item => {
    const title = item.kind === 'exchange' ? `수업 교환 · ${item.originalClass} ↔ ${item.replacementClass}` : `대강 · ${item.originalClass} ${item.originalSubject}`
    ;[...new Set([item.originalDate, item.replacementDate])].forEach(date => events.push({ id: `change-${item.id}-${date}`, date, title, source: 'timetableChange', label: item.status === 'approved' ? '승인된 수업 변경' : '우선 반영' }))
  })
  effectiveMobilePulledLessons(findTeacher(data.timetable,name)?.pulledLessons ?? [], data.bundle?.timetableOverrides ?? []).filter(item => item.teacherName.trim() === name.trim() && !isCancelledGradePeriod(item.date, item.classLabel, item.period)).forEach(item => events.push({ id: item.id, date: item.date, title: `${item.period}교시 ${item.classLabel} ${item.subject}`, source: 'pulledLesson', label: '당김수업' }))
  return events.sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
}

export function eventFingerprint(event: MobileEvent) {
  const normalize = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  return [event.source, event.date, normalize(event.time), normalize(event.label), normalize(event.title)].join('|')
}

export function newEventFingerprints(previous: DashboardPayload | null, current: DashboardPayload, name: string, fromDate: string) {
  if (!previous) return []
  const previousKeys = new Set(collectEvents(previous, name).map(eventFingerprint))
  return collectEvents(current, name)
    .filter(event => event.date >= fromDate)
    .map(eventFingerprint)
    .filter(key => !previousKeys.has(key))
}

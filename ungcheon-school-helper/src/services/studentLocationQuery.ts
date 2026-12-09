import { PULLED_LESSONS_2026 } from '../data/pulledLessons2026'
import { applyStudentLessonOverride, normalizeClassCode, temporaryStudentLesson } from './effectiveTimetable'
import { applyHelpClassLocation } from './helpClassSchedule'
import type { SharedStudentRoster, StudentRosterEntry } from './rosterAttendance'
import type { SchoolTimetable } from './schoolTimetable'
import { schoolTimetableSlotIndex, TIMETABLE_DAYS } from './schoolTimetable'
import type { SharedNeisSnapshot } from './sharedNeis'
import { getAcademicDayRule } from './teacherTimetableCalendar'
import { isCancelledGradePeriod, THIRD_GRADE_MORNING_ONLY } from './specialTimetableDays'
import type { PersonalTimetable, PersonalTimetableSlot, SharedStudentTimetable, StudentTimetableDay } from './studentTimetable'
import { canonicalStudentId, studentIdsMatch } from './studentId'
import type { TimetableChangeRequest } from './timetableChanges'
import { effectivePulledLessons, findStudentTimetableOverride, type DailyTimetableOverride } from './timetableOverrides'

export interface StudentLocationInputRow {
  rowNumber: number
  studentId: string
  name: string
}

export type StudentLocationValidation = 'normal' | 'homonym' | 'mismatch' | 'not_found' | 'empty'
export type StudentLocationScheduleState = 'normal' | 'changed' | 'review' | 'no_lesson'

export interface StudentSpecificLocationRow {
  key: string
  inputRowNumber: number
  inputStudentId: string
  inputName: string
  confirmedStudentId: string
  confirmedName: string
  grade: string
  className: string
  classLabel: string
  date: string
  day: string
  period: number
  subject: string
  classroom: string
  teacher: string
  source: string
  validation: StudentLocationValidation
  validationLabel: string
  scheduleState: StudentLocationScheduleState
  scheduleLabel: string
  message: string
}

interface StudentDirectoryEntry {
  roster: StudentRosterEntry
  timetable?: PersonalTimetable
}

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim()
const compact = (value: unknown) => clean(value).replace(/\s+/g, '')

function normalizeRosterStudent(student: StudentRosterEntry): StudentRosterEntry {
  return { ...student, studentId: canonicalStudentId(student.studentId) }
}

function timetableFallback(item: PersonalTimetable): StudentRosterEntry {
  return {
    studentId: canonicalStudentId(item.student.studentId),
    name: item.student.name,
    gender: '', remark: '', grade: item.student.grade, className: item.student.className,
    number: item.student.number, homeroomTeacher: '', assistantTeacher: '',
  }
}

export function buildStudentDirectory(dataset: SharedStudentTimetable | null, roster: SharedStudentRoster | null): StudentDirectoryEntry[] {
  const timetableById = new Map((dataset?.students ?? []).map(item => [canonicalStudentId(item.student.studentId), item]))
  const byId = new Map<string, StudentDirectoryEntry>()
  for (const student of roster?.students ?? []) {
    const normalized = normalizeRosterStudent(student)
    byId.set(normalized.studentId, { roster: normalized, timetable: timetableById.get(normalized.studentId) })
  }
  for (const timetable of dataset?.students ?? []) {
    const id = canonicalStudentId(timetable.student.studentId)
    if (!byId.has(id)) byId.set(id, { roster: timetableFallback(timetable), timetable })
  }
  return [...byId.values()].sort((a, b) => a.roster.studentId.localeCompare(b.roster.studentId, 'ko', { numeric: true }))
}

function labelValidation(value: StudentLocationValidation) {
  return { normal: '정상', homonym: '동명이인', mismatch: '학번·이름 불일치', not_found: '명렬 확인 필요', empty: '입력 확인 필요' }[value]
}

function resultShell(input: StudentLocationInputRow, date: string, day: string, period: number, validation: StudentLocationValidation, message: string): StudentSpecificLocationRow {
  return {
    key: `${input.rowNumber}-${validation}-${period}-${message}`,
    inputRowNumber: input.rowNumber, inputStudentId: input.studentId, inputName: input.name,
    confirmedStudentId: '', confirmedName: '', grade: '', className: '', classLabel: '',
    date, day, period, subject: '', classroom: '', teacher: '', source: '공유 학생 명렬',
    validation, validationLabel: labelValidation(validation), scheduleState: 'review', scheduleLabel: '확인 필요', message,
  }
}

function resolveInput(input: StudentLocationInputRow, directory: StudentDirectoryEntry[]) {
  const id = canonicalStudentId(input.studentId)
  const name = compact(input.name)
  const byId = input.studentId ? directory.filter(item => studentIdsMatch(item.roster.studentId, id)) : []
  const byName = input.name ? directory.filter(item => compact(item.roster.name) === name) : []
  if (!input.studentId && !input.name) return { entries: [] as StudentDirectoryEntry[], validation: 'empty' as const, message: '학번 또는 이름을 입력해 주세요.' }
  if (input.studentId && input.name) {
    if (byId.length === 1 && compact(byId[0].roster.name) === name) return { entries: byId, validation: 'normal' as const, message: '학번과 이름이 일치합니다.' }
    const entries = [...byId, ...byName.filter(item => !byId.some(idItem => idItem.roster.studentId === item.roster.studentId))]
    const idText = byId.map(item => `${item.roster.studentId} ${item.roster.name}`).join(', ') || '없음'
    const nameText = byName.map(item => `${item.roster.studentId} ${item.roster.name}`).join(', ') || '없음'
    return { entries, validation: entries.length ? 'mismatch' as const : 'not_found' as const, message: `학번 기준 학생: ${idText} / 이름 기준 후보: ${nameText}` }
  }
  if (input.studentId) return byId.length
    ? { entries: byId, validation: 'normal' as const, message: '학번으로 확인했습니다.' }
    : { entries: [], validation: 'not_found' as const, message: '입력한 학번을 공유 학생 명렬에서 찾지 못했습니다.' }
  if (!byName.length) return { entries: [], validation: 'not_found' as const, message: '입력한 이름을 공유 학생 명렬에서 찾지 못했습니다.' }
  return { entries: byName, validation: byName.length > 1 ? 'homonym' as const : 'normal' as const, message: byName.length > 1 ? `동명이인 ${byName.length}명을 모두 표시합니다.` : '이름으로 확인했습니다.' }
}

function parseSchoolSlot(value: string) {
  const lines = value.split(/\r?\n/).map(clean).filter(Boolean)
  const combined = lines.join(' ')
  const classMatch = combined.match(/(?:^|\s)([1-3]\d{2})(?:\s|$|[·._-])/)
  return { classCode: classMatch?.[1] ?? combined.slice(0, 3).replace(/\D/g, ''), text: combined }
}

function refineTeacher(slot: PersonalTimetableSlot | undefined, classLabel: string, slotIndex: number, timetable: SchoolTimetable | null) {
  if (!slot || !timetable || slotIndex < 0) return slot
  const wantedClass = normalizeClassCode(classLabel)
  const subjectTokens = [slot.subject, slot.raw].map(compact).filter(Boolean)
  const candidates = timetable.teachers.filter(teacher => {
    const value = teacher.slots[slotIndex]?.value ?? ''
    const parsed = parseSchoolSlot(value)
    if (normalizeClassCode(parsed.classCode) !== wantedClass) return false
    if (!subjectTokens.length) return true
    const compactValue = compact(parsed.text)
    return subjectTokens.some(token => compactValue.includes(token) || token.includes(compactValue.replace(/^\d{3}/, '')))
  })
  const teacher = candidates.length === 1 ? candidates[0].name : slot.teacher
  return { ...slot, teacher }
}

function matchingUnconfirmedChange(changes: TimetableChangeRequest[], classLabel: string, date: string, slotIndex: number) {
  const wanted = normalizeClassCode(classLabel)
  return changes.find(item => {
    if (item.status === 'approved' || ['cancelled', 'rejected'].includes(item.status)) return false
    const original = item.originalDate === date && item.originalSlotIndex === slotIndex && normalizeClassCode(item.originalClass) === wanted
    const replacement = item.kind === 'exchange' && item.replacementDate === date && item.replacementSlotIndex === slotIndex && normalizeClassCode(item.replacementClass) === wanted
    return original || replacement
  })
}

function pulledFor(classLabel: string, date: string, day: StudentTimetableDay, period: number, overrides: DailyTimetableOverride[]) {
  const wanted = normalizeClassCode(classLabel)
  const effective = effectivePulledLessons(PULLED_LESSONS_2026, overrides)
  const applied = effective.find(item => item.date === date && item.period === period && normalizeClassCode(item.classLabel) === wanted)
  if (applied) return { kind: 'applied' as const, item: applied }
  const moved = PULLED_LESSONS_2026.find((item, index) => {
    const changed = effective[index]
    return normalizeClassCode(item.classLabel) === wanted && (
      (item.originalDate === date && item.originalSlot === `${day}${period}`) ||
      (item.date === date && item.period === period && (changed.date !== item.date || changed.period !== item.period))
    )
  })
  return moved ? { kind: 'moved' as const, item: moved } : null
}

function locateStudent(entry: StudentDirectoryEntry, date: string, period: number, school: SchoolTimetable | null, neis: SharedNeisSnapshot | null, changes: TimetableChangeRequest[], overrides: DailyTimetableOverride[]) {
  if (isCancelledGradePeriod(date, entry.roster.grade, period)) {
    return { day: '', subject: '', classroom: '', teacher: '', source: '3학년 오전 수업 운영', state: 'no_lesson' as const, label: '수업 없음', message: THIRD_GRADE_MORNING_ONLY.message }
  }
  const rule = getAcademicDayRule(date)
  const targetDay = rule.sourceDayIndex >= 0 ? TIMETABLE_DAYS[rule.sourceDayIndex] : undefined
  const baseSource = entry.timetable ? '학생 개인시간표' : 'NEIS 학급시간표'
  if (rule.kind !== 'instruction' || !targetDay) return { day: '', subject: '', classroom: '', teacher: '', source: `학사일정 · ${rule.label}`, state: 'no_lesson' as const, label: '수업 없음', message: rule.label || '수업일이 아닙니다.' }
  const dailyOverride = findStudentTimetableOverride(overrides, date, entry.roster.grade, entry.roster.className, period)
  const sourceDate = dailyOverride?.action === 'copy' ? dailyOverride.sourceDate : date
  const sourceRule = getAcademicDayRule(sourceDate)
  const sourceDay = sourceRule.sourceDayIndex >= 0 ? TIMETABLE_DAYS[sourceRule.sourceDayIndex] : targetDay
  const sourcePeriod = dailyOverride?.action === 'copy' ? dailyOverride.sourcePeriod : period
  const personal = dailyOverride?.action === 'clear' ? undefined : entry.timetable?.slots[`${sourceDay}${sourcePeriod}`]
  const neisSlot = dailyOverride?.action === 'clear' ? undefined : neis?.timetables.find(item => item.date === sourceDate.replace(/-/g, '') && String(Number(item.grade)) === String(Number(entry.roster.grade)) && String(Number(item.classNm)) === String(Number(entry.roster.className)) && Number(item.period) === sourcePeriod)
  let slot: PersonalTimetableSlot | undefined = personal?.subject ? personal : neisSlot ? {
    day: targetDay, period, subject: neisSlot.subject, teacher: neisSlot.teacher, classroom: neisSlot.classroom,
    raw: '', selectedCourse: false,
  } : personal
  const slotIndex = schoolTimetableSlotIndex(sourceRule.sourceDayIndex, sourcePeriod)
  slot = refineTeacher(slot, `${entry.roster.grade}-${Number(entry.roster.className)}`, slotIndex, school)
  slot = temporaryStudentLesson(slot,school,date,period,entry.roster.grade+'-'+Number(entry.roster.className))
  const actualSlot = schoolTimetableSlotIndex(new Date(date+'T12:00:00').getDay()-1,period)
  const before = slot ? `${slot.subject}|${slot.teacher}|${slot.classroom}` : ''
  const unconfirmed = matchingUnconfirmedChange(changes, `${entry.roster.grade}-${Number(entry.roster.className)}`, date, actualSlot)
  slot = applyStudentLessonOverride(slot, `${entry.roster.grade}-${Number(entry.roster.className)}`, date, actualSlot, changes)
  let source = baseSource
  let state: StudentLocationScheduleState = 'normal'
  let label = '기본 시간표'
  let message = dailyOverride
    ? `공유 일일 시간표 예외를 적용했습니다.${dailyOverride.note ? ` (${dailyOverride.note})` : ''}`
    : rule.specialWeekdayLabel ? `${rule.specialWeekdayLabel}을 적용했습니다.` : ''
  if (dailyOverride) { source = `공유 일일 시간표 예외 · ${baseSource}`; state = 'changed'; label = '일일 예외 적용' }
  const pulled = pulledFor(`${entry.roster.grade}-${Number(entry.roster.className)}`, date, targetDay, period, overrides)
  if (pulled?.kind === 'applied') {
    slot = { day: targetDay, period, subject: pulled.item.subject, teacher: pulled.item.teacherName, classroom: '', raw: pulled.item.subject, selectedCourse: false }
    source = '당김수업 기록'; state = 'changed'; label = '변경 시간표 적용'; message = '당김수업이 반영되었습니다. 필요하면 원자료를 확인해 주세요.'
  } else if (pulled?.kind === 'moved') {
    slot = undefined; source = '당김수업 기록'; state = 'changed'; label = '변경 시간표 적용'; message = '이 수업은 다른 날짜로 당겨 운영되어 현재 교시는 수업 없음으로 처리했습니다.'
  } else if (slot && 'effectiveChange' in slot) {
    source = '승인된 교환·대강'; state = 'changed'; label = '변경 시간표 적용'; message = '수업 교체·대강 변경사항이 반영되었습니다. 필요하면 원자료를 확인해 주세요.'
  } else if (before && slot && before !== `${slot.subject}|${slot.teacher}|${slot.classroom}`) {
    source = '승인된 변경 기록'; state = 'changed'; label = '변경 시간표 적용'
  } else if (rule.specialWeekdayLabel) {
    source = `${baseSource} · ${rule.specialWeekdayLabel}`; state = 'changed'; label = '특정 요일 시간표 적용'
  }
  if (unconfirmed) {
    state = 'review'; label = unconfirmed.requesterAppliedAt ? '나만 우선 반영 · 확인 필요' : '승인 대기 · 확인 필요'
    message = `${label}: 학생 전체에 확정 반영되지 않은 변경 요청입니다. 기본 시간표를 표시하므로 원자료를 확인해 주세요.`
  }
  slot = applyHelpClassLocation(slot, entry.roster, sourceDay, sourcePeriod)
  if (slot && 'helpClass' in slot) {
    source = `${source} · 도움반 개인시간표`
    message = [message, '색칠된 도움반 개인시간표에 따라 위치를 도움반으로 표시했습니다.'].filter(Boolean).join(' ')
  }
  if (!slot?.subject) return { day: targetDay, subject: '', classroom: '', teacher: '', source, state: state === 'review' ? state : 'no_lesson' as const, label: state === 'review' ? label : '수업 없음', message: message || '등록된 수업이 없습니다.' }
  const classroom = slot.classroom || `${entry.roster.grade}-${Number(entry.roster.className)}반 교실`
  return { day: targetDay, subject: slot.subject, classroom: classroom || '위치 미확정', teacher: slot.teacher || '담당 교사 미확정', source, state, label, message }
}

export function buildStudentSpecificLocationRows(options: {
  inputs: StudentLocationInputRow[]
  date: string
  periods: number[]
  dataset: SharedStudentTimetable | null
  roster: SharedStudentRoster | null
  schoolTimetable: SchoolTimetable | null
  sharedNeis: SharedNeisSnapshot | null
  changes: TimetableChangeRequest[]
  timetableOverrides?: DailyTimetableOverride[]
}): StudentSpecificLocationRow[] {
  const directory = buildStudentDirectory(options.dataset, options.roster)
  const periods = [...new Set(options.periods)].filter(period => period >= 1 && period <= 7).sort((a, b) => a - b)
  const rule = getAcademicDayRule(options.date)
  const day = rule.sourceDayIndex >= 0 ? TIMETABLE_DAYS[rule.sourceDayIndex] : ''
  return options.inputs.flatMap(input => {
    const resolved = resolveInput(input, directory)
    if (!resolved.entries.length) return periods.map(period => resultShell(input, options.date, day, period, resolved.validation, resolved.message))
    return resolved.entries.flatMap(entry => periods.map(period => {
      const located = locateStudent(entry, options.date, period, options.schoolTimetable, options.sharedNeis, options.changes, options.timetableOverrides ?? [])
      return {
        key: `${input.rowNumber}-${entry.roster.studentId}-${period}`,
        inputRowNumber: input.rowNumber, inputStudentId: input.studentId, inputName: input.name,
        confirmedStudentId: entry.roster.studentId, confirmedName: entry.roster.name,
        grade: entry.roster.grade, className: entry.roster.className, classLabel: `${entry.roster.grade}-${Number(entry.roster.className)}`,
        date: options.date, day: located.day, period,
        subject: located.subject || '수업 없음', classroom: located.subject ? located.classroom || '위치 미확정' : '-', teacher: located.subject ? located.teacher || '담당 교사 미확정' : '-',
        source: located.source, validation: resolved.validation, validationLabel: labelValidation(resolved.validation),
        scheduleState: located.state, scheduleLabel: located.label,
        message: [resolved.message, located.message].filter(Boolean).join(' '),
      }
    }))
  })
}

import type { SchoolTimetable, TeacherTimetable, SchoolTimetableSlot } from './schoolTimetable'
import type { TimetableChangeRequest } from './timetableChanges'
import type { TimetablePlanEntry } from './timetablePlan'
import type { DailyTimetableOverride } from './timetableOverrides'
import type { PulledLesson } from './pulledLessons'
import { buildCompositeTeacherDay, weekDates } from './teacherTimetableCalendar'
import { parseLessonCell, PERIODS_PER_DAY, TIMETABLE_DAYS } from './timetableGrid'
import { getTimetableDayIndex } from './specialTimetableDays'
import { validateSchoolData } from './schoolDataValidation'

export interface ExchangeSlot extends SchoolTimetableSlot { badge: string }
export interface ExchangeWeek extends Omit<SchoolTimetable, 'teachers'> {
  dates: string[]
  teachers: (Omit<TeacherTimetable,'slots'> & { slots: ExchangeSlot[] })[]
}
export function isDecemberPlanDate(date: string) {
  return ['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-28'].includes(date)
}

export function buildExchangeWeek(table: SchoolTimetable, monday: string, changes: TimetableChangeRequest[], pulled: PulledLesson[], overrides: DailyTimetableOverride[]): ExchangeWeek {
  const dates = weekDates(monday)
  const approved = changes.filter(change => change.status === 'approved')
  const closed = new Set<string>()
  for (const rule of overrides.filter(r => r.active && !r.targetClass && !r.targetGrade && !r.id.startsWith('dated-plan/') && r.action !== 'move_pulled')
    .sort((a,b)=>a.updatedAt.localeCompare(b.updatedAt))) {
    const key = rule.date + '/' + rule.targetPeriod
    if (rule.action === 'clear') closed.add(key)
    else closed.delete(key)
  }
  const teachers = table.teachers.map(teacher => {
    const slots = dates.flatMap(date => {
      const day = buildCompositeTeacherDay(table, teacher.name, date, approved, pulled, overrides)
      const dated = teacher.datedSlots?.[date]
      const pending = changes.filter(change => change.status === 'pending' && [change.originalTeacher,change.replacementTeacher].includes(teacher.name))
      return day.lessons.map(lesson => {
        const period = lesson.period
        const value = lesson.value.trim()
        let source: SchoolTimetableSlot | undefined = teacher.slots[day.rule.sourceDayIndex * PERIODS_PER_DAY + period - 1]
        let badge = lesson.badge
        let locked = day.rule.kind !== 'instruction'
        if (locked) badge = day.rule.label || '수업 없음'
        if (isDecemberPlanDate(date) && !dated) { locked = true; badge = '임시 배정 미확인' }
        if (dated) {
          const raw = dated[period - 1]
          const field = Array.isArray(raw) ? raw[0] : raw
          const tag = Array.isArray(raw) ? raw[1] : ''
          const grade = field?.match(/^([123])[-_]?\d/)?.[1]
          const plan = teacher.datedPlanDays?.[date]
          const sourceKey = plan?.[grade === '3' ? 1 : 0]?.[period - 1]
          const sourceSlot = sourceKey?.match(/^([월화수목금]) (\d)$/)
          source = sourceSlot && field ? teacher.slots[TIMETABLE_DAYS.indexOf(sourceSlot[1] as typeof TIMETABLE_DAYS[number]) * 7 + Number(sourceSlot[2]) - 1] : undefined
          if (raw === undefined || tag === '출장' || tag === '보강 배정 완료' || tag === '공통 활동') locked = true
          if (raw === undefined) badge = '수업 없음'
        }
        const group = parseLessonCell(value).className
        const manual = overrides.filter(rule => rule.active && rule.date === date && rule.targetPeriod === period && rule.action === 'copy' && !rule.id.startsWith('dated-plan/'))
          .filter(rule => (!rule.targetGrade || group.startsWith(rule.targetGrade+'-')) && (!rule.targetClass || group === rule.targetGrade+'-'+Number(rule.targetClass)))
          .sort((a,b) => Number(Boolean(b.targetClass))-Number(Boolean(a.targetClass)) || Number(Boolean(b.targetGrade))-Number(Boolean(a.targetGrade)) || b.updatedAt.localeCompare(a.updatedAt))[0]
        if (manual) source = teacher.slots[getTimetableDayIndex(manual.sourceDate)*7 + manual.sourcePeriod - 1]
        if (value === '출장') { locked = true; badge = '출장' }
        if (closed.has(date + '/' + period)) { locked = true; badge = '전교 수업 없음' }
        if (!value && lesson.source === 'substitution') { locked = true; badge = '대강 배정 완료' }
        if (lesson.warning) { locked = true; badge = lesson.warning }
        if (pending.some(change => (change.originalDate === date && change.originalSlotIndex % 7 + 1 === period)
          || (change.replacementDate === date && change.replacementSlotIndex % 7 + 1 === period))) {
          locked = true; badge = '승인 대기'
        }
        // A color restriction on a lesson prevents exchange only, not requesting cover.
        const unavailable = locked ? badge || '배정 불가' : ''
        if (!locked && value && source?.locked) { locked = true; badge = '원 시간표의 교환 제한' }
        return { value, locked, badge, unavailable }
      })
    })
    return { ...teacher, slots }
  })
  for (let index=0; index<dates.length*PERIODS_PER_DAY; index++) {
    const groups = new Map<string,ExchangeSlot[]>()
    for (const teacher of teachers) {
      const slot = teacher.slots[index]
      const group = parseLessonCell(slot.value).className
      if (!/^[1-3]-\d+$/.test(group)) continue
      const assignments = groups.get(group) ?? []
      assignments.push(slot)
      groups.set(group,assignments)
    }
    for (const assignments of groups.values()) if (assignments.length>1) {
      for (const slot of assignments) {
        slot.locked=true
        slot.badge=slot.unavailable || '같은 학급에 여러 수업 · 수강생 확인 필요'
      }
    }
  }
  return { ...table, teachers, dates }
}

export function exchangeBlockReason(left: ExchangeWeek, right: ExchangeWeek, a: number, i: number, b: number, j: number): string {
  const own = left.teachers[a]?.slots[i], other = right.teachers[b]?.slots[j]
  if (!own || !other || a === b) return '서로 다른 두 교사의 수업을 선택하세요.'
  if (left.dates[Math.floor(i/7)] === right.dates[Math.floor(j/7)] && i%7 === j%7) return '같은 날짜·교시입니다.'
  if (own.locked || other.locked) return (own.locked ? own.badge : other.badge) || '교환 제한 교시입니다.'
  if (!own.value || !other.value) return '두 교시 모두 수업이 있어야 합니다.'
  const ownLesson = parseLessonCell(own.value), otherLesson = parseLessonCell(other.value)
  const group = ownLesson.className
  if (!/^[1-3]-\d+$/.test(group)) return '실명 또는 활동명만으로 같은 학급을 확인할 수 없습니다.'
  if (group !== otherLesson.className) return '두 수업의 학급이 다릅니다.'
  const band = (subject:string) => subject.match(/^([A-Z][0-9]*)[_가-힣]/)?.[1] ?? ''
  if (band(ownLesson.subject)!==band(otherLesson.subject)) return '이동수업 편성 그룹이 다릅니다.'
  const incoming = left.teachers[b].slots[i], outgoing = right.teachers[a].slots[j]
  if (incoming.value || incoming.locked) return '상대 선생님이 내 수업 시간에 들어올 수 없습니다.'
  if (outgoing.value || outgoing.locked) return '내가 상대 수업 시간에 들어갈 수 없습니다.'
  return ''
}

export function exchangeCandidates(left: ExchangeWeek, right: ExchangeWeek, a: number, i: number) {
  return right.teachers.flatMap((teacher,b) => b === a ? [] : teacher.slots.flatMap((slot,j) =>
    slot.value && !exchangeBlockReason(left,right,a,i,b,j) ? [{partnerTeacherIndex:b,partnerSlotIndex:j}] : []))
}

// Called inside the existing server write transaction at request and approval time.
export function validateExchangeEntry(table: SchoolTimetable, entry: TimetablePlanEntry, approved: TimetableChangeRequest[], pulled: PulledLesson[], overrides: DailyTimetableOverride[]) {
  if (!table) throw Error('학교 시간표를 확인할 수 없습니다.')
  validateSchoolData('timetable',table)
  if (entry.kind !== 'exchange' && entry.kind !== 'substitution') throw Error('수업 변경 종류를 확인하세요.')
  if (![entry.originalDate,entry.replacementDate].every(date=>/^\d{4}-\d{2}-\d{2}$/.test(date))) throw Error('수업 날짜를 확인하세요.')
  const teachers = [entry.originalTeacher,entry.replacementTeacher].map(name => table.teachers.find(t => t.name === name))
  if (!teachers[0] || !teachers[1]) throw Error('교사 배정이 바뀌었습니다. 수업을 다시 선택하세요.')
  const ownIndex = table.teachers.indexOf(teachers[0]), otherIndex = table.teachers.indexOf(teachers[1])
  const left = buildExchangeWeek(table, entry.originalDate, approved, pulled, overrides)
  if (entry.kind === 'substitution') {
    const slot = entry.originalSlotIndex
    if (entry.originalDate !== entry.replacementDate || !Number.isInteger(slot) || slot !== entry.replacementSlotIndex ||
        left.dates[Math.floor(slot/7)] !== entry.originalDate) throw Error('대강은 원 수업과 같은 날짜·교시로 선택하세요.')
    const reason = substitutionBlockReason(left,ownIndex,slot,otherIndex)
    if (reason) throw Error('대강 불가 · ' + reason)
    const own = parseLessonCell(left.teachers[ownIndex].slots[slot].value)
    if (own.className !== entry.originalClass || own.subject !== entry.originalSubject ||
        (entry.replacementClass && own.className !== entry.replacementClass) ||
        (entry.replacementSubject && own.subject !== entry.replacementSubject)) {
      throw Error('대강할 수업이 바뀌었습니다. 최신 시간표에서 다시 선택하세요.')
    }
    return
  }
  const right = left.dates.includes(entry.replacementDate) ? left : buildExchangeWeek(table,entry.replacementDate,approved,pulled,overrides)
  const i = entry.originalSlotIndex, j = entry.replacementSlotIndex
  if (!Number.isInteger(i) || !Number.isInteger(j) || left.dates[Math.floor(i/7)] !== entry.originalDate || right.dates[Math.floor(j/7)] !== entry.replacementDate) throw Error('선택한 날짜와 수업 요일을 다시 확인하세요.')
  const reason = exchangeBlockReason(left,right,ownIndex,i,otherIndex,j)
  if (reason) throw Error('교환 불가 · ' + reason)
  const own = parseLessonCell(left.teachers[ownIndex].slots[i].value), other = parseLessonCell(right.teachers[otherIndex].slots[j].value)
  if (own.className !== entry.originalClass || own.subject !== entry.originalSubject || other.className !== entry.replacementClass || other.subject !== entry.replacementSubject) throw Error('수업 배정이 바뀌었습니다. 최신 시간표에서 다시 선택하세요.')
}

export function substitutionBlockReason(table: SchoolTimetable, original: number, slot: number, replacement: number) {
  const source = table.teachers[original]?.slots[slot]
  const target = table.teachers[replacement]?.slots[slot]
  if (!source || !target || original === replacement) return '두 교사와 수업 교시를 확인하세요.'
  if (source.unavailable || !source.value.trim()) return source.unavailable || '원 수업이 없습니다.'
  if (target.unavailable || target.locked || target.value.trim()) return target.unavailable || '상대 교사가 해당 교시에 공강이 아닙니다.'
  return ''
}

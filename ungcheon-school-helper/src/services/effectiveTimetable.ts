import type { PersonalTimetableSlot } from './studentTimetable'
import type { SchoolTimetable } from './schoolTimetable'
import { parseLessonCell } from './timetableGrid'
import type { TimetableChangeRequest } from './timetableChanges'

export interface EffectiveLessonOverride {
  date: string
  slotIndex: number
  className: string
  subject: string
  teacher: string
  changeId: string
  kind: TimetableChangeRequest['kind']
}

export function approvedLessonOverrides(changes: TimetableChangeRequest[]): EffectiveLessonOverride[] {
  return changes.filter(item => item.status === 'approved').sort((a,b) => (b.respondedAt || b.createdAt || '').localeCompare(a.respondedAt || a.createdAt || '') || b.id.localeCompare(a.id)).flatMap(item => {
    const first: EffectiveLessonOverride = {
      date: item.originalDate, slotIndex: item.originalSlotIndex, className: item.originalClass,
      subject: item.kind === 'exchange' ? item.replacementSubject : item.originalSubject, teacher: item.replacementTeacher, changeId: item.id, kind: item.kind,
    }
    if (item.kind !== 'exchange') return [first]
    return [first, {
      date: item.replacementDate, slotIndex: item.replacementSlotIndex, className: item.replacementClass,
      subject: item.originalSubject, teacher: item.originalTeacher, changeId: item.id, kind: item.kind,
    }]
  })
}

export function normalizeClassCode(value: string) {
  const digits = value.replace(/\D/g, '')
  if (digits.length === 3) return digits
  const dashed = value.match(/^([1-3])-(\d{1,2})/)
  return dashed ? `${dashed[1]}${String(Number(dashed[2])).padStart(2, '0')}` : digits
}

// Resolve the teacher's December assignment before applying later approved exchanges.
export function temporaryStudentLesson(slot:PersonalTimetableSlot|undefined, table:SchoolTimetable|null, date:string, period:number, className:string) {
  if (!slot || !table?.teachers.some(t=>t.datedSlots?.[date])) return slot
  const canonical = (text:string)=>text.replace(/[\\s_]/g,'')
  const matches = table.teachers.flatMap(t=>{
    const raw=t.datedSlots?.[date]?.[period-1]
    const lesson=parseLessonCell((Array.isArray(raw)?raw[0]:raw)||'')
    if (!lesson.subject) return []
    if (!slot.selectedCourse) return lesson.className===className ? [{teacher:t.name,subject:lesson.subject}] : []
    // The full subject contains the elective band. A room alone is ambiguous.
    const roomMatch = canonical(lesson.className)===canonical(slot.classroom || className)
    const subjectMatch = canonical(lesson.subject)===canonical(slot.subject) || canonical(lesson.subject)===canonical((slot.group||'')+slot.subject)
    return roomMatch && subjectMatch ? [{teacher:t.name,subject:slot.subject}] : []
  })
  return matches.length===1 ? {...slot,...matches[0]} : slot
}

export function applyStudentLessonOverride(
  slot: PersonalTimetableSlot | undefined,
  classLabel: string,
  date: string,
  slotIndex: number,
  changes: TimetableChangeRequest[],
) {
  if (!slot) return undefined
  const classCode = normalizeClassCode(classLabel)
  const override = approvedLessonOverrides(changes).find(item =>
    item.date === date && item.slotIndex === slotIndex && normalizeClassCode(item.className) === classCode,
  )
  return override ? { ...slot, subject: override.subject || slot.subject, teacher: override.teacher, effectiveChange: true } : slot
}


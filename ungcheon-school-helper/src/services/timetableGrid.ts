export const TIMETABLE_DAYS = ['월', '화', '수', '목', '금'] as const
export const PERIODS_PER_DAY = 7

export function parseLessonCell(value: string) {
  const [raw = '', ...subjects] = value.split(/\r?\n/).map(part => part.trim()).filter(Boolean)
  const match = raw.match(/^([1-3])[-_]?0?(\d{1,2})$/)
  return { className: match ? `${match[1]}-${Number(match[2])}` : raw, subject: subjects.join(' · ') }
}

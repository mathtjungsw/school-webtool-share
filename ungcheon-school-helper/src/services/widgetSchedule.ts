import { getSchoolTimetable, getTimetableOverrides, peekHubData, restoreWidgetScheduleCache, subscribeHubResource, widgetScheduleStatus } from './schoolHub'
import { buildCompositeTeacherDay, type CompositeTeacherDay } from './teacherTimetableCalendar'
import { listPulledLessonsForTeacher, type PulledLesson } from './pulledLessons'
import { timetableChangesKey, type TimetableChangeRequest } from './timetableChanges'
import type { DailyTimetableOverride } from './timetableOverrides'
import type { SchoolTimetable, TeacherTimetable } from './schoolTimetable'

type PersonalResponse = {
  ok: boolean
  code?: string
  checkedAt?: number
  data?: {
    from: string
    to: string
    teacherTimetable: TeacherTimetable & { pulledLessons: PulledLesson[] }
    timetableChanges: TimetableChangeRequest[]
    timetableOverrides: DailyTimetableOverride[]
  }
}

export type WidgetDays = { today: CompositeTeacherDay; next: CompositeTeacherDay | null; saved: boolean; checkedAt: number }

// Keep the personal view atomic. In particular, never apply school-wide changes
// a second time over an already composed personal timetable.
export async function loadWidgetDays(
  name: string, today: string, target: string, force: boolean,
  changes: Promise<TimetableChangeRequest[]>, current: () => boolean,
  display: (days: WidgetDays | null) => void, watch: (unsubscribe: () => void) => void,
) {
  let publishedAt = -1
  let acceptLocal = true
  let sharedStarted = false
  const key = timetableChangesKey(name)
  function publish(teacher: TeacherTimetable, pulled: PulledLesson[], edits: TimetableChangeRequest[],
    overrides: DailyTimetableOverride[], saved: boolean, checkedAt: number, coversTarget: boolean) {
    if (!current() || (saved && checkedAt < publishedAt)) return
    const day = (date: string) => buildCompositeTeacherDay({ teachers: [teacher] }, name, date, edits, pulled, overrides)
    display({ today: day(today), next: coversTarget ? day(target) : null, saved, checkedAt })
    publishedAt = checkedAt
  }
  function personal(response: PersonalResponse | null, saved: boolean) {
    const view = response?.data
    if (!response?.ok || !view || !view.from || !view.to || today < view.from || today > view.to ||
        view.teacherTimetable?.name !== name || view.teacherTimetable.slots?.length !== 35 ||
        !Array.isArray(view.teacherTimetable.pulledLessons) || !Array.isArray(view.timetableChanges) ||
        !Array.isArray(view.timetableOverrides)) return false
    const covers = target >= view.from && target <= view.to
    publish(view.teacherTimetable, view.teacherTimetable.pulledLessons, view.timetableChanges, view.timetableOverrides,
      saved, response.checkedAt ?? 0, covers)
    return covers
  }
  const read = (saved: boolean) => window.electron.schoolHubRequest({ action: 'readMySchedule', saved, manual: !saved && force })
    .catch(() => null) as Promise<PersonalResponse | null>
  const local = read(true).then(async result => {
    if (!current() || !acceptLocal || personal(result, true) || sharedStarted) return
    await restoreWidgetScheduleCache(key)
    if (acceptLocal && current()) renderShared()
  }).catch(() => undefined)
  const response = await read(false)
  if (!current()) return
  if (response?.code === 'AUTH_REQUIRED') {
    acceptLocal = false
    display(null)
    return
  }
  if (personal(response, false)) { acceptLocal = false; return }

  // Restored sessions and the preview build may only have the three shared caches.
  // Use their existing in-flight requests and listen for background replacements.
  sharedStarted = true
  await Promise.allSettled([getSchoolTimetable(force), changes, getTimetableOverrides(false, force)])
  if (!current()) return
  function renderShared() {
    if (!current()) return
    const teacher = peekHubData<SchoolTimetable>('timetable')?.teachers.find(t => t.name.trim() === name.trim())
    const edits = peekHubData<TimetableChangeRequest[]>(key)
    const overrides = peekHubData<DailyTimetableOverride[]>('timetableOverrides:active')
    if (teacher?.slots?.length !== 35 || !edits || !overrides) return
    const { checkedAt, saved } = widgetScheduleStatus(key)
    if (!saved) acceptLocal = false
    publish(teacher, listPulledLessonsForTeacher(name), edits, overrides, saved, checkedAt, true)
  }
  const off = [subscribeHubResource('timetable', renderShared), subscribeHubResource('timetableOverrides', renderShared),
    subscribeHubResource('timetableChanges', (_, changed) => { if (changed === key) renderShared() })]
  watch(() => off.forEach(stop => stop()))
  renderShared()
  await local
  if (current() && publishedAt < 0) display(null)
}

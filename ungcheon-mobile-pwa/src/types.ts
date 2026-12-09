export type ScheduleSource = 'weekly' | 'creative' | 'schoolEvent' | 'committee' | 'gateDuty' | 'mealDuty' | 'timetableChange' | 'pulledLesson'

export interface MobileEvent {
  id: string
  date: string
  title: string
  source: ScheduleSource
  label: string
  location?: string
  time?: string
  startTime?: string
  endTime?: string
  periodStart?: number
  periodEnd?: number
}

export interface StaffMember { name: string }
export interface SharedStaffRoster { version: number; members: StaffMember[] }
export interface TimetableSlot { value: string; locked: boolean }
export interface PulledLesson {
  id: string
  date: string
  period: number
  classLabel: string
  subject: string
  teacherName: string
  originalTeacherName: string
  substituteTeacherName: string
  originalSlot: string
  originalDate: string
  note: string
  sourceRow: number
}
export interface TeacherTimetable { datedSlots?: Record<string, (string | [string,string])[]>; datedPlanDays?: Record<string,string[][]>; pulledLessons?:PulledLesson[]; name: string; label: string; load: string; slots: TimetableSlot[] }
export interface SchoolTimetable { version: number; title: string; uploadedAt: string; teachers: TeacherTimetable[] }
export interface CommitteeEvent { id: string; committeeName: string; title: string; date: string; startTime: string; endTime: string; location: string; memberNames: string[] }
export interface CommitteeState { events: CommitteeEvent[] }
export interface MealInfo { date: string; mealType: string; dishNames: string[]; calories: string }
export type AttendanceState = 'complete' | 'partial' | 'pending'
export interface MobileAttendanceEntry {
  className: string
  number: string
  name: string
  remark: string
}
export interface MobileAttendanceSummary {
  date: string
  period: number
  state: AttendanceState
  flaggedCount: number
  attendanceCount?: number
  selfStudyCount?: number
  enrolledCount: number
  courseNames: string[]
  classrooms: string[]
  classStatus: Array<{ className: string; complete: boolean }>
  entries: MobileAttendanceEntry[]
  mismatchCount: number
  sourceDate: string
  checkedAt: string
  rosterBasis: 'course-enrollment'
  changeType?: 'pulled' | 'exchange' | 'substitution' | 'override' | ''
  originalLabel?: string
  requiresReview?: boolean
}
export interface MobileAttendanceRoster extends Omit<MobileAttendanceSummary, 'entries'> {
  entries: MobileAttendanceEntry[]
}
export type MobileResourceKey = 'weekly' | 'creative' | 'gateDuty' | 'mealDuty' | 'timetable' | 'committee' | 'changes' | 'overrides' | 'meals' | 'attendance'
export type MobileResourceState = 'fresh' | 'empty' | 'cached' | 'unavailable'
export interface MobileResourceStatus {
  state: MobileResourceState
  mode?: 'live' | 'response-cache' | 'device-cache'
  lastAttemptAt: string
  lastSuccessAt?: string
  dataUpdatedAt?: string
  itemCount: number
  errorCode?: 'READ_FAILED'
}
export type MobileResourceStatusMap = Partial<Record<MobileResourceKey, MobileResourceStatus>>
export interface TimetableChange {
  id: string
  kind: 'exchange' | 'substitution' | 'change'
  status: 'pending' | 'approved' | 'held' | 'rejected' | 'cancelled'
  requesterName: string
  targetTeacherName: string
  requesterAppliedAt: string
  respondedAt?: string
  createdAt?: string
  originalSlotIndex: number
  replacementSlotIndex: number
  originalDate: string
  replacementDate: string
  originalTeacher: string
  replacementTeacher: string
  originalClass: string
  replacementClass: string
  originalSubject: string
  replacementSubject: string
  updatedAt?: string
}
export interface DailyTimetableOverride {
  id: string; date: string; targetGrade: string; targetClass: string; targetPeriod: number
  action: 'copy' | 'clear' | 'move_pulled'; sourceDate: string; sourcePeriod: number
  note: string; active: boolean; createdBy: string; createdAt: string; updatedAt: string
}
export interface MobileScheduleBundle {
  revision?:string
  events: Array<{ date: string; title: string; source: 'weekly' | 'creative' | 'schoolEvent' | 'gateDuty' | 'mealDuty'; label: string; time?: string; startTime?: string; endTime?: string; periodStart?: number; periodEnd?: number }>
  teacherTimetable: TeacherTimetable | null
  committeeEvents: CommitteeEvent[]
  timetableChanges: TimetableChange[]
  timetableOverrides?: DailyTimetableOverride[]
  attendanceSummaries?: MobileAttendanceSummary[]
  meals?: MealInfo[]
  todayMeals: MealInfo[]
  contractVersion?: number
  sourceStatus?: MobileResourceStatusMap
  fetchedAt: string
  servedAt?: string
}
export interface DashboardPayload {
  offlineRange?: { from: string; to: string }
  timetable: SchoolTimetable | null
  committees: CommitteeState
  changes: TimetableChange[]
  bundle: MobileScheduleBundle | null
  cachedAt: string
}
export interface LessonView { period: number; value: string; changed?: boolean; note?: string }

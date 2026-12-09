import type { TimetableChangeRequest } from './timetableChanges'

export function isTimetableChangeAppliedForTeacher(item: TimetableChangeRequest, teacherName: string) {
  return item.status === 'approved' || (item.status !== 'cancelled' && Boolean(item.requesterAppliedAt) && item.requesterName === teacherName)
}

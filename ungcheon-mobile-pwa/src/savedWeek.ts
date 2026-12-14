import { rangeForToday } from './domain'
import { readUserCache } from './cache'
import { projectOfflineRange } from './offlineRange'
import { MOBILE_RESOURCE_KEYS, TIMETABLE_RESOURCE_KEYS } from './api'

// Used only for display when neither the daily nor the fortnight copy is available.
// Never send a week revision with a daily request or save this as a successful sync.
export async function readSavedDay(name: string, date: string, today: string) {
  const week = rangeForToday(new Date(date + 'T12:00:00')).thisWeek
  const from = week[0], to = week[6]
  for (const prefix of ['', 'timetable/']) {
    const saved = await readUserCache(name, prefix + from + '/' + to)
    if (!saved?.bundle) continue
    const day = projectOfflineRange({ ...saved, offlineRange: { from, to } }, date, date, today)?.data
    if (!day?.bundle?.sourceStatus) continue
    if (prefix) {
      // A timetable-only response cannot certify that the day has no events.
      for (const key of MOBILE_RESOURCE_KEYS) {
        if (!TIMETABLE_RESOURCE_KEYS.includes(key)) {
          day.bundle.sourceStatus[key] = { state: 'unavailable', lastAttemptAt: '', itemCount: 0 }
        }
      }
    }
    return day
  }
  return null
}

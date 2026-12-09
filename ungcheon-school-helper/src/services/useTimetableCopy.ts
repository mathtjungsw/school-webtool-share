import { useCallback, useEffect, useRef, useState } from 'react'
import { peekHubData, subscribeHubResource, type HubResource } from './schoolHub'

interface Copy<T> { key: string; data?: T; error?: string }

// Each input to the timetable can become available independently, including a saved empty list.
export function useTimetableCopy<T>(resource: HubResource, key: string | null, read: (force: boolean) => Promise<T>) {
  const [copy, setCopy] = useState<Copy<T> | null>(null)
  const sequence = useRef(0)
  const refresh = useCallback(async (force = false) => {
    if (!key) return
    const request = ++sequence.current
    try {
      const result = await read(force)
      if (request === sequence.current) setCopy({ key, data: result })
    } catch (error) {
      if (request === sequence.current) setCopy(previous => ({ key, data: previous?.key === key ? previous.data : undefined,
        error: error instanceof Error ? error.message : String(error) }))
    }
  }, [key, read])
  useEffect(() => {
    if (!key) return
    const off = subscribeHubResource<T>(resource, (data, changedKey) => {
      if (changedKey === key) { sequence.current++; setCopy({ key, data }) }
    })
    void refresh()
    return () => { sequence.current++; off() }
  }, [resource, key, refresh])
  const memory = key ? peekHubData<T>(key) : undefined
  const current = copy?.key === key ? copy : null
  return { data: memory !== undefined ? memory : current?.data, error: current?.error, refresh }
}

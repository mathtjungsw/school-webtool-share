// @vitest-environment node
import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { AttendanceOutbox, initialOutbox, type EditRequest } from './outbox'

function note(value: string): EditRequest {
  return { selection: 'date=2026-12-14&period=1&role=homeroom&group=1-1',
    body: { field: 'note', student: 'opaque', target: 'roster', operationId: crypto.randomUUID(), value } }
}

async function stored(table: string, owner: string) {
  const db = await new Promise<IDBDatabase>(resolve => {
    const open = indexedDB.open('ungcheon-attendance-outbox-v1')
    open.onsuccess = () => resolve(open.result)
  })
  try {
    return await new Promise<any>(resolve => {
      const store = db.transaction(table).objectStore(table)
      const query = table === 'keys' ? store.get(owner) : store.index('owner').getAll(owner)
      query.onsuccess = () => resolve(query.result)
    })
  } finally { db.close() }
}

it('seals every click before a slow ACK, isolates accounts and replays the same operations in order', async () => {
  const owner = crypto.randomUUID()
  const edits = [note('private-one'), note('private-two')]
  const slow = Promise.withResolvers<unknown>()
  const deliver = vi.fn(() => slow.promise)
  const queue = new AttendanceOutbox(owner, deliver, vi.fn())
  await queue.start()
  for (const edit of edits) void queue.enqueue(edit)
  expect(queue.unsafeToClose).toBe(true)
  await vi.waitFor(() => expect(queue.unsafeToClose).toBe(false))
  expect(deliver).toHaveBeenCalledTimes(1)
  await expect(queue.exportCheckpoint()).rejects.toThrow('미전송')
  const rows = await stored('edits', owner)
  expect(rows).toHaveLength(2)
  expect(Object.keys(rows[0]).sort()).toEqual(['cipher','iv','owner','seq'])
  expect(rows[0].iv).not.toEqual(rows[1].iv)
  expect(new TextDecoder().decode(rows[0].cipher)).not.toContain('private-one')
  expect((await stored('keys', owner)).extractable).toBe(false)
  queue.stop()
  slow.reject(Error('response lost'))
  const replay = vi.fn(async (_edit: EditRequest) => ({}))
  const other = new AttendanceOutbox('another-account', replay, vi.fn())
  await other.start()
  expect(replay).not.toHaveBeenCalled()
  other.stop()
  let state = initialOutbox
  const reopened = new AttendanceOutbox(owner, replay, status => { state = status })
  await reopened.start()
  expect(replay.mock.calls.map(([edit]) => edit)).toEqual(edits)
  expect(state).toMatchObject({ pending: 0, recovered: 2, error: '' })
  expect(await stored('edits', owner)).toHaveLength(0)
  await reopened.exportCheckpoint()
  reopened.stop()
})

it('keeps failed edits for retry, invalidates exports even when a new edit finishes mid-download', async () => {
  let state = initialOutbox
  const deliver = vi.fn().mockRejectedValueOnce(Error('network')).mockResolvedValue('ok')
  const queue = new AttendanceOutbox(crypto.randomUUID(), deliver, status => { state = status })
  await queue.start()
  const checkpoint = await queue.exportCheckpoint()
  const saved = queue.enqueue(note('private'))
  await vi.waitFor(() => expect(state.error).toContain('연결'))
  expect(state.pending).toBe(1)
  expect(state.blocked).toBeUndefined()
  await queue.retry()
  await expect(saved).resolves.toBe('ok')
  expect(deliver.mock.calls[0]).toEqual(deliver.mock.calls[1])
  await expect(queue.exportCheckpoint(checkpoint)).rejects.toThrow('변경')
  await queue.exportCheckpoint()
  queue.stop()
})

it('allows explicit cancellation only of the rejected head, then continues with later edits', async () => {
  let state = initialOutbox
  const deliver=vi.fn().mockRejectedValueOnce(Error('수업 또는 명단이 변경되었습니다.')).mockResolvedValue('ok')
  const queue = new AttendanceOutbox(crypto.randomUUID(), deliver, status => { state = status })
  await queue.start()
  const first=queue.enqueue(note('sensitive')).catch(e=>e.message)
  const later=queue.enqueue(note('second'))
  await vi.waitFor(()=>expect(state.blocked).toBeDefined())
  expect(state.blocked?.description).not.toContain('sensitive')
  const seq=state.blocked!.seq
  await queue.cancelRejected(seq+1)
  expect(state.pending).toBe(2)
  await queue.cancelRejected(seq)
  await expect(first).resolves.toContain('취소')
  await expect(later).resolves.toBe('ok')
  expect(state.pending).toBe(0)
  queue.stop()
})

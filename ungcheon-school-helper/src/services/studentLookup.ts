import type { StudentRosterEntry } from './rosterAttendance'
import { studentIdParts } from './studentId'

type Student = ReturnType<typeof studentIdParts> & { name: string }
export type LookupRow = {
  input: string
  candidates: Student[]
  student?: Student
  status: '일치' | '선택 완료' | '동명이인' | '학번 중복' | '학번 확인' | '불일치' | '미등록'
}

const isId = (value: string) => /^[1-3]0?[1-9]\d{2}$/.test(value) && !value.endsWith('00')
const nameKey = (name: string) => name.normalize('NFC').replace(/\s/g, '').toLowerCase()

export function indexStudents(entries: readonly Pick<StudentRosterEntry, 'studentId' | 'name'>[]) {
  const byId = new Map<string, Student[]>()
  const byName = new Map<string, Student[]>()
  for (const entry of entries) {
    const id = String(entry.studentId ?? '').trim()
    const name = entry.name?.trim()
    if (!isId(id) || !name) continue
    const student = { ...studentIdParts(id), name }
    const key = nameKey(name)
    const sameId = byId.get(student.studentId) ?? []
    if (sameId.some(s => nameKey(s.name) === key)) continue
    byId.set(student.studentId, [...sameId, student])
    byName.set(key, [...(byName.get(key) ?? []), student])
  }
  return { byId, byName }
}

export function lookupStudents(index: ReturnType<typeof indexStudents>, text: string): LookupRow[] {
  const rows: LookupRow[] = []
  function lookup(value: string, pairedName?: string) {
    const input = pairedName ? value + ' ' + pairedName : value
    const numeric = /^\d+$/.test(value)
    if (numeric && !isId(value)) {
      rows.push({ input, candidates: [], status: '학번 확인' })
      return
    }
    const candidates = (numeric ? index.byId.get(studentIdParts(value).studentId) : index.byName.get(nameKey(value))) ?? []
    if (!candidates.length) rows.push({ input, candidates, status: '미등록' })
    else if (candidates.length > 1) rows.push({ input, candidates, status: numeric ? '학번 중복' : '동명이인' })
    else if (pairedName && nameKey(pairedName) !== nameKey(candidates[0].name)) {
      rows.push({ input, candidates, status: '불일치' })
    } else rows.push({ input, candidates, student: candidates[0], status: '일치' })
  }
  let columns: string[] | undefined
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue
    const cells = line.split('\t').map(s => s.trim())
    if (!rows.length && cells.every(c => /^(학번|이름|성명)$/.test(c))) {
      columns = cells
      continue
    }
    // Only pair columns when a header explicitly identifies them. Otherwise every cell is a query.
    if (columns?.length === 2 && columns.includes('학번') && columns.some(c => c !== '학번') && cells.length === 2) {
      const i = columns.indexOf('학번')
      const id = cells[i], name = cells[1 - i]
      if (id && !/^\d+$/.test(id)) rows.push({ input: line.trim(), candidates: [], status: '학번 확인' })
      else lookup(id || name, id && name ? name : undefined)
      continue
    }
    for (const cell of cells) {
      if (index.byName.has(nameKey(cell))) lookup(cell)
      else for (const token of cell.split(/[\s,;，、]+/).filter(Boolean)) lookup(token)
    }
  }
  return rows
}

export function resolveStudent(row: LookupRow, id?: string): LookupRow {
  if (!id || row.status !== '동명이인') return row
  const student = row.candidates.find(s => s.studentId === id)
  return student ? { ...row, student, status: '선택 완료' } : row
}

export type CopyColumn = 'studentId' | 'name' | 'both'
export function copyStudentRows(rows: LookupRow[], column: CopyColumn) {
  const safe = (s: string) => s.replace(/[\r\n\t]/g, ' ').replace(/^([=+@-])/, "'$1")
  return rows.map(({ student }) => {
    const name = safe(student?.name ?? '')
    const id = student?.studentId ?? ''
    return column === 'both' ? id + '\t' + name : column === 'name' ? name : id
  }).join('\r\n')
}

export async function studentLookupWorkbook(rows: LookupRow[]) {
  const [XLSX, { xlsxWorkbookBytes }] = await Promise.all([import('xlsx'), import('../utils/binaryBytes')])
  const book = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([
    ['입력', '학번', '이름', '학년', '반', '번호', '상태', '확인할 학번'],
    ...rows.map(({ input, student, status, candidates }) => [
      input, student?.studentId ?? '', student?.name ?? '', student?.grade ?? '',
      student?.className ?? '', student?.number ?? '', status,
      status === '동명이인' ? candidates.map(s => s.studentId).join(', ') : '',
    ]),
  ])
  sheet['!cols'] = [24, 12, 18, 8, 8, 8, 16, 32].map(wch => ({ wch }))
  XLSX.utils.book_append_sheet(book, sheet, '학생 검색')
  return xlsxWorkbookBytes(book)
}

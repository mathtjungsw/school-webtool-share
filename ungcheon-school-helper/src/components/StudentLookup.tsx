import { useEffect, useMemo, useState } from 'react'
import { Copy, Download, RefreshCw, Search, X } from 'lucide-react'
import { getSharedStudentRoster, subscribeHubResource } from '../services/schoolHub'
import type { SharedStudentRoster } from '../services/rosterAttendance'
import {
  copyStudentRows, indexStudents, lookupStudents, resolveStudent, studentLookupWorkbook,
  type CopyColumn, type LookupRow,
} from '../services/studentLookup'
import './studentLookup.css'

const actions: [CopyColumn, string][] = [['studentId', '학번만'], ['name', '이름만'], ['both', '전체 복사']]

export default function StudentLookup({ compact = false }: { compact?: boolean }) {
  const [roster, setRoster] = useState<SharedStudentRoster | null>(null)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [input, setInput] = useState('')
  const [choices, setChoices] = useState<Record<number, string>>({})
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    const update = (next: SharedStudentRoster | null) => {
      if (!live) return
      setRoster(next)
      setChoices({})
      setMessage('')
    }
    const off = subscribeHubResource<SharedStudentRoster | null>('studentRoster', update)
    setLoading(true)
    void getSharedStudentRoster(reload > 0).then(update).catch(() => {
      if (live) setMessage('명렬을 갱신하지 못했습니다. 연결을 확인해 주세요.')
    }).finally(() => { if (live) setLoading(false) })
    return () => { live = false; off() }
  }, [reload])

  const index = useMemo(() => indexStudents(roster?.students ?? []), [roster])
  const found = useMemo(() => index.byId.size ? lookupStudents(index, input) : [], [index, input])
  const rows = found.map((row, i) => resolveStudent(row, choices[i]))
  const confirmed = rows.filter(row => row.student).length
  const pending = rows.length - confirmed

  function change(value: string) {
    setInput(value)
    setChoices({})
    setMessage('')
  }

  async function copy(column: CopyColumn) {
    try {
      await navigator.clipboard.writeText(copyStudentRows(rows, column))
      setMessage(confirmed + '건 복사했습니다.' + (pending ? ' 확인 전인 행은 빈칸입니다.' : ''))
    } catch { setMessage('복사하지 못했습니다. 다시 시도해 주세요.') }
  }

  async function download() {
    setSaving(true)
    try {
      const saved = await window.electron.saveFileDialog('학번_이름_검색결과.xlsx', await studentLookupWorkbook(rows))
      setMessage(saved ? '검색 결과를 엑셀로 저장했습니다.' : '저장을 취소했습니다.')
    } catch { setMessage('엑셀 파일을 저장하지 못했습니다.') }
    finally { setSaving(false) }
  }

  function result(row: LookupRow, i: number) {
    if (row.candidates.length > 1 && row.status !== '학번 중복') {
      return <select aria-label={(i + 1) + '행 동명이인 선택'} value={choices[i] ?? ''}
        onChange={e => { setChoices({ ...choices, [i]: e.target.value }); setMessage('') }}>
        <option value="">동명이인 {row.candidates.length}명</option>
        {row.candidates.map(s => <option key={s.studentId} value={s.studentId}>
          {s.studentId} · {s.grade}학년 {s.className}반 {s.number}번
        </option>)}
      </select>
    }
    return row.student ? <strong>{row.student.studentId}</strong> : <span className="lookup-warning">{row.status}</span>
  }

  return <section aria-label="학번·이름 조회" className={compact ? 'student-lookup lookup-mini' : 'student-lookup'}>
    <div className="lookup-entry">
      <div className="lookup-bar">
        <b><Search size={compact ? 13 : 17} /> 학번 또는 이름</b>
        <button type="button" onClick={() => change('')} disabled={!input}><X size={14} />비우기</button>
      </div>
      <textarea aria-label="학번 또는 이름" value={input} spellCheck={false} autoComplete="off"
        onChange={e => change(e.target.value)} rows={compact ? 2 : 5}
        placeholder={'1102, 20103, 홍길동\n엑셀에서 복사해 붙여넣어도 됩니다.'} />
      <p>4·5자리 학번과 이름은 쉼표나 줄바꿈으로 나누세요.</p>
      {!compact && <p>두 열을 대조하려면 첫 줄에 ‘학번’과 ‘이름’을 포함해 엑셀에서 복사하세요.</p>}
      {(!compact || !index.byId.size) && <div className="lookup-bar">
        <span>{loading ? '명렬 확인 중…' : index.byId.size ? '이 PC에서 검색합니다.' : '조회할 학생 명렬이 없습니다.'}</span>
        <button type="button" disabled={loading} onClick={() => setReload(n => n + 1)}><RefreshCw size={13} />명렬 새로고침</button>
      </div>}
    </div>
    <div className="lookup-results">
      <div className="lookup-bar" aria-live="polite">
        <b>검색 결과 {rows.length}건</b>
        {!!rows.length && <span>확인 {confirmed}건 {pending > 0 && <em>· 확인 필요 {pending}건</em>}</span>}
      </div>
      <div className="lookup-actions">
        {actions.map(([key, label]) => <button type="button" key={key} disabled={!confirmed}
          title={key === 'both' ? '학번과 이름을 두 열로 복사' : label + ' 복사'} onClick={() => void copy(key)}>
          <Copy size={13} />{label}{!compact && key !== 'both' && ' 복사'}
        </button>)}
        {!compact && <button type="button" className="lookup-download" disabled={!rows.length || saving} onClick={() => void download()}>
          <Download size={15} />엑셀 저장
        </button>}
      </div>
      {!!pending && <p className="lookup-warning">{rows.some(row => row.status === '동명이인') && '동명이인은 목록에서 선택하세요. '}확인 전인 행은 복사할 때 빈칸으로 남습니다.</p>}
      {message && <p role="status">{message}</p>}
      {rows.length ? <div className="lookup-scroll">
        <table>
          <thead><tr><th>입력</th><th>학번</th><th>이름</th>{!compact && <><th>학년·반·번호</th><th>상태</th></>}</tr></thead>
          <tbody>{rows.map((row, i) => <tr key={i} className={row.student ? '' : 'needs-review'}>
            <td>{row.input}</td><td>{result(row, i)}</td><td>{row.student?.name ?? (row.status === '동명이인' ? row.input : '—')}</td>
            {!compact && <><td>{row.student ? row.student.grade + '학년 ' + row.student.className + '반 ' + row.student.number + '번' : '—'}</td>
              <td>{row.student ? row.status : '확인 필요'}</td></>}
          </tr>)}</tbody>
        </table>
      </div> : !compact && <p className="lookup-empty">학번이나 이름을 입력하면 입력한 순서대로 결과가 표시됩니다.</p>}
    </div>
  </section>
}

import { useContext, useState } from 'react'
import { OutboxContext } from './draft'
import { attendanceRequest } from './connection'
import type { DaySnapshot } from './main'
import { UNGCHEON_PERIOD_PLAN } from '../shared/ungcheonSchedule'

export function schoolPeriod(today: string, now = Date.now()) {
  const kst = new Date(now + 9 * 3600000).toISOString()
  if (kst.slice(0,10) !== today) return 0
  const time = kst.slice(11,16)
  return Number(UNGCHEON_PERIOD_PLAN.slice(0,7).find(p => p.start <= time && time < p.end)?.period || 0)
}

export function reviewDay(day: DaySnapshot) {
  return day.students.flatMap(s => Object.entries(s.periods).flatMap(([period,p]) => {
    if (p.exception === '수업 없음') return []
    const home = p.homeroom || '미확인'
    const course = p.lesson ? p.subject || '미확인' : '해당 없음'
    const flags: string[] = []
    if (home === '미확인') flags.push('담임 미입력')
    if (!p.lesson && p.exception !== '자습') flags.push('배정 확인')
    if (course === '미확인') flags.push('교과 미입력')
    if (p.lesson && !flags.length && home !== course) flags.push('불일치')
    const absent = home === '결석'
    return [{ id:s.id, number:s.number, name:s.name, period, lesson:p.lesson?.subject || p.exception || '미배정',
      home, course, flags, absent }]
  }))
}

type Props = {
  day: DaySnapshot; token: string; selection: string; downloading: boolean; pending: boolean
  filter: string; select: (key:string)=>void; busy:boolean; setBusy:(v:boolean)=>void
  refresh:()=>void; onChange:(closed:boolean)=>void
}
export function DailyReview({day,token,selection,downloading,pending,filter,select,busy,setBusy,refresh,onChange}:Props) {
  const outbox = useContext(OutboxContext)
  const [message,setMessage] = useState('')
  const [confirm,setConfirm] = useState(false)
  const rows = reviewDay(day)
  const problems = rows.filter(r=>r.flags.length)
  const labels = ['전체','담임 미입력','교과 미입력','배정 확인','불일치','출석','결석']
  const counts = labels.map(key=>rows.filter(r=>matches(r,key)).length)
  async function run(excel:boolean) {
    setConfirm(false)
    setMessage('')
    setBusy(true)
    try {
      const point = await outbox?.exportCheckpoint()
      if (excel) {
        const {default:write} = await import('write-excel-file/universal')
        const q = new URLSearchParams(selection)
        const date = q.get('date') || '', group = q.get('group') || ''
        const text = (value:string)=>({value,type:String})
        const data = [
          labels.map(text), counts.map(value=>({value})),
          ['날짜','학급','번호','이름','교시','수업','담임','교과','확인 사항','마감'].map(text),
          ...rows.map(r=>[date,group,String(r.number),r.name,r.period,r.lesson,r.home,r.course,r.flags.join(' · ') || '확인',day.closed?'마감':'확인 중'].map(v=>text(v==='미확인'?'미입력':v)))
        ]
        const blob=await write(data,{sheet:'하루 출결',columns:[16,17,17,14,10,20,12,14,36,12].map(width=>({width}))}).toBlob()
        await outbox?.exportCheckpoint(point)
        const a=document.createElement('a')
        a.href=URL.createObjectURL(blob)
        a.download='하루출결_'+group+'_'+date+'.xlsx'
        a.click()
        window.setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      } else {
        await outbox?.exportCheckpoint(point)
        // A local optimistic edit can be newer than the last polled revision.
        // Accept an updated revision only if all displayed records still match.
        const server=await attendanceRequest<DaySnapshot>(token,'board?'+selection)
        if (!server.revision || server.closed!==day.closed || server.target!==day.target ||
            JSON.stringify(reviewDay(server))!==JSON.stringify(rows) ||
            server.students.some((s,i)=>s.note!==day.students[i]?.note))
          throw Error('다른 기기에서 출결이 바뀌었습니다. 새로 받은 내용을 확인하세요.')
        await outbox?.exportCheckpoint(point)
        const result=await attendanceRequest<{closed:boolean}>(token,'record?'+selection,{method:'POST',
          body:JSON.stringify({field:'closing',value:day.closed?'reopen':'close',revision:server.revision})})
        onChange(result.closed)
        setMessage(result.closed?'마감했습니다. 수정하려면 마감을 해제하세요.':'마감을 해제했습니다.')
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '출결을 다시 확인해 주세요.') }
    finally { setBusy(false); if(!excel)refresh() }
  }
  return <section className="lab-review" aria-label="하루 출결 점검">
    <strong>{day.closed?'마감 완료':pending?'전송 중 · 저장 후 다시 확인':problems.length?'확인 필요 '+problems.length+'건':'마감 가능'}</strong>
    <span>학생 × 교시 기준 · 출석과 결석은 담임 기록으로 집계합니다.</span>
    <div>{labels.map((key,i)=><button key={key} aria-pressed={filter===key} onClick={()=>select(key)}>{key} {counts[i]}건</button>)}</div>
    {downloading && <button disabled={pending||busy} onClick={()=>void run(true)}>하루 점검 엑셀</button>}
    {confirm ? <><button disabled={pending||busy} onClick={()=>void run(false)}>{day.closed?'해제 확인':'학급 전체 마감 확인'}</button><button onClick={()=>setConfirm(false)}>취소</button></> :
      <button disabled={pending||busy||(!day.closed && !!problems.length)} onClick={()=>setConfirm(true)}>{day.closed?'마감 해제':'하루 마감'}</button>}
    {message && <p role="status">{message}</p>}
  </section>
}
function matches(r: ReturnType<typeof reviewDay>[number],key:string) {
  return key==='전체'||key===r.home||r.flags.includes(key)
}
export function visibleStudents(day:DaySnapshot,filter:string) {
  const ids = new Set(reviewDay(day).filter(r=>matches(r,filter)).map(r=>r.id))
  return day.students.filter(s=>filter==='전체'||ids.has(s.id))
}

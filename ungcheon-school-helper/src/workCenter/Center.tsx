import { useEffect, useRef, useState } from 'react'
import { noticeKey, stateOf, type Task, type WorkData, type Reads } from './types'
import { guides, bells } from './guides.json'
import './center.css'

type Props = {
  name:string
  request:<T>(action:string,body:Record<string,unknown>)=>Promise<T>
  sync?:(reads:Reads)=>void
  onClose:()=>void
  help?:boolean
}
const due=['기한 초과','오늘 마감','마감 임박']
const tabs=['통합 알림','내 업무','학교 공지','사용법']
function Guide(){
  const [query,search]=useState('')
  const normalize=(s:string)=>s.toLowerCase().replace(/[^가-힣a-z0-9]/g,'')
  const results=guides.filter(g=>normalize([g.title,g.menu,...g.keywords].join(' ')).includes(normalize(query)))
  return <>
    <p>공개 사용법과 기본 일과표만 이 기기에서 검색합니다. 이름이나 성적은 입력하지 마세요.</p>
    <input aria-label="사용법 검색" type="search" value={query} maxLength={80} placeholder="예) 수업 교환, 출결 마감" onChange={e=>search(e.target.value)}/>
    {(!query || /시간|일과|교시|점심/.test(query)) && <details><summary>기본 일과표</summary>
      <p>단축수업과 날짜별 변경은 반영하지 않습니다.</p>
      {bells.map(b=><p key={b.label}>{b.label}　{b.start} – {b.end}</p>)}</details>}
    {results.map(g=><details key={g.id}><summary><small>{g.scope}</small> {g.title}</summary>
      <p>{g.menu}</p><ol>{g.steps.map(s=><li key={s}>{s}</li>)}</ol></details>)}
    {!results.length && !/시간|일과|교시|점심/.test(query) && <p>해당하는 안내가 없습니다. 기능 이름으로 찾아보세요.</p>}
  </>
}
function Response({task,busy,save}:{task:Task;busy:boolean;save:(checked:string[],memo:string)=>void}){
  const [checked,set]=useState(task.checked)
  const [memo,edit]=useState(task.memo)
  return <details>
    <summary><small>{stateOf(task)}</small> {task.title}<span>{task.deadline} {task.endTime}</span></summary>
    <p>{task.description}</p>
    <fieldset disabled={busy || task.closed}>
      {task.items.map(i=><label key={i.id}><input type="checkbox" checked={checked.includes(i.id)}
        onChange={e=>set(e.target.checked?[...checked,i.id]:checked.filter(k=>k!==i.id))}/> {i.label}</label>)}
      <textarea aria-label="배부 업무 메모" placeholder="배부자에게 남길 메모" maxLength={300} value={memo} onChange={e=>edit(e.target.value)}/>
      {!task.closed && <button onClick={()=>save(checked,memo)}>응답 저장</button>}
    </fieldset>
  </details>
}
export default function Center({request,name,onClose,sync,help}:Props) {
  const [tab,select]=useState(help?3:0)
  const [filter,setFilter]=useState('전체')
  const [data,show]=useState<WorkData>()
  const [active,open]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,say]=useState('')
  const alive=useRef(true)
  const dialog=useRef<HTMLDialogElement>(null)
  const running=useRef(false)
  useEffect(()=>{
    alive.current=true
    const modal=dialog.current
    modal?.showModal()
    if(!help)void load()
    return ()=>{alive.current=false;modal?.close()}
  },[])
  async function run(fn:()=>Promise<void>){
    if(running.current)return
    running.current=true;setBusy(true);say('')
    try {await fn()} catch(e){say(e instanceof Error?e.message:'업무를 확인하지 못했습니다. 새로고침하세요.')}
    finally{running.current=false;setBusy(false)}
  }
  async function refresh(){
    const result=await request<WorkData>('getWorkCenter',{})
    if(!alive.current)return
    show(result);sync?.(result.reads)
  }
  const load=()=>run(refresh)
  function mark(key:string,read:boolean) {
    void run(async()=>{
      const result=await request<{reads:Reads}>('setNoticeRead',{key,read})
      if(!alive.current)return
      show(d=>d&&({...d,reads:result.reads}));sync?.(result.reads)
      if(!read)open('')
    })
  }
  const tasks=(data?.tasks||[]).filter(t=>tab===0?due.includes(stateOf(t)):filter==='전체'||filter===stateOf(t))
    .sort((a,b)=>(a.deadline||'9999').localeCompare(b.deadline||'9999'))
  const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10)
  const notices=(data?.notices||[]).filter(n=>noticeKey(n)===active || (tab===0?
    (!n.expiresAt||n.expiresAt>=today)&&!data?.reads[noticeKey(n)]:filter==='전체'||!data?.reads[noticeKey(n)]))
  return <dialog className="uc-center" ref={dialog} aria-label="업무센터" onCancel={onClose}>
    <header><strong>업무센터</strong><button onClick={onClose}>닫기</button></header>
    <nav>{tabs.map((label,i)=><button key={label} aria-pressed={tab===i} onClick={()=>{
      select(i);setFilter('전체');open('');if(i!==3&&!data)void load()
    }}>{label}</button>)}</nav>
    {tab===3?<Guide/>:<>
      <div className="uc-line"><button disabled={busy} onClick={()=>void load()}>새로고침</button>
        {tab>0 && <select aria-label="상태 선택" value={filter} onChange={e=>{open('');setFilter(e.target.value)}}>
          {(tab===1?['전체',...due,'진행 중','기한 없음','완료','마감 종료']:['전체','안 읽음']).map(v=><option key={v}>{v}</option>)}</select>}
        <span role="status">{busy?'확인 중…':message}</span></div>
      {data && tab!==2 && <>
        <h3>{tab===0?'마감이 가까운 업무':'내게 배부된 업무'} · {tasks.length}</h3>
        {tasks.map(t=><Response key={t.id+t.revision} task={t} busy={busy} save={(checkedItemIds,memo)=>void run(async()=>{
          await request('submitStaffChecklist',{teacherName:name,checklistId:t.id,expectedRevision:t.revision,operationId:crypto.randomUUID(),checkedItemIds,memo})
          await refresh();say('응답을 저장했습니다.')
        })}/>)}
      </>}
      {data && tab!==1 && <>
        <h3>{tab===0?'확인할 공지':'학교 공지'} · {notices.length}</h3>
        {notices.map(n=>{
          const key=noticeKey(n),read=data.reads[key]
          return <article key={key}><button disabled={busy} aria-expanded={active===key} onClick={()=>{
            open(active===key?'':key);if(!read && active!==key)mark(key,true)
          }}><small>{read?'읽음':'안 읽음'}</small> {n.title} <span>{n.date}</span></button>
            {active===key&&<><p>{n.body}</p><button disabled={busy} onClick={()=>mark(key,!read)}>{read?'안 읽음으로 변경':'읽음으로 변경'}</button></>}
          </article>
        })}
      </>}
    </>}
  </dialog>
}

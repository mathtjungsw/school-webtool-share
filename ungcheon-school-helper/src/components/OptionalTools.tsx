import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { optionalMenuTools, toolSize, toolTitles, type ToolId, type ToolStatus } from '../config/optionalTools'
import type { ToolRequest } from '../services/optionalToolRequest'

let snapshot: {tools:ToolStatus[];error:string} = {tools:[],error:''}
const listeners=new Set<()=>void>()
let disconnect:(()=>void)|undefined
let sequence=0
function refresh(){
  const request=++sequence
  void window.electron.optionalTools.list().then(tools=>publish({tools,error:''})).catch(()=>publish({tools:[],error:'선택 기능 정보를 열 수 없습니다.'}))
  function publish(next:typeof snapshot){
    if(request!==sequence)return
    snapshot=next
    listeners.forEach(notify=>notify())
  }
}
function subscribe(notify:()=>void){
  listeners.add(notify)
  if(!disconnect){disconnect=window.electron.optionalTools.onChange(refresh);refresh()}
  return ()=>{listeners.delete(notify);if(!listeners.size){disconnect?.();disconnect=undefined;sequence++}}
}
const getSnapshot=()=>snapshot
const useTools=()=>useSyncExternalStore(subscribe,getSnapshot)
export function OptionalMenuButton({menu}:{menu:string}){
  const id=optionalMenuTools[menu]
  if(!id)return null
  return <ToolButtons id={id}/>
}
function ToolButtons({id,manage=false,onInstalled}:{id:ToolId;manage?:boolean;onInstalled?:()=>void}){
  const {tools,error}=useTools()
  const row=tools.find(item=>item.id===id)
  const [confirm,setConfirm]=useState(false)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const action=async(fn:()=>Promise<void>)=>{
    setMessage('');setBusy(true)
    try{await fn()}catch(e){const text=String(e).split('Error: ').pop();setMessage(text||'다시 시도해 주세요.')}finally{setBusy(false)}
  }
  if(!row)return <span className="text-xs text-slate-600">{error||'선택 기능 확인 중…'}</span>
  const installed=row.phase==='installed',loading=row.phase==='installing'
  const install=()=>action(async()=>{await window.electron.optionalTools.install(id);onInstalled?.()})
  return <div className="space-y-1 text-sm" aria-label={toolTitles[id]}>
    {!manage && <small className="block text-slate-600">선택 설치 · {toolTitles[id]}</small>}
    {manage && <p className="font-bold text-slate-900">{toolTitles[id]} <small className="font-normal text-slate-600">{row.version}</small></p>}
    {manage && <p className="text-sm text-slate-700">
      {id === 'ocr'
        ? '종이 봉사활동 확인서를 스캔한 PDF에서 학생과 봉사 시간을 읽습니다.'
        : 'PDF의 표와 문단을 텍스트로 꺼냅니다. 만능 파일 파서에서도 함께 사용합니다.'}
    </p>}
    {loading ? <div><progress aria-label="설치 진행률" value={row.received} max={row.bytes}/> {toolSize(row.received)} / {toolSize(row.bytes)} <button className="btn-ghost" onClick={()=>void action(()=>window.electron.optionalTools.cancel(id))}>설치 취소</button></div>
    :installed ? <div><span className="text-emerald-800">설치됨{manage?' · '+toolSize(row.installedBytes):''}</span> {onInstalled && <button className="btn-primary" onClick={onInstalled}>이어서 처리</button>} {manage && <button className="btn-secondary" onClick={()=>setConfirm(true)}>기능 파일 제거</button>}</div>
    :<button className="btn-secondary" disabled={busy} title={toolTitles[id]} onClick={()=>void install()}>{row.phase==='error'?'다시 시도':onInstalled?'설치하고 이어서 처리':'이 PC에 설치'} · {toolSize(row.bytes)}</button>}
    {manage && id==='pdf' && !installed && !loading && <button className="btn-ghost" onClick={()=>void action(async()=>{if(await window.electron.optionalTools.chooseJava())setMessage('Java 위치를 저장했습니다. 설치를 눌러 주세요.')})}>설치된 Java 위치 지정</button>}
    {confirm && <div>이 PC에서 {toolTitles[id]} 파일 {toolSize(row.installedBytes)}를 제거할까요? 작성한 업무 자료는 보관됩니다. <button className="btn-secondary" onClick={()=>{setConfirm(false);void action(()=>window.electron.optionalTools.remove(id))}}>제거</button> <button onClick={()=>setConfirm(false)}>닫기</button></div>}
    {(message||row.message) && <p role="status" className="text-amber-900">{message||row.message}</p>}
  </div>
}
export function OptionalToolSettings(){
  return <section className="card space-y-3 p-4"><h2 className="font-bold">선택 기능 관리</h2><p className="text-sm">필요한 기능을 이 PC에 미리 설치할 수 있습니다.</p><ToolButtons id="ocr" manage/><ToolButtons id="pdf" manage/></section>
}
export function OptionalToolPrompt(){
  const [request,setRequest]=useState<ToolRequest|null>(null)
  const active=useRef<ToolRequest|null>(null)
  const dialog=useRef<HTMLDialogElement>(null)
  const finish=(r:ToolRequest,ok:boolean)=>{if(active.current!==r)return;active.current=null;setRequest(null);r.finish(ok)}
  useEffect(()=>{
    const listener=(event:Event)=>{const r=(event as CustomEvent<ToolRequest>).detail;active.current?.finish(false);active.current=r;setRequest(r)}
    window.addEventListener('optional:prompt',listener)
    return ()=>{window.removeEventListener('optional:prompt',listener);active.current?.finish(false);active.current=null}
  },[])
  useEffect(()=>{if(request && !dialog.current?.open)dialog.current?.showModal()},[request])
  if(!request)return null
  return <dialog ref={dialog} aria-labelledby="optional-title" className="m-auto max-w-lg space-y-4 rounded-2xl border p-6 text-slate-900 backdrop:bg-slate-900/40" onCancel={e=>{e.preventDefault();finish(request,false)}}>
    <h2 id="optional-title" className="text-lg font-bold">{toolTitles[request.id]} 설치</h2><p>{request.page?request.page+'쪽의 스캔 이미지를 읽으려면 판독 기능이 필요합니다.':'선택한 PDF를 정밀하게 추출하려면 추가 기능이 필요합니다.'} 설치 후 이 PC에서 파일을 처리합니다.</p>
    <ToolButtons key={request.id} id={request.id} onInstalled={()=>finish(request,true)}/><button className="btn-ghost" onClick={()=>finish(request,false)}>나중에</button>
  </dialog>
}

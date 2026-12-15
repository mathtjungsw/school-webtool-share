export type Notice = { id:number; title:string; body:string; date?:string; level?:string; expiresAt?:string }
export type Reads = Record<string,string>
export type Task = {
  id:string; title:string; description:string; deadline:string; endTime:string; closed:boolean
  items:{id:string; label:string}[]; checked:string[]; memo:string; revision:string; updatedAt:string
}
export type WorkData = {tasks:Task[]; notices:Notice[]; reads:Reads}
export function noticeKey(n:Notice) {
  const value = JSON.stringify([n.title.trim(), n.body.trim(), n.date || '', n.level || 'info', n.expiresAt || ''])
  let hash = 2166136261
  for (let i=0;i<value.length;i++) hash = Math.imul(hash ^ value.charCodeAt(i),16777619)
  return n.id + '-' + (hash >>> 0).toString(16)
}
export function stateOf(t:Task,now=Date.now()){
  const kst=new Date(now+9*3600000).toISOString()
  const day=kst.slice(0,10)
  if(t.closed) return '마감 종료'
  if(t.items.length && t.items.every(i=>t.checked.includes(i.id)))return '완료'
  if(!t.deadline)return '기한 없음'
  if(t.deadline<day || (t.deadline===day && t.endTime && t.endTime<kst.slice(11,16)))return '기한 초과'
  if(t.deadline===day)return '오늘 마감'
  return Date.parse(t.deadline)-Date.parse(day)<=3*86400000?'마감 임박':'진행 중'
}

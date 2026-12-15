// Only a scoped edit is persisted. Never put a token, full board or cleartext note here.
export type EditRequest = {
  selection:string
  body:{operationId:string;target:string;student?:string;field:string;value?:string;bulkValue?:string}
}
type Sealed={owner:string;iv:Uint8Array<ArrayBuffer>;cipher:ArrayBuffer;seq:number}
export type OutboxStatus={pending:number;error:string;loading:boolean;date:string;recovered:number;blocked?:{seq:number;description:string}}
type Pending={edit:EditRequest;resolve:(value:unknown)=>void;reject:(error:Error)=>void}
const encoder=new TextEncoder()

function openStore(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const req=indexedDB.open('ungcheon-attendance-outbox-v1',1)
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('keys')
      req.result.createObjectStore('edits',{keyPath:'seq',autoIncrement:true}).createIndex('owner','owner')
    }
    req.onerror=req.onblocked=()=>reject(Error('storage'))
    req.onsuccess=()=>resolve(req.result)
  })
}

// Resolve only on commit, not at request. An aborted transaction must not count as a save.
async function transaction<T>(table:string,mode:IDBTransactionMode,run:(store:IDBObjectStore)=>IDBRequest<T>){
  const db=await openStore()
  try {
    return await new Promise<T>((resolve,reject)=>{
      const tx=db.transaction(table,mode)
      const operation=run(tx.objectStore(table))
      tx.oncomplete=()=>resolve(operation.result)
      tx.onabort=()=>reject(Error('storage'))
    })
  } finally { db.close() }
}

async function deviceKey(owner:string):Promise<CryptoKey>{
  const read=()=>transaction<CryptoKey|undefined>('keys','readonly',store=>store.get(owner))
  const existing=await read()
  if (existing) return existing
  const created=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
  try {await transaction('keys','readwrite',store=>store.add(created,owner))}
  catch { const winner=await read(); if(winner) return winner; throw Error('storage') }
  return created
}

export const initialOutbox:OutboxStatus={loading:true,pending:0,error:'',date:'',recovered:0}
export class AttendanceOutbox {
  private key?:CryptoKey
  private disk:Sealed[]=[]
  private unsaved:Pending[]=[]
  private waiting=new Map<number,Pending>()
  private saving=false
  private running=false
  private state={...initialOutbox}
  private stopped=false
  private opening=false
  private generation=0
  constructor(private owner:string,private deliver:(edit:EditRequest)=>Promise<unknown>,private publish:(state:OutboxStatus)=>void){}
  private update(next:Partial<OutboxStatus>={}){
    this.state={...this.state,...next,pending:this.disk.length+this.unsaved.length}
    if (!this.stopped) this.publish(this.state)
  }
  async start(){
    if (this.opening || this.stopped || !this.state.loading) return
    this.opening=true
    try {
      this.key=await deviceKey(this.owner)
      const rows=await transaction<Sealed[]>('edits','readonly',s=>s.index('owner').getAll(this.owner))
      if (this.stopped) return
      this.disk=rows
      this.update({loading:false,error:''})
      void this.persist()
      await this.drain()
    } catch {
      this.update({error:'기기 저장소를 열 수 없습니다. 브라우저의 사이트 저장 권한을 확인해 주세요.'})
    } finally {this.opening=false}
  }
  enqueue(edit:EditRequest) {
    return new Promise<unknown>((resolve,reject)=>{
      if (this.stopped || !edit.body.target) {reject(Error('출결 화면을 다시 열어 주세요.'));return}
      this.generation++
      this.unsaved.push({edit,resolve,reject})
      this.update()
      void this.persist()
    })
  }
  private async persist(){
    if (this.saving || this.state.loading || !this.key) return
    this.saving=true
    try {
      while (this.unsaved.length) {
        const pending=this.unsaved[0]
        const iv=crypto.getRandomValues(new Uint8Array(12))
        const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(this.owner)},
          this.key,encoder.encode(JSON.stringify(pending.edit)))
        const sealed={owner:this.owner,iv,cipher}
        const seq=Number(await transaction('edits','readwrite',s=>s.add(sealed)))
        this.unsaved.shift()
        this.disk.push({...sealed,seq})
        this.waiting.set(seq,pending)
        this.update()
        // Persist later clicks even if the very first network request is still pending.
        if (!this.state.error) void this.drain()
      }
    } catch {
      this.update({error:'기기에 저장하지 못한 변경이 있습니다. 이 창을 닫지 말고 다시 전송해 주세요.'})
    } finally {this.saving=false}
  }
  private async drain(){
    if (this.running || this.state.loading || !this.key || this.stopped) return
    this.running=true
    let sending:EditRequest|undefined
    try {
      while (this.disk.length && !this.stopped) {
        const row=this.disk[0]
        const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:row.iv,additionalData:encoder.encode(this.owner)},this.key,row.cipher)
        const edit:EditRequest=JSON.parse(new TextDecoder().decode(raw))
        if (this.stopped) return
        this.update({date:new URLSearchParams(edit.selection).get('date') || '',blocked:undefined})
        sending=edit
        const result=await this.deliver(edit)
        sending=undefined
        await transaction('edits','readwrite',s=>s.delete(row.seq))
        this.disk.shift()
        const pending=this.waiting.get(row.seq)
        this.waiting.delete(row.seq)
        if (pending) pending.resolve(result)
        this.update({date:'',recovered:this.state.recovered+(pending ? 0 : 1)})
      }
    } catch (cause) {
      const message=cause instanceof Error ? cause.message : ''
      // Never suggest dropping an unacknowledged request on a timeout or a session error.
      if (sending && /명단이 변경|담당 학급 또는 담당 수업|담임 학급의 하루 출결|수정할 수 없는 기록|수업이 없는 교시|출결을 입력할 학생이 없|조회할 날짜와 교시|같은 작업 번호/.test(message)) {
        const params=new URLSearchParams(sending.selection)
        const scope=sending.body.field==='note' ? '담임 비고' : params.has('allPeriods') ? '하루 전체' : params.get('period')+'교시'
        const who=sending.body.student ? '개별' : '전체'
        const value=sending.body.field==='note' ? '수정' : (sending.body.bulkValue || sending.body.value)
        this.update({blocked:{seq:this.disk[0].seq,description:[scope,who,value].join(' · ')},
          error:'저장이 거절되었습니다. 해당 날짜의 명단과 권한을 확인해 주세요.'})
      } else {
        this.update({error:this.unsaved.length && this.state.error || (/로그인|인증이 만료/.test(message) ?
          '입력한 계정으로 다시 로그인한 후 출결을 열어 주세요.' :
          '저장 확인을 받지 못했습니다. 연결이 복구되면 입력 순서대로 다시 전송합니다.')})
      }
    } finally {this.running=false}
  }
  async cancelRejected(seq:number){
    if (this.stopped || this.running || this.state.blocked?.seq!==seq || this.disk[0]?.seq!==seq) return
    this.running=true
    try {
      await transaction('edits','readwrite',s=>s.delete(seq))
      this.disk.shift()
      this.waiting.get(seq)?.reject(Error('거절된 저장 요청을 취소했습니다.'))
      this.waiting.delete(seq)
      this.update({blocked:undefined,error:'',date:'',recovered:this.state.recovered+1})
    } catch {
      this.update({error:'기기에서 취소하지 못했습니다. 저장소를 확인해 주세요.'})
      return
    } finally {this.running=false}
    await this.retry()
  }
  async retry(){
    if (this.stopped || this.running || this.saving) return
    if (this.state.loading) return this.start()
    this.update({error:'',blocked:undefined})
    await this.persist()
    if (!this.state.error) await this.drain()
  }
  async exportCheckpoint(previous?:number) {
    const revision=this.generation
    const count=await transaction('edits','readonly',s=>s.index('owner').count(this.owner))
    if (this.stopped || this.state.loading || this.state.error || count || this.state.pending ||
        revision!==this.generation || (previous!==undefined && previous!==revision)) {
      throw Error('미전송 기록 또는 내려받기 중 변경된 출결이 있습니다. 전송 완료 후 다시 내려받아 주세요.')
    }
    return revision
  }
  get unsafeToClose(){return this.unsaved.length>0}
  stop(){this.stopped=true}
}

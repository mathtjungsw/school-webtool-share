// Shared with mobile. Refresh credentials stay in RAM and go only to Firebase Secure Token.
const project = 'ungcheon-school-helper'
const settings = 'https://ungcheon-school-helper-mobile.web.app/__/firebase/init.json'
const root = 'projects/' + project + '/databases/(default)/documents'
const utf8 = new TextEncoder()
const hex = (bytes:Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('')
async function digest(value:string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',utf8.encode(value))))
}

// Same transformation in the administrator's importer. No real email addresses.
export async function schoolCredential(name:string, password:string) {
  const owner = await digest('ungcheon.staff.v1/' + await digest(name))
  return credentialForOwner(owner,password)
}

export async function credentialForOwner(owner:string,password:string) {
  const key = await crypto.subtle.importKey('raw',utf8.encode(password),'PBKDF2',false,['deriveBits'])
  const bits = await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:utf8.encode(owner),iterations:210000},key,256)
  return {owner,email:owner+'@staff.ungcheon.invalid',password:hex(new Uint8Array(bits))}
}

export async function firebaseLogin(input:string,password:string,channel:'pc'|'mobile',transport:typeof fetch=fetch) {
  clearStaffViews()
  const started = loginEpoch
  const name=input.trim()
  const denied='이름 또는 공통 비밀번호가 올바르지 않습니다.'
  if (!name || name.length>30 || !password) throw Error(denied)
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),35000)
  const request=async(url:string,body?:unknown,id?:string)=>{
    const response=await transport(url,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      signal:controller.signal,credentials:'omit',cache:'no-store',redirect:'error',
      headers:{...(body?{'Content-Type':'application/json'}:{}),...(id?{Authorization:'Bearer '+id}:{})}})
    if(!response.ok) {
      if (response.status===429) throw Error('잠시 뒤 다시 로그인해 주세요.')
      if (response.status===403 || (response.status===400 && !id)) throw Error(denied)
      throw Error('failed')
    }
    return response.json()
  }
  try {
    const [config,account]=await Promise.all([request(settings),schoolCredential(name,password)])
    if(config.projectId!==project || !config.apiKey) throw Error('invalid config')
    const auth=await request('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+encodeURIComponent(config.apiKey),
      {email:account.email,password:account.password,returnSecureToken:true})
    if(!auth.idToken || auth.localId!=='staff_'+account.owner) throw Error(denied)
    const token='fl1.'+hex(crypto.getRandomValues(new Uint8Array(32)))+'.'+encodeURIComponent(name)
    const path=root+'/schools/ungcheon/loginTickets/'+await digest(token)
    const result=await request('https://firestore.googleapis.com/v1/'+root+':commit',{writes:[{
      update:{name:path,fields:{owner:{stringValue:account.owner},channel:{stringValue:channel}}},
      updateTransforms:[{fieldPath:'issued',setToServerValue:'REQUEST_TIME'}],currentDocument:{exists:false}
    }]},auth.idToken)
    const issued=Date.parse(result.writeResults?.[0]?.transformResults?.[0]?.timestampValue)
    if(!Number.isFinite(issued)) throw Error('missing time')
    const until = issued+(channel==='pc'?120:72)*3600000
    if (started !== loginEpoch) throw Error('cancelled')
    current = createStaffViews(name,token,until,account.owner,auth,config.apiKey,transport)
    return {name,token,expiresAt:new Date(until).toISOString()}
  } catch(error) {
    if(error instanceof Error && [denied,'잠시 뒤 다시 로그인해 주세요.'].includes(error.message)) throw error
    throw Error('학교 로그인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  } finally { clearTimeout(timer) }
}

type ViewKind = 'notices'|'schedule'
export class StaffViewDenied extends Error {}
let loginEpoch=0
let current:ReturnType<typeof createStaffViews>|undefined
export function clearStaffViews() {
  loginEpoch++
  current=undefined
}
export function staffViewsAvailable(token:string) {
  return !!current && current.token===token && Date.now()<Math.min(current.until,Date.parse('2027-02-05T15:00:00Z'))
}

function createStaffViews(name:string,token:string,until:number,owner:string,
  auth:{idToken:string;refreshToken:string;expiresIn:string},apiKey:string,transport:typeof fetch) {
  let id=auth.idToken, refresh=auth.refreshToken
  let renewAt=Date.now()+(Number(auth.expiresIn)||3600)*1000-90000
  const pending=new Map<string,Promise<unknown>>()
  const cache=new Map<ViewKind,{version:string;data:unknown}>()
  let status:{at:number;notices:string;schedule:string}|undefined
  function once<T>(key:string,fn:()=>Promise<T>) {
    const task=pending.get(key)
    if (task) return task as Promise<T>
    const next=fn().finally(()=>pending.delete(key))
    pending.set(key,next)
    return next
  }
  async function request(url:string,body?:string) {
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),5000)
    try {
      const response=await transport(url,{credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal,
        ...(body ? {method:'POST',body,headers:{'Content-Type':'application/x-www-form-urlencoded'}} :
          {method:'GET',headers:{Authorization:'Bearer '+id}})})
      if (response.status===401 || response.status===403 || (body && response.status===400)) throw new StaffViewDenied()
      if (!response.ok) throw Error('view unavailable')
      return await response.json()
    } finally { clearTimeout(timer) }
  }
  async function get(key:string) {
    if (Date.now()>=renewAt) await once('refresh',async()=>{
      if (!refresh) throw new StaffViewDenied()
      const result=await request('https://securetoken.googleapis.com/v1/token?key='+encodeURIComponent(apiKey),
        'grant_type=refresh_token&refresh_token='+encodeURIComponent(refresh))
      if (result.user_id!=='staff_'+owner || !result.id_token) throw new StaffViewDenied()
      id=result.id_token
      refresh=result.refresh_token || refresh
      renewAt=Date.now()+(Number(result.expires_in)||3600)*1000-90000
    })
    const response=await request('https://firestore.googleapis.com/v1/'+root+'/schools/ungcheon/readViews/'+key)
    return response.fields
  }
  const read=(kind:ViewKind,manual:boolean)=>once(kind,async()=>{
    if (manual || !status || Date.now()-status.at>=60000) {
      status=await once('status',async()=>{
        const fields=await get('status')
        return {at:Date.now(),notices:fields.notices.stringValue,schedule:fields.schedule.stringValue}
      })
    }
    const version=status[kind]
    if (!/^[a-f0-9]{64}$/.test(version)) { cache.delete(kind); return null }
    let item=cache.get(kind)
    if (!item || item.version!==version) {
      const fields=await get(kind==='notices'?'notices':owner)
      const data=JSON.parse(fields.payload.stringValue)
      if (kind==='notices' ? !Array.isArray(data) : !data || data.teacherTimetable?.name!==name ||
        data.teacherTimetable?.slots?.length!==35 || !Array.isArray(data.timetableChanges) ||
        !Array.isArray(data.timetableOverrides)) return null
      item={version,data}
      cache.set(kind,item)
    }
    return {...item,checkedAt:status.at}
  })
  return {token,name,until,read,invalidate:()=>{status=undefined}}
}
export function invalidateStaffViews() { current?.invalidate() }
export async function readStaffView<T>(name:string,token:string,kind:ViewKind,manual=false) {
  const session=current
  if (!session || name!==session.name || !staffViewsAvailable(token)) return null
  try {
    const result=await session.read(kind,manual)
    if (current!==session || !staffViewsAvailable(token)) return null
    return result && {version:result.version,checkedAt:result.checkedAt,data:structuredClone(result.data) as T}
  } catch(error) {
    if (error instanceof StaffViewDenied && current===session) {
      clearStaffViews()
      throw error
    }
    return null
  }
}

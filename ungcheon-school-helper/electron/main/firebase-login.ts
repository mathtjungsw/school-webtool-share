// Also used by the mobile PWA. Never persist or forward Firebase refresh tokens.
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
    return {name,token,expiresAt:new Date(issued+(channel==='pc'?120:72)*3600000).toISOString()}
  } catch(error) {
    if(error instanceof Error && [denied,'잠시 뒤 다시 로그인해 주세요.'].includes(error.message)) throw error
    throw Error('학교 로그인 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  } finally { clearTimeout(timer) }
}

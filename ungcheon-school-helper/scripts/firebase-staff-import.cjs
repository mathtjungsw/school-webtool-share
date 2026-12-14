// Owner-only. Default mode compares the active Firestore staff snapshot to Firebase Auth.
// No roster exports or credential files. --apply receives the password on stdin only.
const fs=require('node:fs'), vm=require('node:vm'), ts=require('typescript')
const {createHash, webcrypto}=require('node:crypto')
const project='ungcheon-school-helper'
const school='firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents/schools/ungcheon/'
const auth='identitytoolkit.googleapis.com/v1/projects/'+project+'/accounts'
const digest=v=>createHash('sha256').update(v).digest('hex')
const check=value=>{if(!value) throw Error('invalid state')}
function context(){
  const ctx=vm.createContext({Date, Utilities:{DigestAlgorithm:{},Charset:{},
    computeDigest:(_,value)=>Array.from(new Int8Array(createHash('sha256').update(value).digest()))}})
  for(const file of ['FirestoreRepository','MigrationAdmin','MigrationCapture','MigrationServing','MigrationReplication','StaffAuth','Code']){
    vm.runInContext(fs.readFileSync(__dirname+'/../server/'+file+'.gs','utf8'),ctx)
  }
  return ctx
}
async function roster(api){
  const ctx=context(), decode=d=>ctx.migrationDecode_({mapValue:{fields:d.fields}})
  const roots=await api(school+'primaryEpochs?mask.fieldPaths=phase&mask.fieldPaths=resources')
  const active=roots.documents.map(decode).filter(r=>r.phase==='PRIMARY')
  check(active.length===1)
  const head=active[0].resources.find(r=>r.resource==='staff')
  check(head && /^[a-f0-9]{64}$/.test(head.digest))
  const manifest=decode(await api(school+'servingResources/'+head.digest))
  check(manifest.resource==='staff' && manifest.chunkRefs.length<=10)
  const chunks=new Map()
  for(const ref of manifest.chunkRefs){
    check(/^[a-f0-9]{64}$/.test(ref))
    const path='servingChunks/'+ref
    chunks.set(path,{data:decode(await api(school+path))})
  }
  const capture=ctx.migrationReadServingResource_({get:()=>({data:manifest}),batchGet:paths=>paths.map(path=>chunks.get(path))},head)
  ctx.readObjects_=sheet=>sheet==='교원명렬정보'?[{version:1}]:capture.records.map(r=>{
    const cells=ctx.migrationDecode_(r.payload).cells
    return Object.fromEntries(capture.headers.map((h,i)=>[h,cells[i]]))
  })
  const members=ctx.getStaffRoster_().members
  check(members.length>0 && members.length<=200)
  const hashes=new Set(members.map(m=>digest(m.name.trim())))
  for(const h of vm.runInContext('STAFF_ADDITIONAL_LOGIN_NAME_HASHES',ctx)){
    const bytes=Buffer.from(h,'base64')
    check(bytes.length===32);hashes.add(bytes.toString('hex'))
  }
  return [...hashes].map(h=>digest('ungcheon.staff.v1/'+h))
}
async function enroll(api,owners,password,derive){
  const localId=owners.map(owner=>'staff_'+owner)
  const existing=(await api(auth+':lookup',{localId})).users||[]
  const byUid=new Map(existing.map(u=>[u.localId,u]))
  const pending=[]
  for(const owner of owners){
    const uid='staff_'+owner,user=byUid.get(uid)
    if(user) {
      check(!user.disabled && user.email===owner+'@staff.ungcheon.invalid')
      if(JSON.parse(user.customAttributes||'{}').ungcheonStaff===true) continue
      check(!user.customAttributes)
    }
    pending.push({owner,uid,create:!user})
  }
  console.log('expected',owners.length,'already enrolled',owners.length-pending.length,'pending',pending.length)
  if(!password)return
  check(password.length>=8)
  for(const {owner,uid,create} of pending){
    const {email,password:derived}=await derive(owner,password)
    if(create)check((await api(auth,{localId:uid,email,password:derived})).localId===uid)
    const updated=await api(auth+':update',{localId:uid,...(create?{}:{password:derived}),customAttributes:JSON.stringify({ungcheonStaff:true})})
    check(updated.localId===uid)
  }
  console.log('completed',pending.length)
}
async function main(){
  const cli=require('firebase-tools/lib/auth')
  const account=cli.getGlobalDefaultAccount()
  const token=(await cli.getAccessToken(account.tokens.refresh_token,['https://www.googleapis.com/auth/cloud-platform'])).access_token
  const api=async(path,body)=>{
    const res=await fetch('https://'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      redirect:'error',body:body?JSON.stringify(body):undefined})
    if(!res.ok){console.error('request failed',res.status);throw Error('http')}
    return res.json()
  }
  const owners=await roster(api)
  const apply=process.argv[2]==='--apply'
  const lib={}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(__dirname+'/../electron/main/firebase-login.ts','utf8'),{
    compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
  }).outputText,{exports:lib,crypto:webcrypto,TextEncoder})
  if(apply){
    check(!process.stdin.isTTY)
    const config=await api('identitytoolkit.googleapis.com/admin/v2/projects/'+project+'/config')
    check(config.signIn?.email?.enabled && config.signIn.email.passwordRequired)
  }
  const password=apply?fs.readFileSync(0,'utf8').replace(/\r?\n$/,''):null
  if(apply)check(password)
  await enroll(api,owners,password,lib.credentialForOwner)
}
module.exports={enroll}
if(require.main===module) main().catch(e=>{console.error('Staff import stopped',e.name,e.stack?.match(/firebase-staff-import\.cjs:\d+/)?.[0]);process.exitCode=1})

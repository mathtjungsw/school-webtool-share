const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm')
const ts = require('typescript'), {createHash,randomUUID} = require('node:crypto')
const project='demo-ungcheon-migration', prod='ungcheon-school-helper'
assert.equal(process.env.GCLOUD_PROJECT,project)
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8185')
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9195')
const db='http://127.0.0.1:8185/v1/projects/'+project+'/databases/(default)/documents'
const auth='http://127.0.0.1:9195/identitytoolkit.googleapis.com/v1/'
const admin={Authorization:'Bearer owner','Content-Type':'application/json'}
const login={}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('../electron/main/firebase-login.ts','utf8'), {
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
}).outputText,{exports:login,fetch,TextEncoder,crypto,setTimeout,clearTimeout,AbortController,Error})
const props=new Map(), config={schoolId:'ungcheon',projectId:prod}, records=new Map()
let reads=0
const ctx=vm.createContext({
  Date,Utilities:{DigestAlgorithm:{},Charset:{},computeDigest:(_,s)=>Array.from(new Int8Array(createHash('sha256').update(s).digest()))},
  PropertiesService:{getScriptProperties:()=>({getProperties:()=>Object.fromEntries(props),getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
  migrationPrimaryConfig_:()=>config,migrationPrimaryServing_:()=>true,migrationWithSourceLock_:fn=>fn(),
  migrationPrimaryRepository_:()=>({get:k=>{reads++;return records.get(k)}})
})
for (const file of ['Code','StaffAuth','FirebaseLogin']) vm.runInContext(fs.readFileSync('../server/'+file+'.gs','utf8'),ctx)
ctx.sha256_=s=>createHash('sha256').update(s).digest('hex')
ctx.staffAuthVersion_=()=>1
ctx.mobileSessionAuthVersion_=()=>({current:'demo'})
ctx.mobileAssertViewer_=name=>name
const name='가상교직원', password=randomUUID()
async function run(){
  const account=await login.schoolCredential(name,password)
  const localId='staff_'+account.owner
  const signup=await fetch(auth+'projects/'+project+'/accounts',{headers:admin,method:'POST',body:JSON.stringify({localId,email:account.email,password:account.password})})
  assert.equal(signup.status,200)
  let last, bearer
  async function transport(url,options){
    if(url==='https://ungcheon-school-helper-mobile.web.app/__/firebase/init.json') return Response.json({projectId:prod,apiKey:'demo'})
    if(url==='https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo'){
      assert.ok(!options.body.includes(password))
      return fetch(auth+'accounts:signInWithPassword?key=demo',options)
    }
    assert.equal(url,'https://firestore.googleapis.com/v1/projects/'+prod+'/databases/(default)/documents:commit')
    bearer=options.headers.Authorization
    last=JSON.parse(options.body).writes[0]
    last.update.name=last.update.name.replace(prod,project)
    const response=await submit(last)
    if(response.ok) {
      const path=last.update.name.split('/ungcheon/')[1]
      const doc=await (await fetch(db+'/schools/ungcheon/'+path,{headers:admin})).json()
      records.set(path,{data:{owner:doc.fields.owner.stringValue,channel:doc.fields.channel.stringValue,issued:new Date(doc.fields.issued.timestampValue)}})
    }
    return response
  }
  const submit=write=>fetch(db+':commit',{method:'POST',headers:{Authorization:bearer,'Content-Type':'application/json'},body:JSON.stringify({writes:[write]})})
  await assert.rejects(login.firebaseLogin(name,password,'pc',transport),/비밀번호/)
  const api=async(path,data)=>{
    const result=await fetch('http://127.0.0.1:9195/'+path.replace(prod,project),{headers:admin,method:'POST',body:JSON.stringify(data)})
    assert.equal(result.status,200)
    return result.json()
  }
  const owners=[account.owner,(await login.schoolCredential('교직원둘',password)).owner]
  const {enroll}=require('./firebase-staff-import.cjs')
  await enroll(api,owners,password,login.credentialForOwner)
  await enroll(api,owners,password,login.credentialForOwner)
  await assert.rejects(login.firebaseLogin(name,'wrong','pc',transport),/비밀번호/)
  for (const channel of ['pc','mobile']){
    const result=await login.firebaseLogin(name,password,channel,transport)
    const token=result.token
    const proof=records.get('loginTickets/'+ctx.loginDigest_(token))?.data
    assert.ok(proof,'stored receipt')
    assert.ok(proof.channel===channel && proof.owner===ctx.loginDigest_('ungcheon.staff.v1/'+ctx.loginDigest_(name)),'receipt metadata')
    assert.ok(decodeURIComponent(token.slice(69))===name,'name roundtrip')
    assert.ok(Math.abs(Date.parse(result.expiresAt)-Date.now()-(channel==='pc'?120:72)*3600000)<10000)
    const url=db+'/schools/ungcheon/'+last.update.name.split('/ungcheon/')[1]
    assert.equal((await fetch(url,{headers:{Authorization:bearer}})).status,403)
    const spoof=structuredClone(last)
    spoof.update.name=spoof.update.name.replace(/[a-f0-9]{64}$/,'0'.repeat(64))
    spoof.update.fields.owner.stringValue='0'.repeat(64)
    assert.equal((await submit(spoof)).status,403)
    const key=channel==='pc'?ctx.staffSessionKey_(token):'UNG_MOBILE_SESSION_'+ctx.sha256_(token).slice(0,40)
    const pc=()=>ctx.staffRequire_({staffToken:token}).name
    const mobile=()=>ctx.mobileAssertAccess_({viewerName:name,accessToken:token})
    const verify=channel==='pc'?pc:mobile
    assert.throws(channel==='pc'?mobile:pc)
    assert.equal(verify(),name)
    const before=reads
    assert.equal(verify(),name);assert.equal(reads,before)
    ctx.closeLoginReceipt_(key,Date.parse(result.expiresAt))
    assert.throws(verify)
    props.delete(key)
    records.get('loginTickets/'+ctx.loginDigest_(token)).data.issued=new Date(0)
    assert.throws(verify)
  }
  console.log('PASS direct login without Apps Script, claims, password, channel, expiry, replay, denied reads, forged owner, cached bridge')
}
run().catch(e=>{console.error(e.name,e.message.slice(0,110),e.stack.match(/:\d+:\d+/g));process.exitCode=1})

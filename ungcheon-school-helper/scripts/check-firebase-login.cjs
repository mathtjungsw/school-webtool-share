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
}).outputText,{exports:login,fetch,TextEncoder,crypto,setTimeout,clearTimeout,AbortController,Error,structuredClone})
const props=new Map(), config={schoolId:'ungcheon',projectId:prod}, records=new Map()
let reads=0
const ctx=vm.createContext({
  Date,Utilities:{DigestAlgorithm:{},Charset:{},computeDigest:(_,s)=>Array.from(new Int8Array(createHash('sha256').update(s).digest()))},
  PropertiesService:{getScriptProperties:()=>({getProperties:()=>Object.fromEntries(props),getProperty:k=>props.get(k),setProperty:(k,v)=>props.set(k,v)})},
  migrationPrimaryConfig_:()=>config,migrationPrimaryServing_:()=>true,migrationWithSourceLock_:fn=>fn(),
  migrationPrimaryRepository_:()=>({get:k=>{reads++;return records.get(k)}})
})
for (const file of ['Code','StaffAuth','FirebaseLogin','StaffViews','FirestoreRepository','DatedSchoolPlan']) vm.runInContext(fs.readFileSync('../server/'+file+'.gs','utf8'),ctx)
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
  let last, bearer, viewCalls=0
  const prefix='https://firestore.googleapis.com/v1/projects/'+prod+'/databases/(default)/documents/schools/ungcheon/'
  async function transport(url,options){
    if(url==='https://ungcheon-school-helper-mobile.web.app/__/firebase/init.json') return Response.json({projectId:prod,apiKey:'demo'})
    if(url==='https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo'){
      assert.ok(!options.body.includes(password))
      return fetch(auth+'accounts:signInWithPassword?key=demo',options)
    }
    if (url.startsWith(prefix+'readViews/')) {
      viewCalls++
      assert.equal(options.cache,'no-store')
      return fetch(db+'/schools/ungcheon/'+url.slice(prefix.length),options)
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
  const school=db+'/schools/ungcheon/'
  const access='readAccess/current', path='readViews/'+owners[0]
  const seed=async(key,value)=>{
    const res=await fetch(school+key,{method:'PATCH',headers:admin,body:JSON.stringify(ctx.migrationEncode_(value).mapValue)})
    assert.equal(res.status,200)
  }
  const table={name,slots:Array.from({length:35},(_,i)=>({value:i?'':'가상수업',locked:false}))}
  const teacher=ctx.attachDatedTeacherPlans_({teachers:[table]},{teachers:{[name]:{'2026-12-21':['임시수업']}},days:{'2026-12-21':[['월 1'],[]]}}).teachers[0]
  const original={requesterName:name,originalTeacher:name,replacementTeacher:'가상교사',originalClass:'101',status:'approved',originalDate:'2026-12-15',originalSlotIndex:0,note:'exclude'}
  const data=ctx.staffViewSchedule_(name,teacher,[{teacherName:name,id:1,note:'exclude'},{teacherName:'타인',id:2}],
    [original,{...original,status:'pending'},{...original,status:'cancelled',requesterAppliedAt:'today'},
      {...original,originalClass:'301',originalSlotIndex:5},{...original,status:'pending',requesterAppliedAt:'today'}],[])
  assert.equal(data.timetableChanges.length,2)
  assert.equal(data.teacherTimetable.pulledLessons.length,1)
  assert.ok(!JSON.stringify(data).includes('exclude'))
  const acl={owners:[owners[0]],hashes:{}}
  const markers={notices:'a'.repeat(64),schedule:'b'.repeat(64)}
  await seed(path,{payload:JSON.stringify(data)})
  await seed('readViews/'+owners[1],{payload:'{}'})
  await seed('readViews/notices',{payload:JSON.stringify([{id:1,title:'가상 공지'}])})
  const forbidden=async(key,options={})=>assert.equal((await fetch(school+key,{headers:{Authorization:bearer},...options})).status,403)
  for (const channel of ['pc','mobile']){
    await seed(access,acl)
    await seed('readViews/status',markers)
    const result=await login.firebaseLogin(name,password,channel,transport)
    const token=result.token
    assert.match(token,/^fl2\./)
    const read=(kind,force=false)=>login.readStaffView(name,token,kind,force)
    const beforeViews=viewCalls
    const [notice,personal,duplicate]=await Promise.all([read('notices'),read('schedule'),read('schedule')])
    assert.equal(notice.data[0].title,'가상 공지')
    assert.equal(personal.data.teacherTimetable.slots[0].value,'가상수업')
    assert.equal(duplicate.data.teacherTimetable.datedSlots['2026-12-21'][0],'임시수업')
    assert.equal(viewCalls-beforeViews,3)
    await read('schedule')
    assert.equal(await login.readStaffView('타인',token,'schedule'),null)
    assert.equal(await login.readStaffView(name,'different','schedule'),null)
    assert.equal(viewCalls-beforeViews,3)
    await read('schedule',true)
    assert.equal(viewCalls-beforeViews,4)
    await seed('readViews/status',{...markers,notices:'c'.repeat(64)})
    await read('notices',true)
    assert.equal(viewCalls-beforeViews,6)
    await forbidden('readViews/'+owners[1])
    await forbidden('readViews')
    await forbidden(access)
    await forbidden('primaryEpochs/'+owners[0])
    await forbidden(path,{method:'DELETE'})
    await forbidden(path,{headers:{}})
    await seed('readViews/status',{...markers,schedule:''})
    await forbidden(path)
    assert.equal(await read('schedule',true),null)
    await seed('readViews/status',markers)
    await seed(access,{...acl,owners:[]})
    await assert.rejects(read('schedule',true),login.StaffViewDenied)
    assert.equal(await read('schedule'),null)
    const proof=records.get('loginTickets/'+ctx.loginDigest_(token))?.data
    assert.ok(proof,'stored receipt')
    assert.ok(proof.channel===channel && proof.owner===ctx.loginDigest_('ungcheon.staff.v1/'+ctx.loginDigest_(name)),'receipt metadata')
    assert.ok(decodeURIComponent(token.slice(69))===name,'name roundtrip')
    assert.ok(Math.abs(Date.parse(result.expiresAt)-Date.now()-360*3600000)<10000)
    const url=db+'/schools/ungcheon/'+last.update.name.split('/ungcheon/')[1]
    assert.equal((await fetch(url,{headers:{Authorization:bearer}})).status,403)
    const spoof=structuredClone(last)
    spoof.update.name=spoof.update.name.replace(/[a-f0-9]{64}$/,'0'.repeat(64))
    spoof.update.fields.owner.stringValue='0'.repeat(64)
    assert.equal((await submit(spoof)).status,403)
    const key=channel==='pc'?ctx.staffSessionKey_(token):'UNG_MOBILE_SESSION_'+ctx.sha256_(token).slice(0,40)
    const legacy='fl1.'+token.slice(4)
    const legacyProof={...proof,issued:new Date(Date.now()-((channel==='pc'?120:72)+1)*3600000)}
    records.set('loginTickets/'+ctx.loginDigest_(legacy),{data:legacyProof})
    assert.equal(ctx.loginReceipt_(legacy,channel,key+'legacy',name),null)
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
  console.log('PASS direct login, notices, personal timetable, dates, deduplication, version checks, cross-user denial, revocation, expiry, cached bridge')
}
run().catch(e=>{console.error(e.name,e.message.slice(0,110),e.stack.match(/:\d+:\d+/g));process.exitCode=1})

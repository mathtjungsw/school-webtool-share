'use strict'
process.env.TZ='Asia/Seoul'
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const {fixture}=require('./migration-tracking-fixture.cjs'),{repoFixture}=require('./migration-replica-fixture.cjs')
let passed=0;function test(name,fn){fn();passed++;console.log('PASS '+name)}
function setup(seed){
  const f=fixture();for(const name of ['MigrationServing','MigrationBackend','MigrationPrimary','MigrationReturn','AttendanceAssignments','AttendanceHistory'])new vm.Script(fs.readFileSync(path.join(__dirname,'../server/'+name+'.gs'),'utf8'),{filename:name}).runInContext(f.ctx)
  f.book.getSheetByName('교원명렬').appendRow(['teacher-1','Synthetic Teacher','교사','Test','Math',''])
  f.book.getSheetByName('교원명렬정보').appendRow([1,'Synthetic','Synthetic','2026-11-13',1])
  if(seed)seed(f);f.enable()
  const ref=f.ctx.migrationFreezeBaseline_(f.book),source=f.ctx.migrationReplicaSource_(f.book,ref),repo=repoFixture(f.ctx),cache=new Map()
  f.ctx.CacheService={getScriptCache:()=>({get:k=>cache.get(k)||null,put:(k,v)=>cache.set(k,v),remove:k=>cache.delete(k)})}
  for(let i=0;i<100;i++)if(f.ctx.migrationRunReplica_(repo,source,ref,{maxSteps:40}).status==='IDLE')break
  while(f.ctx.migrationServingStep_(repo,ref).status!=='IDLE'){}
  const config={schemaVersion:1,sourceBookId:f.book.getId(),projectId:'ungcheon-school-helper',schoolId:'synthetic-primary',baselineRef:ref,preparedAt:Date.now()-700000,notBefore:Date.now()-100000,deploymentVersion:999,sourceFingerprint:'a'.repeat(64)}
  f.ctx.migrationOperationsSaveConfig_(config);f.ctx.migrationPrimaryRepository_=()=>repo
  const prepared=f.ctx.migrationPreparePrimary_(config,config)
  function drain(){const c=f.ctx.migrationPrimaryConfig_();c.preparedAt-=700000;c.notBefore-=700000;f.ctx.migrationPrimarySave_(c);return f.ctx.migrationFreezePrimarySource_()}
  function activate(){drain();while(f.ctx.migrationVerifyPrimaryStep_().status!=='COMPLETE'){};return f.ctx.migrationActivatePrimary_()}
  function backup(force=false){for(let i=0;i<50;i++){const r=f.ctx.migrationBackupStep_(force);if(r.status==='COMPLETE')return r}throw Error('backup did not finish')}
  function returnToSheets(){f.ctx.migrationBeginReturn_();for(let i=0;i<50;i++){const r=f.ctx.migrationCompleteReturn_();if(r.activeBackend==='SHEETS')return r}throw Error('return did not finish')}
  return {...f,repo,ref,config,prepared,cache,drain,activate,backup,returnToSheets,root:()=>f.ctx.migrationPrimaryRoot_(repo,f.ctx.migrationPrimaryConfig_()).data}
}
const create={action:'addLink',operationId:'synthetic-primary-create',department:'Test',title:'Synthetic',url:'https://example.com',registeredBy:'Synthetic Teacher'}
test('the first replacement freezes the original November record id from a legacy roster',()=>{
  const f=setup(g=>{
    g.book.getSheetByName('학생명렬').appendRow(['10101','Legacy','','','1','1','1','',''])
    g.book.getSheetByName('학생명렬정보').appendRow([7,'Synthetic','Synthetic','2026-11-25',1])
  })
  f.activate()
  const original='s-'+f.ctx.migrationHash_(['2026','1-1-1','1101','Legacy']).slice(0,40)
  const reply=f.post({action:'replaceStudentRoster',sourceFileName:'test',operationId:'legacy-roster-change',
    adminPassword:'synthetic-admin',rosterVersion:7,attendanceLinks:{'1202':'10101'},students:[{studentId:'1202',name:'Updated'}]})
  assert.ok(reply.ok,reply.error)
  const versions=f.root().attendanceHistory.rosters
  assert.equal(versions[0].from,'2026-11-25')
  const rows=versions.map(version=>f.ctx.attendanceReadArchive_(f.repo,version.ref)[0])
  assert.equal(rows[0].name,'Legacy')
  assert.equal(rows[1].name,'Updated')
  assert.equal(rows[0].attendanceId,original)
  assert.equal(rows[1].attendanceId,original)
})

test('dated attendance rosters retain identities on reviewed changes and isolate reused numbers',()=>{
  const f=setup();f.activate()
  const c=f.ctx.migrationPrimaryConfig_(),day=f.ctx.Utilities.formatDate(new Date(),'Asia/Seoul','yyyy-MM-dd')
  const next=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10)
  const roster=date=>f.ctx.migrationWithBackend_(f.ctx.migrationPrimaryReader_(f.repo,c),c.sourceBookId,false,
    ()=>f.ctx.attendanceRosterAt_(date)).response.students
  const replace=(id,students,rosterVersion,attendanceLinks={})=>f.post({action:'replaceStudentRoster',sourceFileName:'test',
    operationId:'test-attendance-roster-'+id,adminPassword:'synthetic-admin',students,rosterVersion,attendanceLinks})
  const one={studentId:'10101',name:'Old'},two={studentId:'1102',name:'Two'},three={studentId:'1103',name:'Three'}
  const first=replace(1,[one,two,three],0)
  assert.ok(first.ok,first.error)
  const before=roster(day)
  const changed=[{studentId:'1201',name:'Renamed'},{studentId:'1101',name:'Two'},three]
  const second=replace(2,changed,1,{'1201':'1101','1101':''})
  assert.ok(second.ok,second.error)
  const after=roster(next),ref=(list,id)=>list.find(s=>s.studentId===id).attendanceId
  assert.deepEqual(roster(day),before)
  assert.equal(ref(after,'1201'),ref(before,'1101'))
  assert.equal(ref(after,'1103'),ref(before,'1103'))
  assert.ok(before.every(s=>s.attendanceId!==ref(after,'1101')))
  assert.equal(replace(3,changed,1).ok,false)
  assert.equal(replace(4,changed,2,{'1101':'1201','1201':'1201'}).ok,false)
  assert.deepEqual(roster(next),after)
})

test('personal lesson history uses last complete timetable before a day of repeated replacements',()=>{
  const f=setup(); f.activate()
  const c=f.ctx.migrationPrimaryConfig_(),day=f.ctx.Utilities.formatDate(new Date(),'Asia/Seoul','yyyy-MM-dd')
  const next=new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10)
  const lesson=date=>f.ctx.migrationWithBackend_(f.ctx.migrationPrimaryReader_(f.repo,c),c.sourceBookId,false,
    ()=>f.ctx.attendancePersonalAt_(date)).response.students[0].slots['월1'].subject
  const replace=subject=>{
    const reply=f.post({action:'replaceStudentTimetable',operationId:'test-attendance-lesson-'+subject,adminPassword:'synthetic-admin',
      timetable:{students:[{student:{studentId:'1101',grade:'1',className:'1',number:'1',name:'Synthetic'},slots:{'월1':{subject}}}]}})
    assert.ok(reply.ok,reply.error)
  }
  replace('initial')
  replace('intermediate')
  replace('latest')
  f.cache.clear()
  assert.equal(lesson(day),'initial')
  assert.equal(lesson(next),'latest')
})

test('staff views publish under CAS, invalidate with the source and isolate failures',()=>{
  const f=setup();f.activate()
  const {ctx,repo}=f
  for (const file of ['FirebaseLogin','StaffViews']) new vm.Script(fs.readFileSync(path.join(__dirname,'../server/'+file+'.gs'),'utf8'),{filename:file}).runInContext(ctx)
  ctx.STAFF_ADDITIONAL_LOGIN_NAME_HASHES=[]
  ctx.privateSchoolRevision_=()=>null
  ctx.readSchoolScheduleOverrides_=()=>[]
  ctx.mobileSchoolData_=()=>({teachers:[{name:'Synthetic Teacher',slots:Array.from({length:35},()=>({value:'Synthetic subject'}))}]})
  const publish=()=>ctx.publishStaffViews_(repo,ctx.migrationPrimaryConfig_(),true)
  assert.equal(publish().changed,2)
  const table='readViews/'+ctx.staffViewOwner_('Synthetic Teacher')
  const prior=repo.get(table)
  const notice=()=>JSON.parse(repo.get('readViews/notices').data.payload)
  const marker=()=>repo.get('readViews/status').data
  const old=marker()
  assert.equal(JSON.parse(prior.data.payload).teacherTimetable.name,'Synthetic Teacher')
  const add={action:'addNotice',title:'Synthetic',body:'Test',adminPassword:'synthetic-admin',operationId:'synthetic-view-notice'}
  let pending=false
  repo.setFault((stage,writes)=>{
    if(stage==='after' && writes.some(w=>w.path.includes('/primaryReceipts/'))) pending=marker().notices===''
  })
  const first=f.post(add)
  assert.equal(first.ok,true,first.error)
  assert.ok(pending)
  assert.notEqual(old.notices,marker().notices)
  assert.equal(marker().schedule,old.schedule)
  assert.equal(repo.get(table).updateTime,prior.updateTime)
  assert.deepEqual(notice(),f.post({action:'listNotices'}).data)
  repo.setFault((stage,writes)=>{
    if(stage==='before' && writes.some(w=>w.path==='readViews/notices')) throw Error('synthetic publish failure')
  })
  const second={...add,operationId:'synthetic-view-second',title:'Other'}
  assert.equal(f.post(second).ok,true)
  assert.equal(marker().notices,'')
  assert.equal(repo.get('readViews/status').data.notices,'')
  repo.setFault(null)
  assert.equal(f.post(second).ok,true)
  assert.equal(notice().length,2)
  assert.equal(f.root().revision,2)
  const next=f.root(),writes=[]
  ctx.invalidateStaffViews_(next,[{resource:'staff'}],writes)
  assert.equal(writes.find(w=>w.path==='readAccess/current').data.owners.length,0)
})
test('primary change markers are stable per resource, including both committee tables',()=>{
  const f=setup();f.activate()
  new vm.Script(fs.readFileSync(path.join(__dirname,'../server/PrivateSchoolData.gs'),'utf8')).runInContext(f.ctx)
  const read=()=>f.post({action:'getSyncManifest'}).data.resources
  const before=read()
  for(const key of ['links','notices','featureRequests','committees'])assert.match(before[key],/^fs:[a-f0-9]{64}$/)
  assert.equal(f.post(create).ok,true)
  const after=read()
  assert.notEqual(after.links,before.links)
  for(const key of ['notices','featureRequests','committees'])assert.equal(after[key],before[key])
  for(const resource of ['committeeEvents','committees']){
    const root=JSON.parse(JSON.stringify(f.root()))
    root.resources.find(r=>r.resource===resource).digest='f'.repeat(64)
    assert.notEqual(f.ctx.migrationManifestVersions_({mobileTimetableCacheScope:'fixture',root}).committees,after.committees)
  }
  assert.equal(Object.keys(f.ctx.migrationManifestVersions_({quotaBackup:true})).length,0)
})
test('cutover rejects early activation and incomplete parity; queued Sheets writer is fenced',()=>{
  const f=setup();assert.throws(()=>f.ctx.migrationFreezePrimarySource_(),e=>e.code==='MIGRATION_DRAIN_NOT_FINISHED')
  f.drain();assert.throws(()=>f.ctx.migrationActivatePrimary_(),e=>e.code==='MIGRATION_VERIFICATION_INCOMPLETE')
  const rows=f.book.getSheetByName('공유링크').getLastRow();assert.equal(f.post(create).ok,false)
  assert.throws(()=>f.ctx.migrationGatedRoute_(create,{name:'Synthetic Teacher'},()=>{throw Error('must not execute')}),e=>e.code==='MIGRATION_WRITE_PAUSED')
  assert.equal(f.book.getSheetByName('공유링크').getLastRow(),rows)
})
test('production dispatcher writes only Firestore and atomically retains exact retry receipt',()=>{
  const f=setup();assert.equal(f.activate().activeBackend,'FIRESTORE');const events=f.book.events.length,properties=JSON.stringify([...f.properties])
  f.ctx.syncHintEnabled_=()=>true
  const first=f.post(create);assert.equal(first.ok,true,first.error)
  const stamp=f.root().syncStamp
  assert.match(stamp,/^[a-f0-9]{64}$/)
  assert.deepEqual(f.post(create),first);assert.equal(f.root().revision,1)
  assert.equal(f.repo.get('syncSignals/current').data.stamp,stamp)
  assert.equal(f.post({...create,title:'different'}).ok,false);assert.equal(f.post({...create,staffToken:'bad'}).ok,false)
  assert.equal(f.post({action:'listLinks'}).data.length,1);assert.equal(f.book.events.length,events);assert.equal(JSON.stringify([...f.properties]),properties)
  const remove={action:'deleteLink',id:first.data.id,operationId:'synthetic-primary-delete',adminPassword:'synthetic-admin'}
  assert.equal(f.post(remove).ok,true);assert.equal(f.post(remove).ok,true);assert.equal(f.post({...remove,adminPassword:'bad'}).ok,false)
  assert.equal(f.root().revision,2);assert.equal(f.post({action:'listLinks'}).data.length,0)
  assert.notEqual(f.root().syncStamp,stamp)
  assert.equal(f.repo.get('syncSignals/current').data.stamp,f.root().syncStamp)
})
test('new deployed source can refresh only an unactivated preparation and restarts its drain barrier',()=>{
  const f=setup(),old=f.ctx.migrationPrimaryConfig_(),next=f.ctx.migrationPreparePrimary_(f.config,{...f.config,sourceFingerprint:'b'.repeat(64),deploymentVersion:1000})
  assert.notEqual(next.epoch,old.epoch);assert.ok(next.notBefore>=old.notBefore);assert.equal(next.sourceFingerprint,'b'.repeat(64))
  f.drain();assert.throws(()=>f.ctx.migrationPreparePrimary_(f.config,{...f.config,sourceFingerprint:'c'.repeat(64),deploymentVersion:1001}),e=>e.code==='MIGRATION_PRIMARY_SETUP_CONFLICT')
})
test('lost atomic commit acknowledgement is resolved from receipt; precommit failure leaves root intact',()=>{
  const f=setup();f.activate();let once=false
  f.repo.setFault((when,writes)=>{if(!once&&when==='after'&&writes.some(x=>x.path.includes('/primaryReceipts/'))){once=true;throw Error('lost acknowledgement')}})
  assert.equal(f.post(create).ok,true);f.repo.setFault(null);assert.equal(f.root().revision,1)
  f.repo.setFault((when,writes)=>{if(when==='before'&&writes.some(x=>x.path.includes('/primaryReceipts/')))throw Error('network failure')})
  assert.equal(f.post({...create,operationId:'synthetic-precommit-fail',title:'Different'}).ok,false);f.repo.setFault(null)
  assert.equal(f.root().revision,1);assert.equal(f.post({action:'listLinks'}).data.length,1)
})
test('idempotency survives both backend boundaries and Sheets retries no longer depend on Firestore',()=>{
  const old={action:'addFeatureRequest',operationId:'synthetic-before-cutover',requestType:'improvement',title:'Before',content:'Synthetic',author:'Synthetic Teacher'};let first
  const f=setup(g=>{g.enable();first=g.post(old);assert.equal(first.ok,true,first.error)})
  f.activate();assert.deepEqual(f.post(old),first);assert.equal(f.root().revision,0)
  assert.equal(f.post({...old,title:'Conflict'}).ok,false)
  const request={...old,operationId:'synthetic-after-cutover',title:'After'},created=f.post(request);assert.equal(created.ok,true,created.error)
  assert.equal(f.root().revision,1);f.returnToSheets();f.repo.setFault(()=>{throw Error('Firestore deliberately offline after return')})
  assert.deepEqual(f.post(request),created);assert.deepEqual(f.post(old),first);assert.equal(f.post({action:'listFeatureRequests'}).data.length,2)
  assert.equal(f.post({...request,content:'Conflict'}).ok,false);assert.equal(f.post({...request,staffToken:'bad'}).ok,false)
})
test('cached immutable payload avoids document reads, notices changed heads and survives eviction/corruption',()=>{
  const f=setup();f.activate();f.post(create);f.post({action:'listLinks'});let before=f.repo.metrics.gets
  assert.equal(f.post({action:'listLinks'}).data.length,1);assert.equal(f.repo.metrics.gets-before,1,'only current root is read')
  for(const k of f.cache.keys())f.cache.set(k,'corrupt')
  assert.equal(f.post({action:'listLinks'}).data.length,1)
  assert.equal(f.post({...create,operationId:'synthetic-cache-create-2',title:'Second',url:'https://example.com/second'}).ok,true);assert.equal(f.post({action:'listLinks'}).data.length,2)
  f.cache.clear();assert.equal(f.post({action:'listLinks'}).data.length,2)
  f.repo.setFault((when)=>{if(when==='get')throw Error('offline')});assert.equal(f.post({action:'listLinks'}).ok,false,'never stale Sheets fallback')
})
test('all real staff authentication uses the primary roster and retains existing sessions',()=>{
  const f=setup();new vm.Script(fs.readFileSync(path.join(__dirname,'../server/StaffAuth.gs'),'utf8')).runInContext(f.ctx)
  f.properties.set('UNG_MOBILE_SHARED_PASSWORD_HASH',f.ctx.sha256_('SYNTHETIC_SHARED_ONLY'))
  const login=f.post({action:'staffLogin',name:'Synthetic Teacher',password:'SYNTHETIC_SHARED_ONLY'});assert.equal(login.ok,true)
  const token=login.data.token;f.activate()
  assert.equal(f.post({...create,staffToken:token}).ok,true)
  // Changing only the stale shadow cannot revoke or introduce primary identities.
  f.book.getSheetByName('교원명렬').getRange(2,2).setValue('Stale Shadow Teacher')
  assert.equal(f.post({action:'staffSession',staffToken:token}).ok,true)
  assert.equal(f.post({action:'staffLogin',name:'Stale Shadow Teacher',password:'SYNTHETIC_SHARED_ONLY'}).ok,false)
  assert.equal(f.post({action:'staffSession',staffToken:'bad'}).ok,false)
})
test('daily quota recovery authenticates against the verified backup and rejects changed cells or writes',()=>{
  const f=setup()
  new vm.Script(fs.readFileSync(path.join(__dirname,'../server/StaffAuth.gs'),'utf8')).runInContext(f.ctx)
  f.ctx.SpreadsheetApp.openById=id=>{assert.equal(id,f.book.getId());return f.book}
  f.properties.set('UNG_MOBILE_SHARED_PASSWORD_HASH',f.ctx.sha256_('synthetic-quota-fixture'))
  f.activate();f.backup()
  const c=f.ctx.migrationPrimaryConfig_(),root=f.root()
  const state=f.repo.get(f.ctx.migrationPrimaryPath_(c)+'/sheetBackups/current').data
  const now=Date.now()
  const attestation={schemaVersion:1,epoch:c.epoch,revision:root.revision,confirmedAt:now,expiresAt:now+3600000,properties:root.properties,
    digests:Object.fromEntries(Object.entries(state.resources).map(([name,saved])=>[name,saved.contentDigest]))}
  assert.equal(f.ctx.migrationEnableQuotaBackup_(attestation).status,'PRIMARY_REACHABLE')
  const pause=()=>f.repo.setFault(when=>{if(when==='get')throw f.ctx.migrationError_('MIGRATION_URLFETCH_DAILY_QUOTA')})
  pause()
  assert.equal(f.ctx.migrationEnableQuotaBackup_(attestation).status,'VERIFIED_READ_BACKUP')
  const mobile={action:'verifyMobileViewer',viewerName:'Synthetic Teacher',password:'synthetic-quota-fixture'}
  assert.equal(f.post({...mobile,password:'wrong'}).ok,false)
  assert.equal(f.post(mobile).ok,true)
  const login=f.post({action:'staffLogin',name:'Synthetic Teacher',password:mobile.password})
  assert.equal(login.ok,true,login.error)
  assert.equal(f.post({action:'staffSession',staffToken:login.data.token}).ok,true)
  assert.equal(f.post({...create,staffToken:login.data.token}).ok,false)
  assert.equal(f.post({action:'caseUnlock',staffToken:login.data.token}).ok,false)
  f.book.getSheetByName('교원명렬').getRange(2,2).setValue('Unverified Change')
  assert.equal(f.post({...mobile,viewerName:'Unverified Change'}).ok,false)
  assert.equal(f.post({action:'staffSession',staffToken:login.data.token}).ok,false)
  f.book.getSheetByName('교원명렬').getRange(2,2).setValue('Synthetic Teacher')
  f.repo.setFault(null)
  assert.equal(f.post({...create,staffToken:login.data.token}).ok,true)
  pause()
  assert.equal(f.post(mobile).ok,false)
})
test('mobile token and contract 3 still work through the production switch without full student data',()=>{
  const f=setup()
  f.ctx.PropertiesService.getScriptProperties().setProperty('UNG_MOBILE_SHARED_PASSWORD_HASH', f.ctx.sha256_('synthetic-mobile-fixture'))
  const token=f.ctx.mobileCreateSession_('Synthetic Teacher').accessToken
  f.ctx.Utilities.formatDate=(date,zone,format)=>{assert.equal(zone,'Asia/Seoul');const day=new Date(date.getTime()+9*3600000).toISOString().slice(0,10);return format==='yyyyMMdd'?day.replaceAll('-',''):day}
  const empty={getName:()=> '2026.11.13',getDataRange:()=>({getValues:()=>[['']],getDisplayValues:()=>[['']],getMergedRanges:()=>[],getRow:()=>1,getColumn:()=>1})}
  f.ctx.SpreadsheetApp.openById=()=>({getSheets:()=>[empty],getSheetByName:()=>empty})
  const body={action:'getMobileScheduleBundle',viewerName:'Synthetic Teacher',accessToken:token,fromDate:'2026-11-13',toDate:'2026-11-13'}
  const before=f.post(body);assert.equal(before.ok,true,before.error);f.activate();const after=f.post(body);assert.equal(after.ok,true,after.error)
  const scrub=x=>JSON.parse(JSON.stringify(x,(k,v)=>['servedAt','fetchedAt','lastAttemptAt','lastSuccessAt'].includes(k)?'<time>':v))
  assert.deepEqual(scrub(after),scrub(before));assert.equal(after.data.contractVersion,3)
  assert.equal(f.post({...body,accessToken:'invalid'}).code,'MOBILE_SESSION_EXPIRED')
  assert.equal(f.post({action:'getMobileAttendanceRoster',viewerName:'Synthetic Teacher',accessToken:'invalid',date:'2026-11-13',period:1}).code,'MOBILE_SESSION_EXPIRED')
})
test('bulk rows, metadata and natural-key changes back up and return without losing post-cutover data',()=>{
  const f=setup();f.activate()
  const first=f.post(create);assert.equal(first.ok,true)
  assert.equal(f.post({action:'replaceStudentRoster',operationId:'synthetic-bulk-students',adminPassword:'synthetic-admin',sourceFileName:'synthetic',students:[{studentId:'00123',grade:3,classNumber:1,number:2,name:'Synthetic Student'}]}).ok,true)
  assert.equal(f.post({action:'saveCommitteeMembers',operationId:'synthetic-committee',committeeId:'synthetic-committee',committeeName:'Test',updatedBy:'Synthetic Teacher',members:[{name:'Synthetic Teacher',role:'member',source:'direct'}]}).ok,true)
  f.backup();assert.equal(f.book.getSheetByName('공유링크').getLastRow(),2)
  assert.equal(f.post({action:'deleteLink',id:first.data.id,operationId:'synthetic-return-delete',adminPassword:'synthetic-admin'}).ok,true)
  const before=f.post({action:'getStudentRoster'});f.returnToSheets();assert.equal(f.ctx.migrationPrimaryConfig_().phase,'SHEETS_RETURNED')
  assert.deepEqual(f.post({action:'getStudentRoster'}),before);assert.equal(f.post({action:'listLinks'}).data.length,0)
  assert.equal(f.post({...create,operationId:'synthetic-after-return'}).ok,true);assert.equal(f.book.getSheetByName('공유링크').getLastRow(),2)
  assert.equal(f.ctx.migrationOperationsState_().invalidated,true)
})
test('partial Sheets backup never switches serving; retry reconstructs complete data and freeze rejects writes',()=>{
  const f=setup();f.activate();f.post(create);let failed=false
  f.book.setFault((kind,sheet)=>{if(!failed&&kind==='after-write'&&sheet==='공유링크'){failed=true;return true}return false})
  assert.throws(()=>f.backup(),/injected/);assert.equal(f.ctx.migrationPrimaryConfig_().phase,'FIRESTORE')
  assert.equal(f.post({action:'listLinks'}).data.length,1);f.book.setFault(null);f.backup()
  f.ctx.migrationBeginReturn_();assert.equal(f.post({...create,operationId:'synthetic-frozen-write'}).ok,false)
  const before=f.repo.metrics.writes;assert.equal(f.post({action:'listLinks'}).data.length,1);assert.equal(f.repo.metrics.writes,before)
  f.returnToSheets();assert.equal(f.post({action:'listLinks'}).data.length,1)
})
test('return compares typed values and rechecks every resource after the freeze even if already backed up',()=>{
  const f=setup(g=>{const date=vm.runInContext("new Date('2026-11-12T15:00:00.000Z')",g.ctx);g.book.getSheetByName('공유링크').appendRow(['typed-row','00012','TRUE','https://example.com','',false,date])})
  f.activate();f.backup();f.book.getSheetByName('공유링크').getRange(2,2).setValue(12)
  f.returnToSheets();assert.equal(f.book.getSheetByName('공유링크').getRange(2,2).getValues()[0][0],'00012')
  assert.equal(f.book.getSheetByName('공유링크').getRange(2,6).getValues()[0][0],false)
  assert.equal(f.book.getSheetByName('공유링크').getRange(2,7).getValues()[0][0].toISOString(),'2026-11-12T15:00:00.000Z')
})
test('Sheets return escapes literal apostrophes and formula-like strings without changing their values',()=>{
  const f=setup(),strings=["'literal","''literal",'=1+1','00012','TRUE','2026-11-13','한글']
  const capture={schemaVersion:1,resource:'links',present:true,headers:['id','value'],records:strings.map((v,i)=>({sourceId:'literal-'+i,sortOrder:i,payload:f.ctx.migrationEncode_({cells:['literal-'+i,v],formulas:['','']}),isDeleted:false}))}
  // Use a dedicated synthetic catalog sheet so the assertion includes removal
  // of obsolete old columns, as well as Google-style quote interpretation.
  f.ctx.migrationWithSourceLock_(()=>f.ctx.migrationWriteCaptureToSheet_(f.book,capture))
  const actual=f.ctx.migrationCaptureResource_(f.book,f.store,'links')
  assert.equal(f.ctx.migrationContentDigest_(actual),f.ctx.migrationContentDigest_(capture))
})
console.log(`Migration primary: ${passed} groups passed.`)

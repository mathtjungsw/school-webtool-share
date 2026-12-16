const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { buildSync } = require('esbuild')
const context = { Date, console, mobileTimetableDayIndex_: date => new Date(date+'T12:00:00').getDay()-1 }
const source = buildSync({ entryPoints:['src/services/datedExchange.ts'], bundle:true, platform:'node', write:false, format:'iife', globalName:'ui' }).outputFiles[0].text
vm.runInNewContext(source,context)
vm.runInNewContext(fs.readFileSync('server/DatedExchangeEngine.gs','utf8'),context)
vm.runInNewContext(fs.readFileSync('server/DatedSchoolPlan.gs','utf8'),context)
const { buildExchangeWeek, exchangeBlockReason, exchangeCandidates } = context.ui
const validate = context.DatedExchangeEngine.validateExchangeEntry
const table = {teachers:['가','나','다'].map(name=>({name,slots:Array.from({length:35},()=>({value:'',locked:false}))}))}
table.teachers[0].slots[0].value='101\n국어'
table.teachers[1].slots[8].value='1-1\n수학'
table.teachers[2].slots[16].value='101\n과학'
const entry = { originalTeacher:'가', replacementTeacher:'나', kind:'exchange', originalDate:'2026-12-07', replacementDate:'2026-12-15', originalSlotIndex:0, replacementSlotIndex:8, originalClass:'1-1', replacementClass:'1-1',originalSubject:'국어',replacementSubject:'수학' }
const first = {...entry,id:'A',status:'approved',createdAt:'2026-12-01',respondedAt:'2026-12-02'}
const week = (date,changes=[])=>buildExchangeWeek(table,date,changes,[],[])
assert.equal(exchangeBlockReason(week(entry.originalDate),week(entry.replacementDate),0,0,1,8),'')
validate(table,entry,[],[],[])
assert.throws(()=>validate(table,{...entry,replacementDate:'2026-12-16'},[],[],[]))
assert.throws(()=>validate(table,entry,[first],[],[]))
const follow = {...entry,originalTeacher:'나',replacementTeacher:'다',replacementSlotIndex:16,replacementDate:'2026-12-16', originalSubject:'수학',replacementSubject:'과학'}
validate(table,follow,[first],[],[])
const second = {...follow,id:'B',status:'approved',createdAt:'2026-12-03',respondedAt:'2026-12-04'}
assert.equal(week(entry.originalDate,[second,first]).teachers[2].slots[0].value,'1-1\n과학')
assert.equal(week(entry.originalDate,[second,first]).teachers[1].slots[0].value,'')
assert.equal(week(entry.originalDate,[{...first,status:'pending'}]).teachers[0].slots[0].badge,'승인 대기')
// A locked third-grade lesson disappears in the afternoon, leaving room for a different class.
const afternoonTable = structuredClone(table)
const [own, partner] = afternoonTable.teachers
const tuesday5 = 11, tuesday6 = 12, wednesday6 = 19
own.slots[tuesday5] = { value:'304\n경수', locked:true }
own.slots[tuesday6] = { value:'', locked:true }
own.slots[wednesday6].value = '203\n논술'
partner.slots[tuesday5].value = '203\n정보'
const afternoon = buildExchangeWeek(afternoonTable, '2026-12-15', [], [], [])
for (const i of [tuesday5, tuesday6]) {
  assert.equal(afternoon.teachers[0].slots[i].value, '')
  assert.equal(afternoon.teachers[0].slots[i].locked, false)
}
assert.ok(exchangeCandidates(afternoon, afternoon, 0, wednesday6)
  .some(c => c.partnerTeacherIndex === 1 && c.partnerSlotIndex === tuesday5))
const afternoonEntry = { ...entry, originalDate:'2026-12-16', replacementDate:'2026-12-15',
  originalSlotIndex:wednesday6, replacementSlotIndex:tuesday5, originalClass:'2-3', replacementClass:'2-3',
  originalSubject:'논술', replacementSubject:'정보' }
validate(afternoonTable, afternoonEntry, [], [], [])
partner.slots[tuesday5].locked = true
assert.throws(() => validate(afternoonTable, afternoonEntry, [], [], []), /원 시간표의 교환 제한/)
table.teachers[1].slots[0].value='102\n영어'
assert.throws(()=>validate(table,entry,[],[],[]),/상대 선생님/)
table.teachers[1].slots[0].value=''
const special = '2026-12-21'
assert.ok(week(special).teachers[0].slots[0].locked)
table.teachers.forEach(t=>{ t.datedSlots={[special]:Array(7).fill('')}; t.datedPlanDays={[special]:[Array(7).fill('월 1'),Array(7).fill('월 1')]} })
table.teachers[1].datedSlots[special][0]='1-1\n수학'
const equalSlot = {...entry,replacementDate:special,replacementSlotIndex:0}
validate(table,equalSlot,[],[],[])
table.teachers[0].datedSlots[special][0]=['','출장']
assert.throws(()=>validate(table,equalSlot,[],[],[]))
assert.equal(week('2026-12-21').teachers[0].slots[28].locked,true) // Christmas
// Exercise the production approval adapter without writing a school record.
const history=[{...first,status:'pending',targetTeacherName:'나',requesterName:'가',respondedAt:'',updatedAt:''}]
const headers=Object.keys(history[0])
let held=false, writes=0
context.TIMETABLE_CHANGES_SHEET='test'
context.sourceLock_=()=>({waitLock(){assert.equal(held,false);held=true},releaseLock(){held=false}})
context.sourceBook_=()=>({getSheetByName:()=>({
  getDataRange:()=>({getValues:()=>[headers,...history.map(r=>headers.map(h=>r[h]))]}),
  getRange:(r,c)=>({setValue:value=>{assert.ok(held);history[r-2][headers[c-1]]=value;writes++}})
})})
context.timetableChangeObject_=row=>({...row})
context.clean_=v=>String(v||'').trim()
context.touchSyncResource_=()=>{}
context.privateSchoolServe_=()=>table
context.getTimetable_=()=>table
context.listTimetableChanges_=()=>history.filter(row=>row.status==='approved')
context.listTimetableOverrides_=()=>[]
context.privateSchoolRevision_=()=>''
context.readObjects_=()=>history
context.cancelTimetableChange_=()=>{throw Error('Unexpected cancellation')}
assert.throws(()=>context.approveCurrentSchoolChange_({id:'A',responderName:'다'}),/상대 교사/)
assert.equal(writes,0)
assert.equal(context.approveCurrentSchoolChange_({id:'A',responderName:'나'}).status,'approved')
assert.throws(()=>context.approveCurrentSchoolChange_({id:'A',responderName:'나'}),/이미 처리/)
history.push({...history[0],id:'stale',status:'pending'})
assert.throws(()=>context.approveCurrentSchoolChange_({id:'stale',responderName:'나'}),/교환 불가|수업 배정/)
history.push({...second,targetTeacherName:'다',requesterName:'나',respondedAt:'9999'})
assert.throws(()=>context.cancelSchoolChangeInOrder_({id:'A',requesterName:'가'}),/나중에 승인/)
assert.equal(writes,4)
assert.equal(held,false)

// Exercise both renderer functions and the exact generated server code with synthetic data.
const helpers = buildSync({stdin:{contents:`
  export { findSubstitutionCandidates, buildPlanEntry } from './src/services/timetablePlan'
  export { findCommonFreeSlots } from './src/services/schoolTimetable'
  export { unmatchedTeachers, checkStudentAssignments } from './src/services/schoolDataValidation'
`,resolveDir:process.cwd()},bundle:true,external:['xlsx'],platform:'node',write:false,format:'cjs'}).outputFiles[0].text
const api={exports:{}}
new Function('module','require',helpers)(api,require)
const { findSubstitutionCandidates, findCommonFreeSlots, buildPlanEntry, unmatchedTeachers, checkStudentAssignments }=api.exports
const monday='2026-12-14'
const master={teachers:['원교사','대강교사','출장교사'].map(name=>({name,slots:Array.from({length:35},()=>({value:'',locked:false}))}))}
master.teachers[0].slots[0]={value:'101\n역사',locked:true}
const base=buildExchangeWeek(master,monday,[],[],[])
const cover=buildPlanEntry(base,'substitution',0,0,1,0,{originalDate:monday,replacementDate:monday,partnerTable:base})
assert.deepEqual(findSubstitutionCandidates(base,0,0),[1,2])
assert.ok(findCommonFreeSlots(base,[1,2]).includes(0))
validate(master,cover,[],[],[])
assert.throws(()=>validate(master,{...cover,replacementDate:'2026-12-15'},[],[],[]),/같은 날짜/)
assert.throws(()=>validate(master,{...cover,originalSubject:'변경'},[],[],[]),/바뀌/)
const applied={...cover,status:'approved',id:'approved-cover',respondedAt:monday}
const covered=buildExchangeWeek(master,monday,[applied],[],[])
assert.equal(covered.teachers[1].slots[0].value,'1-1\n역사')
assert.ok(!findCommonFreeSlots(covered,[0,2]).includes(0))
assert.ok(!findCommonFreeSlots(covered,[1,2]).includes(0))
assert.throws(()=>validate(master,cover,[applied],[],[]),/대강 불가/)
const pending=buildExchangeWeek(master,monday,[{...applied,status:'pending'}],[],[])
assert.deepEqual(findSubstitutionCandidates(pending,0,0),[])
assert.ok(!findCommonFreeSlots(pending,[1,2]).includes(0))
const closed=[{date:monday,action:'clear',id:'close',active:true,targetPeriod:1,updatedAt:monday}]
assert.ok(!findCommonFreeSlots(buildExchangeWeek(master,monday,[],[],closed),[1,2]).includes(0))
assert.throws(()=>validate(master,cover,[],[],closed),/대강 불가/)
assert.deepEqual(findCommonFreeSlots(buildExchangeWeek(master,'2027-01-04',[],[],[]),[1,2]),[])
// Same class and period, new instructor. Never infer the roster from the room alone.
{
  const date='2026-12-21', source={date:'2026-12-14',period:3}
  const table=structuredClone(master)
  const [original,assigned,other]=table.teachers
  original.slots[2].value='101\nA_과학'
  original.datedSlots={[date]:['']}
  assigned.datedSlots={[date]:[['1-1\nA과학','교환']]}
  assigned.datedPlanDays={[date]:[['월 3'],['월 3']]}
  const lookup=()=>context.datedAttendanceSource_(table,assigned.name,date,1,source)
  assert.equal(lookup().teacherName,original.name)
  assert.equal(lookup().period,3)
  assert.equal(lookup().changeType,'exchange')
  assert.equal(context.datedAttendanceSource_(table,original.name,date,1,source),null)
  original.datedSlots[date][0]='다른 수업'
  assert.equal(lookup(),null)
  original.datedSlots[date][0]=''
  other.slots[2].value=original.slots[2].value
  assert.equal(lookup(),null)
  other.slots[2].value=''
  original.slots[2].value='101\nB_과학'
  assert.equal(lookup(),null)
}
const temporary=structuredClone(master)
for(const [i,t] of temporary.teachers.entries()) t.datedSlots={'2026-12-21':[i===2?['','출장']:i===0?'101\n역사':'','']}
const scheduled=buildExchangeWeek(temporary,'2026-12-21',[],[],[])
assert.deepEqual(findSubstitutionCandidates(scheduled,0,0),[1])
assert.deepEqual(findCommonFreeSlots(scheduled,[1,2]),[1])
const trip={...cover,originalDate:'2026-12-21',replacementDate:'2026-12-21',replacementTeacher:'출장교사'}
assert.throws(()=>validate(temporary,trip,[],[],[]),/출장/)
const pulled=[{teacherName:'대강교사',date:monday,period:1,classLabel:'1-2',subject:'과학'}]
assert.deepEqual(findSubstitutionCandidates(buildExchangeWeek(master,monday,[],pulled,[]),0,0),[2])
assert.throws(()=>validate(master,cover,[],pulled,[]),/공강/)
history.splice(0,history.length,{...cover,id:'cover',status:'pending',targetTeacherName:'대강교사',requesterName:'원교사'})
context.privateSchoolServe_=()=>master
master.teachers[1].slots[0].value='102\n과학'
assert.throws(()=>context.approveCurrentSchoolChange_({id:'cover',responderName:'대강교사'}),/공강/)
assert.equal(writes,4)
assert.equal(history[0].status,'pending')
master.teachers[1].slots[0].value=''
assert.equal(context.approveCurrentSchoolChange_({id:'cover',responderName:'대강교사'}).status,'approved')
assert.equal(writes,8)
assert.equal(held,false)
const check=context.DatedExchangeEngine.validateSchoolData
assert.throws(()=>check('timetable',{teachers:[]}),/확인할 행/)
assert.throws(()=>check('timetable',{teachers:[master.teachers[0],master.teachers[0]]}),/중복/)
assert.throws(()=>check('timetable',{teachers:[{name:'테스트',slots:[]}]}),/35개/)
assert.throws(()=>check('staffRoster',{members:[{name:'가',id:'1'},{name:'나',id:'1'}]}),/식별자 중복/)
const student={studentId:'1101',grade:'1',className:'1',number:'1',name:'가상'}
check('studentRoster',{students:[student]})
assert.throws(()=>check('studentRoster',{students:[student,{...student,studentId:'10101'}]}),/중복/)
assert.throws(()=>check('studentRoster',{students:[{...student,number:'2'}]}),/불일치/)
assert.throws(()=>check('studentTimetable',{students:[{student,slots:{}}]}),/교시 누락/)
assert.throws(()=>checkStudentAssignments([{student}],[{...student,name:'다름'}]),/이름 불일치/)
assert.deepEqual(unmatchedTeachers(master.teachers,master.teachers.slice(0,2)),['출장교사'])
console.log('PASS dated cover, common free periods, trips, pending and late conflict, roster and timetable validation')
if (process.argv[2] === '--stdin' || (process.argv[2] && process.argv[3])) {
  const [privatePlan, master] = process.argv[2] === '--stdin'
    ? JSON.parse(fs.readFileSync(0, 'utf8'))
    : process.argv.slice(2,4).map(file => JSON.parse(fs.readFileSync(file,'utf8')))
  const attached=context.attachDatedTeacherPlans_(master,privatePlan)
  const overrides=context.datedPlanOverrides_(privatePlan)
  assert.equal(overrides.length,105)
  let cells=0, substitutes=0, trip=0, released=0, cross=0
  const groups=new Map()
  for(const date of Object.keys(privatePlan.days)){
    const week=buildExchangeWeek(attached,date,[],master.pulledLessons,overrides)
    groups.set(week.dates[0],week)
    const offset=week.dates.indexOf(date)*7
    for(const teacher of week.teachers){
      const row=privatePlan.teachers[teacher.name][date]
      for(let p=0;p<7;p++){
        const raw=row[p],cell=teacher.slots[offset+p]
        assert.equal(cell.value,Array.isArray(raw)?raw[0]:raw||'')
        if(Array.isArray(raw)){
          if(raw[1]==='보강' || raw[1]==='교환'){
            const contexts = overrides.filter(rule=>rule.date===date && rule.targetPeriod===p+1 && rule.action==='copy')
              .map(rule=>context.datedAttendanceSource_(attached,teacher.name,date,p+1,{date:rule.sourceDate,period:rule.sourcePeriod})).filter(Boolean)
            assert.ok(contexts.length, 'Workbook assignment must link to an existing course enrolment')
            if(raw[1]==='보강'){assert.ok(contexts.every(c=>c.teacherName!==teacher.name));substitutes++}
          }
          if(raw[1]==='출장'){assert.ok(cell.locked);trip++}
          if(raw[1]==='보강 배정 완료'){assert.ok(cell.locked);released++}
        }
        if(p>=row.length)assert.ok(cell.locked)
        cells++
      }
    }
  }
  const [a,b]=groups.values()
  a.teachers.forEach((_,t)=>{for(let i=0;i<35;i++)cross+=exchangeCandidates(a,b,t,i).length})
  assert.ok(cross>0)
  assert.deepEqual([substitutes,released,trip],[9,9,16])
  console.log('Verified private workbook cells, substitution pairs, trip cells and cross-week candidates:',cells,substitutes,trip,cross)
}
console.log('PASS cross-week, identical weekday/period, completed swaps, chained approval, pending, changed assignments, unconfirmed schedule and holidays.')

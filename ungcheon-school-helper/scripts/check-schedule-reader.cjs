const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const rev = 'a'.repeat(40)
function fixture(status, privateRepo = true) {
  const props = { UNG_PRIVATE_REPO:'school/private', UNG_PRIVATE_ACTIVE_COMMIT:rev,
    UNG_PRIVATE_READ_TOKEN:'reader', UNG_PRIVATE_WRITE_TOKEN:'publisher' }
  const calls = [], cache = new Map()
  const ctx = vm.createContext({
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]})},
    CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v,ttl)=>{assert.equal(ttl,300);cache.set(k,v)}})},
    UrlFetchApp:{fetch:(url,opt)=>{
      assert.equal(opt.method,'get')
      assert.equal(opt.followRedirects,false)
      assert.ok(!opt.payload)
      assert.ok(url.startsWith('https://api.github.com/repos/school/private'))
      const reader = opt.headers.Authorization === 'Bearer reader'
      calls.push(reader?'read':'publisher')
      return {getResponseCode:()=>reader ? status : 200, getContentText:()=>JSON.stringify(
        url.endsWith('/private') ? {private:privateRepo,full_name:'school/private'} :
        url.includes('studentTimetable') ? {sha:rev} : {content:'e30=', encoding:'base64'})}
    }}
  })
  for(const file of ['PrivateSchoolData','DatedSchoolPlan']) vm.runInContext(fs.readFileSync('server/'+file+'.gs','utf8'),ctx)
  return {ctx,calls,cache}
}
for (const code of [200,403,404,429,500]) {
  const {ctx,calls}=fixture(code)
  if(code===200) ctx.privateScheduleFile_('timetable',rev)
  else assert.throws(()=>ctx.privateScheduleFile_('timetable',rev))
  assert.deepEqual(calls,['read'])
}
const {ctx,calls,cache}=fixture(401)
for (const k of ['studentRoster','staffRoster','other']) assert.throws(()=>ctx.privateScheduleFile_(k,rev))
assert.throws(()=>ctx.privateScheduleFile_('timetable','b'.repeat(40)))
assert.deepEqual(calls,[])
ctx.privateScheduleFile_('timetable',rev)
assert.deepEqual(calls,['read','publisher','publisher'])
ctx.privateScheduleFile_('studentTimetable',rev)
ctx.privateScheduleFile_('dated',vm.runInContext('DATED_PLAN_REV_',ctx))
assert.deepEqual(calls.slice(3),['publisher','publisher','publisher'])
cache.clear()
ctx.privateScheduleFile_('timetable',rev)
assert.equal(calls[6],'read')
assert.throws(()=>fixture(401,false).ctx.privateScheduleFile_('timetable',rev))
console.log('PASS pinned private timetable GET only on 401, no redirects, unrelated resources or writes')

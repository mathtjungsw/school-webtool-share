'use strict'
// No servers, credentials or school data. Each simulated window asks for the
// same manifest, and only the widget asks for its attendance summary.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const {execFileSync} = require('node:child_process')
const compile = source => ts.transpileModule(source, {
  compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS},
}).outputText
const read = (file, baseline) => baseline
  ? execFileSync('git', ['show', 'df2a1457:ungcheon-school-helper/' + file], {encoding:'utf8'})
  : fs.readFileSync(file, 'utf8')

async function simulate(visible, baseline) {
  const main = read('electron/main/index.ts', baseline)
  const scheduler = main.slice(main.indexOf('let lastSync ='), main.indexOf('let previewEndpoint'))
  const start = Date.UTC(2026, 11, 14)
  let now = start, ticks = 0, manifests = 0, summaries = 0
  const clock = {now: () => now}
  const exports = {}
  vm.runInNewContext(compile(read('electron/main/school-hub-read-cache.ts', baseline)), {exports, Date:clock})
  const cache = exports.createSchoolHubReadCache()
  const pending = []
  function windowMock(widget) {
    return {isDestroyed:()=>false, isVisible:()=>widget && visible, isMinimized:()=>false,
      webContents:{send(channel) {
        assert.equal(channel, 'schedule:sync')
        pending.push(cache.read('getSyncManifest','session',false,async()=>++manifests))
        if (widget) {
          ticks++
          pending.push(cache.read('getWidgetAttendanceSummaries','session-day',false,async()=>++summaries))
        }
      }}}
  }
  const sync = vm.runInNewContext(compile(scheduler) + '\nsyncWindows', {
    mainWindow:windowMock(false), widgetWindow:windowMock(true), Date:clock,
    staffAuth:{snapshot:()=>({authenticated:true})},
  })
  for (; now < start + 8 * 3600_000; now += 1000) {
    sync()
    if (pending.length) await Promise.all(pending.splice(0))
  }
  return {ticks, manifests, summaries}
}

async function checkSharedResources() {
  let direct = false, saved = null, resume = null, hold = false
  let now = Date.UTC(2026,11,14), quota = false
  const versions = {links:'l1', notices:'n1', featureRequests:'f1', committees:'c1'}
  const calls = []
  const exports = {}
  const validation = {}
  vm.runInNewContext(compile(read('src/services/schoolDataValidation.ts')), { exports: validation })
  vm.runInNewContext(compile(read('src/services/schoolHub.ts')), {
    exports, require:name=>name==='./schoolDataValidation'?validation:({PULLED_LESSONS_2026:[],HELP_CLASS_SCHEDULES:[]}), Date:class extends Date { static now(){return now} },
    window:{electron:{
      schoolHubCacheGet:async()=>saved, schoolHubCacheSet:async()=>true,
      canReadStaffViews:async()=>direct,
      schoolHubRequest:async ({action})=>{
        calls.push(action)
        if (hold) return new Promise(resolve=>{resume=resolve})
        if (direct && action==='listNotices') return {ok:true,data:['direct']}
        if (quota) return {ok:false, error:'MIGRATION_URLFETCH_DAILY_QUOTA'}
        return {ok:true, data: action === 'getSyncManifest'
          ? {resources:{...versions}, generatedAt:new Date(now).toISOString()} : [action]}
      },
    }},
  })
  async function view() {
    calls.length = 0
    await Promise.all([exports.listLinks(), exports.listNotices(), exports.listFeatureRequests(), exports.listCommitteeState()])
    await new Promise(resolve=>setImmediate(resolve))
    now += 31 * 60_000
  }
  await view()
  assert.equal(calls.length,5)
  await view()
  assert.deepEqual(calls,['getSyncManifest'])
  versions.notices = 'n2'
  await view()
  assert.deepEqual(calls,['getSyncManifest','listNotices'])
  quota = true
  await view()
  assert.deepEqual(calls,['getSyncManifest'], 'a failed version check must not fan out to 4 more downloads')
  quota = false
  await view()
  assert.deepEqual(calls,['getSyncManifest'])
  direct=true
  quota=true
  calls.length=0
  assert.deepEqual(await exports.listNotices(true),['direct'])
  assert.deepEqual(calls,['listNotices'],'direct notice does not wait on the Apps Script manifest')
  exports.clearSchoolHubSessionCache()
  saved={cacheKey:'notices',resource:'notices',data:['saved'],loadedAt:now,revision:'',signature:''}
  hold=true
  const changes=[]
  const unsubscribe=exports.subscribeHubResource('notices',data=>changes.push(data))
  const result=await exports.listNotices()
  assert.deepEqual(result,['saved'])
  assert.equal(changes.length,0)
  await new Promise(resolve=>setImmediate(resolve))
  resume({ok:true,data:['changed']})
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(changes,[['changed']])
  assert.deepEqual(await exports.listNotices(),['changed'])
  unsubscribe()
  console.log('PASS local notice first, delayed data refreshes open subscribers')
  console.log('PASS same versions, changed notice, quota, recovery and direct notice')
}

async function checkNeis() {
  const start = new Date(2026, 11, 14, 13).getTime()
  let now = start, registered = false, checks = 0, tick
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])) }
    static now() { return now }
  }
  const exports = {}
  vm.runInNewContext(compile(read('src/services/sharedNeis.ts')), {
    exports, Date:Clock,
    require:name=>name==='date-fns' ? require('date-fns') : name==='./schoolHub' ? {hubRequest:async request=>{
      assert.equal(request.action,'getNeisSyncStatus')
      checks++
      return {isThisDevice:false}
    }} : {},
    window:{
      electron:{apiKeyGet:async()=>registered ? 'fixture' : '',configGet:async k=>k==='neisSync.deviceId'?'synthetic-device':''},
      setInterval:fn=>{tick=fn;return 1}, clearInterval:()=>{},
    },
  })
  const stop = exports.startNeisSyncScheduler(()=>({neisApiKey:'fixture',schoolHubUrl:'fixture'}))
  await new Promise(resolve=>setImmediate(resolve))
  const minute = async () => { now+=60_000; tick(); await new Promise(resolve=>setImmediate(resolve)) }
  for (let i=0;i<60;i++) await minute()
  assert.equal(checks,0,'ordinary PCs must not ask for the NEIS sync role')
  registered = true
  for (let i=0;i<60;i++) await minute()
  assert.equal(checks,6,'revoked device status checks are throttled')
  stop()
  now+=3600_000
  await minute()
  assert.equal(checks,6)
  console.log('PASS NEIS unregistered, revoked and stopped scheduler')
}

;(async()=>{
  for (const visible of [true,false]) {
    if (process.argv.includes('--compare')) console.log('1.1.57', {visible}, await simulate(visible,true))
    const result = await simulate(visible,false)
    const expected = visible ? 96 : 16
    assert.deepEqual(result, {ticks:expected, manifests:expected, summaries:expected})
    console.log('trial', {visible}, result)
  }
  await checkSharedResources()
  await checkNeis()
})().catch(error=>{ console.error(error); process.exitCode = 1 })

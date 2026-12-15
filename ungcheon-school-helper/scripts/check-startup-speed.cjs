// Local, synthetic renderer benchmark. No Electron profile, school API or real user data.
// Run from ungcheon-school-helper with PW_CORE pointing to playwright-core and Chrome installed.
const { chromium } = require(process.env.PW_CORE || 'playwright-core')
const { build } = require('esbuild')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const assert = require('node:assert/strict')
const baseline = '4c15130e'
const root = path.resolve(__dirname, '../..')
const paths = ['src/App.tsx', 'src/components/widget/WidgetApp.tsx', 'src/components/widget/WidgetTimetable.tsx',
  'src/stores/appStore.ts', 'src/stores/authStore.ts', 'src/services/teacherTimetableCalendar.ts', 'src/services/schoolHub.ts']
const name = '검증교사'
const date = '2026-12-15'
async function bundle(kind, before) {
  const mobile = kind === 'mobile'
  const dir = path.join(root, mobile ? 'ungcheon-mobile-pwa' : 'ungcheon-school-helper')
  const entry = kind === 'widget' ? './src/components/widget/WidgetApp' : './src/App'
  const result = await build({
    stdin: { resolveDir: dir, loader: 'tsx', contents: [
      "import { createRoot } from 'react-dom/client'",
      "import App from '" + entry + "'",
      mobile ? "import { writeUserCache } from './src/cache'; window.seed = writeUserCache" :
        "import { useAuthStore } from './src/stores/authStore'; window.authStore = useAuthStore",
      "window.start = () => createRoot(document.getElementById('root')).render(<App />)",
    ].join('\n') },
    bundle: true, jsx: 'automatic', write: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"MODE":"production","PROD":true,"DEV":false}' },
    loader: { '.css': 'empty', '.png':'dataurl', '.svg':'dataurl', '.jpg':'dataurl' },
    plugins: [{ name: 'isolated', setup(b) {
      if (before) b.onLoad({filter:/\.(ts|tsx)$/}, ({path:file}) => {
        const rel = path.relative(dir, file).replaceAll('\\','/')
        if (!(mobile ? rel === 'src/cache.ts' : paths.includes(rel))) return
        const key = baseline + ':' + path.basename(dir) + '/' + rel
        return { contents: execFileSync('git',['show',key],{encoding:'utf8'}), loader: rel.endsWith('tsx')?'tsx':'ts' }
      })
      // Exercise the real dashboard, sidebar, local salary calculator and widget.
      b.onResolve({filter:/pages\//}, a => /[\\/]Layout\.tsx$/.test(a.importer) && !/\/(Dashboard|PayrollPage)$/.test(a.path)
        ? {path:a.path,namespace:'page'} : undefined)
      b.onLoad({filter:/.*/,namespace:'page'}, () => ({contents:'export default () => null'}))
    }}],
  })
  return result.outputFiles[0].text
}

async function run(browser, code, kind, mode = '') {
  const page = await browser.newPage({ timezoneId:'Asia/Seoul' })
  const errors = []
  page.on('pageerror', e => errors.push(e.stack?.split('\n').slice(0,3).join(' ')))
  try {
    await page.route('**/*', r => r.request().url() === 'https://school-test.invalid/' ?
      r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}) : r.abort())
    await page.goto('https://school-test.invalid/')
    await page.clock.setFixedTime(new Date(date+'T01:00:00Z'))
    await page.evaluate(({name,date,mode}) => {
      const delay = (ms, value) => new Promise(resolve => setTimeout(()=>resolve(value), ms))
      window.teacher = subject => ({name,label:name,load:'',pulledLessons:[],
        slots:Array.from({length:35},(_,i)=>({value:i===7?'101\n'+subject:'',locked:false}))})
      const teacherTimetable = teacher('검증과학')
      const view = {teacherTimetable,from:'2026-12-14',to:'2027-02-05',timetableChanges:[],timetableOverrides:[]}
      window.times = {}
      window.counts = {}
      window.stamp = key => { times[key] ??= Math.round(performance.now()-window.t0) }
      window.loggedIn = false
      const emptyListener = () => () => {}
      const proxy = obj => new Proxy(obj, {get:(o,k)=>o[k] || (k.startsWith('on') ? emptyListener : async()=>undefined)})
      window.preview = proxy({
        update: async () => ({revision:1,phase:'idle'}),
        auth:async action => {
          counts[action] = (counts[action] || 0)+1
          if (action === 'login') { window.loggedIn = true; window.changed() }
          if (action !== 'snapshot') stamp('authStart')
          await delay(action === 'snapshot'?40:100)
          if (action === 'restore' && mode !== 'login') window.loggedIn = true
          if (action !== 'snapshot') stamp('authEnd')
          return { authenticated:loggedIn,teacherName:loggedIn?name:'',expiresAt:loggedIn?new Date(Date.now()+3600000).toISOString():'' }
        },
      })
      window.electron = proxy({
        fetchWeather: async () => ({}),
        onAuthChanged: fn => { window.changed=fn;return ()=>{} },
        configGet: async k => k === 'widget.firstRunNoticeSeen' ? true : k === 'navigation.shortcuts.v1' ? ['payroll'] : undefined,
        configGetAll: () => {
          counts.config=(counts.config||0)+1
          if (mode==='logout') setTimeout(()=>{window.loggedIn=false; window.changed()},5)
          return delay(mode==='logout'?180:40,{config:{schoolCode:'demo',teacherName:name,theme:'light'}})
        },
        apiKeyGetAll: () => delay(40,{}),
        configSetMany: () => delay(40),
        widgetGetSettings: async () => ({expanded:true}),
        weeklyPlanGetMonth: () => delay(650,{events:[]}).then(v=>{stamp('extra');return v}),
        dutyScheduleGetMonth: async () => ({events:[]}),
        creativeScheduleGetMonth: async () => ({events:[]}),
        schoolHubCacheGet: async cacheKey => {
          if (mode !== 'disk') return null
          const resource = cacheKey.split(':')[0]
          if (!['timetable','timetableOverrides','timetableChanges'].includes(resource)) return null
          return { cacheKey, resource, loadedAt: Date.now()-60000,
            data: resource==='timetable'?{teachers:[teacher('저장과학')],version:1}:[] }
        },
        schoolHubRequest: async p => {
          counts[p.action]=(counts[p.action]||0)+1
          if (location.hash === '#pc') await delay(1200)
          if (p.action === 'readMySchedule') {
            if (mode === 'shared') return {ok:false}
            if (mode === 'disk' && p.saved) return {ok:false}
            if (mode === 'late' && p.saved) await delay(350)
            if (p.saved) return {ok:true, data:{...view,teacherTimetable:teacher('저장과학')}, checkedAt:Date.now()-60000}
            return delay(150,mode==='denied'?{ok:false,code:'AUTH_REQUIRED'}:{ok:true,data:view,checkedAt:Date.now()})
          }
          if (p.action==='getTimetable') return delay(150,{ok:true,data:{teachers:[teacherTimetable],version:1}})
          if (p.action==='getSyncManifest') return {ok:true,data:{resources:{}}}
          if (p.action==='getNeisSnapshot') return {ok:true,data:{meals:[],events:[],timetables:[]}}
          if (p.action==='getWidgetAttendanceSummaries') return {ok:true,data:{attendanceSummaries:[]}}
          if (p.action==='listCommitteeState') return {ok:true,data:{events:[],assignments:[]}}
          return {ok:true,data:[]}
        },
      })
    }, {name,date,mode})
    await page.addScriptTag({content:code})
    if (kind === 'mobile') {
      await page.evaluate(async ({name,date}) => {
        localStorage.setItem('ungcheon.mobile.session.v1', JSON.stringify({name,accessToken:'synthetic',expiresAt:Date.now()+3600000}))
        const teacherTimetable = teacher('검증과학'), at = new Date().toISOString()
        await seed(name,{ timetable:{version:1,title:'검증',teachers:[teacherTimetable],uploadedAt:at},
          committees:{events:[]}, changes:[], cachedAt:at, bundle:{teacherTimetable,events:[],committeeEvents:[],
            timetableChanges:[],meals:[],todayMeals:[],fetchedAt:at,contractVersion:3}},date+'/'+date)
      },{name,date})
      await page.reload()
      await page.evaluate(() => {
        window.times={}
        window.stamp=key=>{times[key]??=Math.round(performance.now()-window.t0)}
        Object.defineProperty(navigator,'onLine',{value:false})
        indexedDB.deleteDatabase = () => {const req={};setTimeout(()=>req.onsuccess?.(),500);return req}
      })
      await page.addScriptTag({content:code})
    }
    await page.evaluate(({kind,mode,name}) => {
      const observe = () => {
        const button = document.querySelector('button[aria-label="호봉획정 계산기"]')
        if (button && !button.disabled && !times.menu) {stamp('menu'); button.click()}
        if (button?.getAttribute('aria-current')==='page') stamp('clicked')
        const field = document.querySelector('input[placeholder="담당자명"]')
        if (field && !field.disabled && !times.task) {
          field.focus()
          if (field === document.activeElement) stamp('task')
        }
        const text = document.querySelector('.widget-timed-schedule')?.textContent || (kind==='mobile'?document.body.textContent:'')
        if (text.includes('저장과학')) stamp('saved')
        if (text.includes('검증과학')) stamp('lesson')
        if (mode==='login' && !window.submitted && document.querySelector('input[type=password]')) {
          window.submitted=true
          if(counts.config) throw Error('config read before login')
          window.t0=performance.now(); window.times={}
          void authStore.getState().login(name,'synthetic')
        }
      }
      new MutationObserver(observe).observe(document.body,{childList:true,subtree:true,attributes:true,characterData:true})
      if (kind==='pc') location.hash = 'pc'
      window.t0=performance.now()
      start()
    },{kind,mode,name})
    if (mode==='logout') {
      await page.waitForFunction(()=>counts.snapshot && document.querySelector('input[type=password]'),null,{timeout:3200})
      await page.waitForTimeout(240)
      assert.ok(await page.evaluate(()=>!authStore.getState().authenticated && !times.menu && !counts.getTimetable))
    } else {
      await page.waitForFunction(({kind,mode})=>kind==='pc'?times.task:kind==='widget'?times.extra && (mode==='denied'?times.saved:times.lesson):times.lesson,{kind,mode},{timeout:3200})
    }
    const row = await page.evaluate(()=>({times,counts:window.counts,text:document.body.innerText.slice(0,200)}))
    if (mode==='denied') assert.equal(await page.locator('.widget-timed-schedule').innerText().then(t=>t.includes('저장과학')),false)
    if (mode==='login') assert.equal(row.counts.config,1)
    if (mode==='late') assert.equal(row.times.saved,undefined)
    if (mode==='disk') {
      assert.ok(row.times.saved < row.times.lesson)
      assert.equal(row.counts.getTimetable,undefined)
    }
    if (errors.length) throw Error(errors.join(', '))
    return row.times
  } catch(e) {
    console.error(kind,mode,errors.slice(0,2),await page.evaluate(()=>[window.times,window.counts,document.body.innerText.slice(0,140)]))
    throw e
  } finally { await page.close() }
}

;(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    for(const kind of (process.argv[2]?[process.argv[2]]:['pc','widget','mobile'])) {
      const old=await bundle(kind,true), next=await bundle(kind,false)
      const trials=Number(process.env.TRIALS || 3)
      for(let i=0;i<trials;i++) {
        const before=await run(browser,old,kind), after=await run(browser,next,kind)
        if(kind==='widget') assert.ok(after.saved < after.lesson && after.lesson < after.extra)
        console.log(kind,JSON.stringify({before,after}))
      }
      if(kind==='pc') for(const mode of ['login','logout']) console.log(mode,await run(browser,next,kind,mode))
      if(kind==='widget') for(const mode of ['shared','disk','denied','late']) console.log(mode,await run(browser,next,kind,mode))
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

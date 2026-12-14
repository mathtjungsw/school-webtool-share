// Run via emulators:exec only. No production credential or host is used.
const fs = require('node:fs'), assert = require('node:assert/strict'), vm = require('node:vm')
const ts = require('typescript'), crypto = require('node:crypto')
const project = 'demo-ungcheon-migration'
assert.equal(process.env.GCLOUD_PROJECT, project)
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8185')
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9195')
const base = 'http://127.0.0.1:8185/v1/projects/'+project+'/databases/(default)/documents'
const auth = 'http://127.0.0.1:9195/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=demo'
const path = '/schools/ungcheon/syncSignals/current'
const stamp = '1'.repeat(64)
const encode = value => Buffer.from(value).toString('base64url')
const {privateKey,publicKey} = crypto.generateKeyPairSync('rsa',{modulusLength:2048})
const props = new Map([['UNG_SYNC_WEB_KEY','demo'],['UNG_DIRECT_SYNC_ENABLED','1'],
  ['UNG_SYNC_SIGNING_PEM','demo-only'],
  ['UNG_SYNC_ISSUER','test@ungcheon-school-helper.iam.gserviceaccount.com']])
const context = vm.createContext({
  migrationBackendContext_:{syncStamp:stamp}, migrationPrimaryConfig_:()=>({schoolId:'ungcheon',projectId:'ungcheon-school-helper'}),
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>props.get(key)})},
  Utilities:{base64EncodeWebSafe:encode,computeRsaSha256Signature:input=>crypto.sign('sha256',Buffer.from(input),privateKey)},
  migrationHash_:value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex'),
})
vm.runInContext(fs.readFileSync('../server/DirectSync.gs','utf8'),context)
const issue = () => context.syncHintForSession_({staffToken:'synthetic'},{name:'fixture',expiresAt:Date.now()+3600000})
const put = (url, token, fields) => fetch(base+url,{method:'PATCH',headers:{Authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({fields})})
const get = (url, token) => fetch(base+url,{headers:token ? {Authorization:'Bearer '+token} : {}})
const requestLog = []
let id
async function localFetch(url,options) {
  if (url.startsWith('https://identitytoolkit.googleapis.com/')) {
    const jwt = JSON.parse(options.body).token.split('.')
    assert.ok(crypto.verify('sha256',Buffer.from(jwt.slice(0,2).join('.')),publicKey,Buffer.from(jwt[2],'base64url')))
    const result = await fetch(auth,options)
    id = (await result.clone().json()).idToken
    requestLog.push('exchange')
    return result
  }
  assert.equal(url, 'https://firestore.googleapis.com/v1/projects/ungcheon-school-helper/databases/(default)/documents'+path)
  requestLog.push('get')
  return fetch(base+path,options)
}
const exportsObject = {}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('../electron/main/direct-sync.ts','utf8'), {
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},
}).outputText, {exports:exportsObject, fetch:localFetch, AbortController,setTimeout,clearTimeout})
async function run(){
  const fields = {stamp:{stringValue:stamp}}
  assert.equal((await put(path,'owner',fields)).ok,true)
  assert.equal((await get(path)).status,403)
  const direct=exportsObject.createDirectCheck()
  const hint=issue()
  assert.equal(hint.stamp, stamp)
  for (const override of [{syncUntil:Math.floor(Date.now()/1000)-10},{syncSchool:'other'}]) {
    const [header,body] = hint.customToken.split('.')
    const payload = JSON.parse(Buffer.from(body,'base64url'))
    Object.assign(payload.claims,override)
    const input = header+'.'+encode(JSON.stringify(payload))
    const token = input+'.'+encode(crypto.sign('sha256',Buffer.from(input),privateKey))
    const result = await fetch(auth,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,returnSecureToken:true})})
    const data = await result.json()
    assert.ok(data.idToken)
    assert.equal((await get(path,data.idToken)).status,403)
  }
  direct.remember('session','range',hint)
  assert.equal(await direct.unchanged('session','range'),true)
  assert.equal(await direct.unchanged('other','range'),false)
  assert.equal(await direct.unchanged('session','other'),false)
  assert.deepEqual(requestLog,['exchange','get'])
  assert.equal((await get('/schools/ungcheon/syncSignals',id)).status,403)
  assert.equal((await get('/schools/ungcheon/primaryEpochs/test',id)).status,403)
  assert.equal((await get('/schools/other/syncSignals/current',id)).status,403)
  assert.equal((await put(path,id,fields)).status,403)
  assert.ok((await put(path,'owner',{...fields,extra:{stringValue:'must reject'}})).ok)
  assert.equal((await get(path,id)).status,403)
  assert.ok((await put(path,'owner',{stamp:{stringValue:'2'.repeat(64)}})).ok)
  assert.equal(await direct.unchanged('session','range'),false)
  direct.clear()
  assert.equal(await direct.unchanged('session','range'),false)
  console.log('PASS signed exchange, direct comparison, owner and range isolation, marker change, no anonymous/list/write/raw access')
}
run().catch(err=>{console.error(err.name,err.message.slice(0,100),err.stack.split('\n').filter(l=>l.includes('at run(')));process.exitCode=1})

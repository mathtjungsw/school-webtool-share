const assert = require('node:assert/strict')
const fs = require('node:fs'), ts = require('typescript'), vm = require('node:vm')
let store, handle, calls=0
const electron={
  app:{getPath:()=>'/mock'},
  ipcMain:{handle:(_,fn)=>{handle=fn}},
  safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()},
  BrowserWindow:{getAllWindows:()=>[]}
}
const disk={existsSync:()=>!!store,readFileSync:()=>store,writeFileSync:(_,value)=>{store=value},mkdirSync:()=>{},unlinkSync:()=>{store=null}}
const api={}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('electron/main/staff-auth.ts','utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
}).outputText,{exports:api,require:id=>({
  electron,fs:disk,path:require('node:path'),
  './staff-transport':{fetchStaffJson:async()=>{calls++;throw Error('MIGRATION_URLFETCH_DAILY_QUOTA')}}
})[id]})
const start=()=>api.createStaffAuth(()=>'',()=>true,async name=>({name,token:'fl2.fixture',expiresAt:new Date(Date.now()+360*3600000).toISOString()}))
async function main(){
  start()
  const result=await handle({},'login',{name:'가상교사'})
  assert.ok(result.authenticated && !result.token)
  const identity={session:result.expiresAt,name:result.teacherName}
  await handle({},'executive',{...identity,grant:{role:'principal',accessToken:'synthetic',expiresAt:result.expiresAt}})
  const active=start()
  assert.ok((await handle({},'restore')).authenticated)
  assert.equal((await handle({},'executive',identity)).accessToken,'synthetic')
  assert.equal(await handle({},'executive',{...identity,name:'other'}),null)
  assert.equal(await handle({},'executive',{...identity,session:'different'}),null)
  assert.equal(calls,0)
  await assert.rejects(active.request({action:'listLinks'}),/MIGRATION_URLFETCH_DAILY_QUOTA/)
  assert.ok(active.snapshot().authenticated)
  await handle({},'logout')
  assert.ok(!store && !active.snapshot().authenticated)
  console.log('PASS PC login and restart without GAS, quota error preserves local access, offline logout clears session')
}
main().catch(e=>{console.error(e.name);process.exitCode=1})

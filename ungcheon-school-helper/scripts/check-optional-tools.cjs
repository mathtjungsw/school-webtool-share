const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
const crypto = require('node:crypto')
const {buildSync}=require('esbuild')
const JSZip=require('jszip')
const app=require('../package.json')
const sandbox=fs.mkdtempSync(path.join(os.tmpdir(),'optional-fixture-'))
const runtime=buildSync({entryPoints:[path.resolve(__dirname,'../electron/main/optional-tools.ts')],bundle:true,
  platform:'node',format:'cjs',external:['electron','jszip'],write:false}).outputFiles[0].text
async function fixture({badSignature=false,wrongVersion=false,lowSpace=false,noJava=false}={}){
  const dir=fs.mkdtempSync(path.join(sandbox,'profile-'))
  const meta=path.join(dir,'resources','optional-tools');fs.mkdirSync(meta,{recursive:true})
  const zip=new JSZip()
  const worker='node_modules/tesseract.js/src/worker-script/node/index.js'
  zip.file(worker,'// test worker')
  const data=await zip.generateAsync({type:'nodebuffer'})
  const entry={id:'ocr',version:app.version,file:'ocr.zip',bytes:data.length,installedBytes:14,sha256:crypto.createHash('sha256').update(data).digest('hex')}
  const payload=JSON.stringify({appVersion:wrongVersion?'0.0.1':app.version,platform:process.platform,arch:process.arch,entries:[entry,{...entry,id:'pdf'}]})
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519')
  const signature=crypto.sign(null,Buffer.from(payload),privateKey)
  if(badSignature)signature[0]^=255
  fs.writeFileSync(path.join(meta,'publisher.pem'),publicKey.export({format:'pem',type:'spki'}))
  fs.writeFileSync(path.join(meta,'catalog.json'),JSON.stringify({publicPayload:payload,signature:signature.toString('base64')}))
  const handlers=new Map()
  let downloads=0
  const electron={ipcMain:{handle:(k,fn)=>handlers.set(k,fn)},BrowserWindow:{getAllWindows:()=>[]},app:{getPath:()=>dir,getAppPath:()=>dir,getVersion:()=>app.version},net:{fetch:async()=>{downloads++;return new Response(data)}}}
  function load(k){
    if(k==='electron')return electron
    if(k==='node:module')return {createRequire:()=>{
      const local=name=>name==='tesseract.js'?{OEM:{LSTM_ONLY:1},createWorker:async()=>({terminate:async()=>{}})}:{langPath:dir,gzip:true}
      local.resolve=name=>path.join(dir,name)
      return local
    }}
    if(k==='node:fs/promises' && lowSpace)return {...require(k),statfs:async()=>({bavail:1,bsize:1})}
    if(k==='node:child_process' && noJava)return {...require(k),execFile:(_cmd,_args,_opts,callback)=>callback(Error('no java'))}
    return require(k)
  }
  const mod={exports:{}}
  new Function('module','exports','require',runtime)(mod,mod.exports,load)
  mod.exports.registerOptionalTools(()=> 'http://127.0.0.1/')
  return {dir,entry,downloads:()=>downloads,call:(op,id='ocr')=>handlers.get('optional:'+op)({},id)}
}
;(async()=>{
  for(const input of [{badSignature:true},{wrongVersion:true}]){
    const f=await fixture(input);assert.throws(()=>f.call('list'));assert.equal(f.downloads(),0)
  }
  const low=await fixture({lowSpace:true})
  await assert.rejects(low.call('install'),/공간/);assert.equal(low.downloads(),0)
  const missing=await fixture({noJava:true});await assert.rejects(missing.call('install','pdf'),/Java/);assert.equal(missing.downloads(),0)
  const normal=await fixture()
  const work=path.join(normal.dir,'grade-work');fs.mkdirSync(work);fs.writeFileSync(path.join(work,'draft'),'synthetic')
  const partial=path.join(normal.dir,'optional-tools','ocr','.partial-interrupted');fs.mkdirSync(partial,{recursive:true})
  await Promise.all([normal.call('install'),normal.call('install')]);assert.equal(normal.downloads(),1)
  await normal.call('install');assert.equal(normal.downloads(),1);assert.equal(fs.existsSync(partial),false)
  await normal.call('remove');assert.equal(fs.readFileSync(path.join(work,'draft'),'utf8'),'synthetic')
  console.log('PASS signed catalog, app compatibility, low disk, missing Java, interrupted staging recovery, concurrent downloads, offline reuse and data preservation')
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(sandbox,{recursive:true,force:true}))

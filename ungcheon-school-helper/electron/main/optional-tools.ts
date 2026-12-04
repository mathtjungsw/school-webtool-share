import { app, BrowserWindow, dialog, ipcMain, net } from 'electron'
import { createHash, verify } from 'node:crypto'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { basename, dirname, join } from 'node:path'
import { openKoreanOcr } from './ocr-worker'
import { toolTitles, type ToolId, type ToolStatus } from '../../src/config/optionalTools'

interface Entry { id:ToolId; version:string; file:string; bytes:number; installedBytes:number; sha256:string }
export function javaBinary(){
  try{
    const selected=JSON.parse(readFileSync(join(app.getPath('userData'),'optional-java.json'),'utf8'))
    if(typeof selected==='string' && basename(selected).toLowerCase()==='java.exe' && existsSync(selected))return selected
  }catch{ /* Use the operating system's Java installation. */ }
  const exe=process.env.JAVA_HOME && join(process.env.JAVA_HOME,'bin','java.exe')
  return exe && existsSync(exe)?exe:'java'
}
const exec = promisify(execFile)
const tasks = new Map<ToolId,{ controller: AbortController; done: Promise<void> }>()
const used = new Map<ToolId, number>()
const statuses = new Map<ToolId, Partial<ToolStatus>>()
let catalog: Entry[] | undefined
const base = () => join(app.getPath('userData'),'optional-tools')
const metadataDir=()=>join(app.isPackaged?process.resourcesPath:join(app.getAppPath(),'resources'),'optional-tools')
function entries() {
  if (catalog) return catalog
  const root=metadataDir()
  const {publicPayload,signature}=JSON.parse(readFileSync(join(root,'catalog.json'),'utf8'))
  if(!verify(null,Buffer.from(publicPayload),readFileSync(join(root,'publisher.pem')),Buffer.from(signature,'base64'))) throw Error('선택 기능 목록의 서명을 확인할 수 없습니다.')
  const payload=JSON.parse(publicPayload)
  if(payload.appVersion!==app.getVersion() || payload.arch!==process.arch || payload.platform!==process.platform)throw Error('이 앱에서 사용할 수 있는 기능 버전이 아닙니다.')
  catalog=payload.entries as Entry[]
  return catalog
}
function entry(id:ToolId) {
  const item=entries().find(e=>e.id===id)
  if(!item || !Object.hasOwn(toolTitles,id))throw Error('지원하지 않는 선택 기능입니다.')
  return item
}
function folder(item:Entry){return join(base(),item.id,item.sha256)}
function isReady(item:Entry){return existsSync(join(folder(item),'.installed'))}
function status(id:ToolId): ToolStatus {
  const item=entry(id)
  return {id,version:item.version,bytes:item.bytes,installedBytes:item.installedBytes,phase:isReady(item)?'installed':'absent',received:0,message:'',...statuses.get(id)}
}
function update(id:ToolId,state:Partial<ToolStatus>){
  statuses.set(id,state)
  for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('optional:changed',id)
}
export function requiredTool(id:ToolId,page?:number) {
  const item=entry(id)
  if(!isReady(item))throw Error('OPTIONAL_REQUIRED:'+id+(page?':'+page:''))
  return folder(item)
}
export async function usingTool<T>(id:ToolId,fn:()=>Promise<T>) {
  used.set(id,(used.get(id)||0)+1)
  try{return await fn()}finally{used.set(id,(used.get(id)||1)-1)}
}
async function install(id:ToolId,source:string,signal:AbortSignal) {
  const item=entry(id)
  let staging=''
  try {
    update(id,{phase:'installing',received:0})
    if(id==='pdf'){
      const result=await exec(javaBinary(),['-version'],{windowsHide:true,timeout:8000}).catch(()=>null)
      const version=result && /version "(?:1\.)?(\d+)/.exec(result.stderr+result.stdout)
      if(!version || Number(version[1])<11) throw Error('PDF 정밀 추출에는 Java 11 이상이 필요합니다. Java를 준비한 뒤 다시 시도해 주세요.')
    }
    const parent=dirname(folder(item))
    await mkdir(parent,{recursive:true})
    for(const name of await readdir(parent)) if(name.startsWith('.partial-'))await rm(join(parent,name),{recursive:true,force:true})
    const space=await statfs(parent)
    if(space.bavail*space.bsize<item.installedBytes+1024*1024)throw Error('설치할 디스크 공간이 부족합니다.')
    staging=await mkdtemp(join(parent,'.partial-'))
    const response=await net.fetch(source+encodeURIComponent(item.file),{signal,credentials:'omit',cache:'no-store'})
    if (!response.ok || !response.body) {
      throw Error(app.getVersion().includes('-preview.')
        ? '시험용 기능 파일을 받을 수 없습니다. 시험자료 폴더와 연결을 확인해 주세요.'
        : '선택 기능 파일을 받을 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.')
    }
    const reader=response.body.getReader()
    let received=0,last=0
    const parts:Uint8Array[]=[]
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      received+=value.length
      if(received>item.bytes){await reader.cancel();throw Error('기능 파일의 크기가 일치하지 않습니다.')}
      parts.push(value)
      if(Date.now()-last>120 || received===item.bytes){last=Date.now();update(id,{phase:'installing',received})}
    }
    const data=Buffer.concat(parts)
    if(received!==item.bytes || createHash('sha256').update(data).digest('hex')!==item.sha256)throw Error('기능 파일 검증에 실패했습니다. 다시 받아 주세요.')
    const {default: JSZip}=await import('jszip')
    const archive=await JSZip.loadAsync(data)
    let size=0
    for(const file of Object.values(archive.files)){
      signal.throwIfAborted()
      if(file.dir)continue
      if(file.name!==file.unsafeOriginalName || !file.name.split('/').every(s=>s && s!=='.' && s!=='..' && !/[\\:]/.test(s)))throw Error('잘못된 기능 파일입니다.')
      const dest=join(staging,file.name)
      await mkdir(dirname(dest),{recursive:true})
      const bytes=await file.async('nodebuffer')
      size+=bytes.length
      await writeFile(dest,bytes,{flag:'wx'})
    }
    if(size!==item.installedBytes)throw Error('기능 파일이 완전하지 않습니다.')
    if(id==='pdf'){
      const probeOut=join(staging,'.probe')
      await mkdir(probeOut)
      await exec(javaBinary(),['-Djava.awt.headless=true','-jar',join(staging,'opendataloader-pdf-cli.jar'),join(metadataDir(),'probe.pdf'),'--output-dir',probeOut,'--format','text'],{windowsHide:true,timeout:30000})
      if(!(await readdir(probeOut)).some(name=>name.endsWith('.txt')))throw Error('PDF 엔진 시험 문서를 읽을 수 없습니다.')
      await rm(probeOut,{recursive:true,force:true})
    }else{
      const worker = await openKoreanOcr(staging)
      await worker.terminate()
    }
    signal.throwIfAborted()
    await writeFile(join(staging,'.installed'),item.sha256)
    signal.throwIfAborted()
    await rename(staging,folder(item));staging=''
    update(id,{phase:'installed',received:item.bytes})
  }catch(e){
    const message=signal.aborted?'설치를 취소했습니다.':(e instanceof Error && /[가-힣]/.test(e.message)?e.message:'설치할 수 없습니다. 연결과 저장 공간을 확인해 주세요.')
    update(id,{phase:'error',received:0,message})
    throw Error(message)
  }finally{if(staging)await rm(staging,{recursive:true,force:true})}
}
export function registerOptionalTools(source:()=>string){
  ipcMain.handle('optional:java',async(event)=>{
    const win=BrowserWindow.fromWebContents(event.sender)
    if(!win)throw Error('앱 창을 열어 주세요.')
    const chosen=await dialog.showOpenDialog(win,{title:'설치된 Java의 bin 폴더에서 java.exe 선택',properties:['openFile'],filters:[{name:'Java 실행 파일',extensions:['exe']}]})
    if(chosen.canceled)return false
    const target=chosen.filePaths[0]
    if(basename(target).toLowerCase()!=='java.exe')throw Error('java.exe를 선택해 주세요.')
    await writeFile(join(app.getPath('userData'),'optional-java.json'),JSON.stringify(target))
    return true
  })
  ipcMain.handle('optional:list',()=>entries().map(e=>status(e.id)))
  ipcMain.handle('optional:cancel',(_e,id:ToolId)=>{entry(id);tasks.get(id)?.controller.abort()})
  ipcMain.handle('optional:install',async(_e,id:ToolId)=>{
    const item=entry(id)
    const existing=tasks.get(id)
    if(existing)return existing.done
    if(isReady(item))return
    const controller=new AbortController()
    const done=install(id,source(),controller.signal).finally(()=>tasks.delete(id))
    tasks.set(id,{controller,done})
    return done
  })
  ipcMain.handle('optional:remove',async(_e,id:ToolId)=>{
    const item=entry(id)
    if(tasks.has(id)||used.get(id))throw Error('현재 사용 중입니다. 작업이 끝나면 제거해 주세요.')
    if(!isReady(item))return
    // Detach synchronously before another renderer can start using this directory.
    const target=join(dirname(folder(item)),'.partial-removed-'+Date.now())
    renameSync(folder(item),target)
    update(id,{phase:'absent',received:0})
    await rm(target,{recursive:true,force:true})
  })
}

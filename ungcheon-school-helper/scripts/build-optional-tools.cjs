/* Build the two signed sidecars separately from the Windows installer. */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const JSZip = require('jszip')
const app = require('../package.json')
const root = path.resolve(__dirname, '..')
const out = process.argv[2] || path.join(require('node:os').homedir(),'Documents','웅천고 업무도우미 시험자료',app.version)
const metadata = path.join(root, 'resources/optional-tools')
fs.mkdirSync(out,{recursive:true})
fs.mkdirSync(metadata,{recursive:true})
function filesIn(dir) {
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
    const file=path.join(dir,e.name)
    return e.isDirectory()?filesIn(file):[file]
  })
}
async function pack(id, files) {
  const zip=new JSZip()
  let installedBytes=0
  for(const [name,source] of files) {
    const data=fs.readFileSync(source)
    installedBytes+=data.length
    zip.file(name,data,{createFolders:false,date:new Date('2026-01-01T00:00:00Z')})
  }
  const data=await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:6}})
  const file=id+'-'+app.version+'.zip'
  fs.writeFileSync(path.join(out,file),data)
  return {id,version:app.version,file,bytes:data.length,installedBytes,sha256:crypto.createHash('sha256').update(data).digest('hex')}
}
async function build(){
  const {PDFDocument}=require('pdf-lib')
  const probe=await PDFDocument.create()
  probe.addPage([240,80]).drawText('Ungcheon engine check',{x:15,y:35,size:14})
  fs.writeFileSync(path.join(metadata,'probe.pdf'),await probe.save())
  const packages=new Map()
  function collect(name,from) {
    const pkg=require.resolve(name+'/package.json',{paths:[from]})
    if(packages.has(name))return
    const dir=path.dirname(pkg)
    packages.set(name,dir)
    for(const dep of Object.keys(require(pkg).dependencies||{}))collect(dep,dir)
  }
  collect('tesseract.js',root)
  collect('@tesseract.js-data/kor',root)
  const ocr=[]
  for(const [name,dir] of packages){
    for(const file of filesIn(dir)){
      const rel=path.relative(dir,file).split(path.sep).join('/')
      if(rel.startsWith('node_modules/') || /^(test|tests|examples|docs|dist\/worker\.min|benchmarks)\//.test(rel))continue
      if(name==='@tesseract.js-data/kor' && rel.startsWith('4.0.0_best_int/'))continue
      ocr.push(['node_modules/'+name+'/'+rel,file])
    }
  }
  const jar='opendataloader-pdf-cli.jar'
  const entries=[await pack('ocr',ocr),await pack('pdf',[[jar,path.join(root,'resources',jar)],['THIRD_PARTY_NOTICES.txt',path.join(root,'resources/THIRD_PARTY_NOTICES.txt')]])]
  const publicPayload=JSON.stringify({appVersion:app.version,platform:'win32',arch:'x64',entries})
  let privateKey
  if(app.version.includes('-preview.'))privateKey=crypto.generateKeyPairSync('ed25519').privateKey
  else privateKey=crypto.createPrivateKey(fs.readFileSync(process.env.UNGCHEON_OPTIONAL_SIGNING_KEY))
  const publicKey=crypto.createPublicKey(privateKey).export({type:'spki',format:'pem'})
  const signature=crypto.sign(null,Buffer.from(publicPayload),privateKey).toString('base64')
  fs.writeFileSync(path.join(metadata,'catalog.json'),JSON.stringify({publicPayload,signature}))
  fs.writeFileSync(path.join(metadata,'publisher.pem'),publicKey)
  console.log(entries.map(v=>({id:v.id,bytes:v.bytes,installedBytes:v.installedBytes})))
}
build().catch(e=>{console.error(e);process.exitCode=1})

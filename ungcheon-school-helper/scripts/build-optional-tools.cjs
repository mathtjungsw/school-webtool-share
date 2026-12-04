/* Build the two signed sidecars separately from the Windows installer. */
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const JSZip = require('jszip')
const app = require('../package.json')
const root = path.resolve(__dirname, '..')
const preview = app.version.includes('-preview.')
const out = process.argv[2] || (preview
  ? path.join(require('node:os').homedir(), 'Documents', '웅천고 업무도우미 시험자료', app.version)
  : path.join(root, 'release', 'optional-tools'))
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
  const fixedDate = new Date('2026-01-01T00:00:00Z')
  probe.setCreationDate(fixedDate)
  probe.setModificationDate(fixedDate)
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
  const keyPath = path.join(metadata, 'publisher.pem')
  const catalogPath = path.join(metadata, 'catalog.json')
  const pem = process.env.UNGCHEON_OPTIONAL_SIGNING_KEY_PEM
  const file = process.env.UNGCHEON_OPTIONAL_SIGNING_KEY
  if (preview || pem || file) {
    const signingKey = preview ? crypto.generateKeyPairSync('ed25519').privateKey
      : crypto.createPrivateKey(pem || fs.readFileSync(file))
    const publicKey = crypto.createPublicKey(signingKey).export({type: 'spki', format: 'pem'})
    if (preview) fs.writeFileSync(keyPath, publicKey)
    else if (!crypto.createPublicKey(fs.readFileSync(keyPath)).equals(crypto.createPublicKey(signingKey))) {
      throw Error('정식판에 등록한 학교 배포 공개키와 서명키가 다릅니다.')
    }
    const signature = crypto.sign(null, Buffer.from(publicPayload), signingKey).toString('base64')
    fs.writeFileSync(catalogPath, JSON.stringify({publicPayload, signature}))
  }
  const signed = JSON.parse(fs.readFileSync(catalogPath, 'utf8'))
  if (signed.publicPayload !== publicPayload || !crypto.verify(null, Buffer.from(publicPayload),
      fs.readFileSync(keyPath), Buffer.from(signed.signature, 'base64'))) {
    throw Error('이 버전의 선택 기능 서명 목록이 필요합니다. 학교 배포 서명키로 다시 빌드해 주세요.')
  }
  console.log(entries.map(v=>({id:v.id,bytes:v.bytes,installedBytes:v.installedBytes})))
}
build().catch(e=>{console.error(e);process.exitCode=1})

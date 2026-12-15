const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { buildSync } = require('esbuild')
const XLSX = require('xlsx')

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uc-lookup-'))
  try {
    const outfile = path.join(dir, 'lookup.cjs')
    buildSync({ entryPoints: [path.resolve(__dirname, '../src/services/studentLookup.ts')], bundle: true, platform: 'node', outfile })
    const { indexStudents, lookupStudents, resolveStudent, copyStudentRows, studentLookupWorkbook } = require(outfile)
    const index = indexStudents([
      { studentId: '10102', name: '가상가' }, { studentId: '1102', name: '가상가' },
      { studentId: '2110', name: '가상나' }, { studentId: '3305', name: '가상나' },
      { studentId: '1404', name: '가상다' }, { studentId: '1405', name: '가상 라' },
    ])
    const find = input => lookupStudents(index, input)
    assert.deepEqual(find('이름\n가상가\r\n가상다').map(r => r.student.studentId), ['1102', '1404'])
    assert.equal(find('가상 라')[0].student.studentId, '1405')
    assert.deepEqual(find('학번\n1102\n10102').map(r => r.student.name), ['가상가', '가상가'])
    assert.deepEqual(find('11102 1100 1001 1012 001 31100').map(r => r.status), Array(6).fill('학번 확인'))
    assert.deepEqual(find('학번\t이름\n10102\t가상가\n2110\t가상다\n\t가상나\n1404\t').map(r => r.status),
      ['일치', '불일치', '동명이인', '일치'])
    const rows = find('10102, 가상나\t가상다\n없는학생 1102')
    assert.deepEqual(rows.map(r => r.status), ['일치', '동명이인', '일치', '미등록', '일치'])
    assert.equal(copyStudentRows(rows, 'studentId'), '1102\r\n\r\n1404\r\n\r\n1102')
    assert.equal(resolveStudent(rows[1], '1404').student, undefined)
    rows[1] = resolveStudent(rows[1], '3305')
    assert.equal(copyStudentRows(rows, 'name'), '가상가\r\n가상나\r\n가상다\r\n\r\n가상가')
    assert.equal(copyStudentRows(rows.slice(0, 2), 'both'), '1102\t가상가\r\n3305\t가상나')
    const book = XLSX.read(Buffer.from(await studentLookupWorkbook([...rows, ...find('=1+2')])))
    const sheet = book.Sheets['학생 검색']
    assert.equal(sheet.A7.f, undefined)
    assert.equal(sheet.A7.v, '=1+2')
    assert.equal(sheet.B3.v, '3305')
    assert.equal(sheet.G5.v, '미등록')
    console.log('PASS student lookup, mixed paste, homonyms, alignment and Excel export')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })

// Shared by the renderer and the Apps Script bundle. Never put names or IDs in diagnostics.
type Row = Record<string, unknown>
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const identity = (name: unknown) => text(name).replace(/\s/g, '')
const studentKey = (id: unknown) => String(id ?? '').trim().replace(/^([1-3])0(\d{3})$/, '$1$2')
const dateKey = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date
const labels = { timetable:'교사 시간표', studentTimetable:'학생 시간표', staffRoster:'교직원 명렬', studentRoster:'학생 명렬' }

export class SchoolDataError extends Error {}

export function validateSchoolData(resource: string, data: unknown) {
  if (!Object.prototype.hasOwnProperty.call(labels,resource)) return
  const label=labels[resource as keyof typeof labels]
  const table=object(data)
  const rows=resource==='timetable' ? table.teachers : resource==='staffRoster' ? table.members : table.students
  if (!Array.isArray(rows) || !rows.length) throw new SchoolDataError(label+'에 확인할 행이 없습니다.')
  const names=new Map<string,number>(), ids=new Map<string,number>(), seats=new Map<string,number>()
  let lessons=0
  for (let i=0; i<rows.length; i++) {
    const fail=(message:string):never=>{ throw new SchoolDataError(label+' '+(i+1)+'번째 항목 · '+message) }
    const unique=(map:Map<string,number>, key:string, field:string)=>{
      if (!key) fail(field+' 누락')
      if (map.has(key)) fail(field+' 중복 ('+map.get(key)+'번째 항목과 동일)')
      map.set(key,i+1)
    }
    const item=object(rows[i])
    if (resource==='staffRoster' || resource==='timetable') {
      unique(names,identity(item.name),'교사 이름')
      if (resource==='staffRoster') {
        if (text(item.id)) unique(ids,text(item.id),'교직원 식별자')
        continue
      }
      if (!Array.isArray(item.slots) || item.slots.length!==35) fail('월~금 35개 교시를 확인하세요.')
      for (const [index,value] of (item.slots as unknown[]).entries()) {
        const slot=object(value)
        if (typeof slot.value!=='string' || typeof slot.locked!=='boolean') fail('월화수목금'[Math.floor(index/7)]+(index%7+1)+'교시 형식 오류')
        if (text(slot.value)) lessons++
      }
      for (const [date,day] of Object.entries(object(item.datedSlots))) {
        if (!dateKey(date) || !Array.isArray(day) || !day.length || day.length>7 ||
            !day.every(cell=>typeof cell==='string' || (Array.isArray(cell) && cell.length===2 && cell.every(x=>typeof x==='string')))) {
          fail('임시시간표 날짜 또는 교시 형식 오류')
        }
      }
      continue
    }
    const student=resource==='studentTimetable' ? object(item.student) : item
    const id=studentKey(student.studentId)
    if (!identity(student.name)) fail('학생 이름 누락')
    if (!/^[1-3][1-9]\d{2}$/.test(id) || !Number(id.slice(2))) fail('학번 형식 오류')
    unique(ids,id,'학번')
    const seat=[Number(student.grade),Number(student.className),Number(student.number)].join('-')
    if (seat!==[id[0],id[1],Number(id.slice(2))].join('-')) fail('학번과 학년·반·번호 불일치')
    unique(seats,seat,'학급 번호')
    if (resource==='studentTimetable') {
      const slots=object(item.slots)
      for (const day of '월화수목금') for(let p=1;p<=7;p++){
        const slot=object(slots[day+p])
        if (typeof slot.subject!=='string' || typeof slot.teacher!=='string') fail(day+p+'교시 누락 또는 형식 오류')
        if (text(slot.subject)) lessons++
      }
    }
  }
  if ((resource==='timetable' || resource==='studentTimetable') && !lessons) throw new SchoolDataError(label+'에 수업이 한 건도 없습니다.')
}

export function unmatchedTeachers(teachers: {name:string}[], members: {name:string}[]) {
  const known=new Set(members.map(member=>identity(member.name)))
  return teachers.filter(teacher=>!known.has(identity(teacher.name))).map(teacher=>teacher.name)
}

export function checkStudentAssignments(items: {student:{studentId:string;name:string}}[], roster: {studentId:string;name:string}[]) {
  if (!roster.length) return
  const names=new Map(roster.map(row=>[studentKey(row.studentId),identity(row.name)]))
  let missing=0, mismatch=0
  for (const {student} of items) {
    const name=names.get(studentKey(student.studentId))
    if (!name) missing++
    else if (name!==identity(student.name)) mismatch++
  }
  if (mismatch || missing) throw new SchoolDataError('학생 명렬과 시간표를 다시 대조하세요. 명렬에 없는 학번 '+missing+'건 · 이름 불일치 '+mismatch+'건')
}

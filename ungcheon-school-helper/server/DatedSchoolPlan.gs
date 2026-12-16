// Only the immutable reference is shipped. Named assignments stay in the private school repository.
const DATED_PLAN_REV_ = '62b38b120a8c7261fe64f8d66ef72178cf86f633';
const DATED_PLAN_DATES_ = ['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-28'];
function readDatedSchoolPlan_() {
  const cache = CacheService.getScriptCache();
  const key = 'dated-plan:' + DATED_PLAN_REV_;
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const file = privateScheduleFile_('dated', DATED_PLAN_REV_);
  const raw = Utilities.newBlob(Utilities.base64Decode(file.content.replace(/\s/g,''))).getDataAsString('UTF-8');
  const plan = JSON.parse(raw);
  if (!plan.teachers || DATED_PLAN_DATES_.some(date => !plan.days[date])) throw Error('임시시간표를 확인할 수 없습니다.');
  cache.put(key, raw, 21600);
  return plan;
}
function attachDatedTeacherPlans_(timetable, plan) {
  if (!timetable) return timetable;
  return Object.assign({}, timetable, { teachers: timetable.teachers.map(teacher => {
    const days = plan.teachers[teacher.name];
    return Object.assign({}, teacher, { datedSlots: days || {}, datedPlanDays: plan.days });
  }) });
}
// Use a regular teaching week as the source of each weekday's base lessons.
function datedPlanOverrides_(plan) {
  const result = [];
  Object.keys(plan.days).forEach(date => {
    ['1','2','3'].forEach(grade => {
      const periods = plan.days[date][grade === '3' ? 1 : 0];
      for (let period = 1; period <= 7; period++) {
        const label = periods[period-1] || '수업 없음';
        const source = /^([월화수목금]) (\d)$/.exec(label);
        const weekday = source ? '월화수목금'.indexOf(source[1]) : -1;
        result.push({ id: 'dated-plan/'+date+'/'+grade+'/'+period, date:date, targetGrade:grade, targetClass:'',
          targetPeriod:period, action:source?'copy':'clear', sourceDate:source?'2026-12-'+(14+weekday):'',
          sourcePeriod:source?Number(source[2]):0, active:true, note:label==='—'?'수업 없음':label,
          createdBy:'학교', createdAt:'2026-12-09', updatedAt:'2026-12-09' });
      }
    });
  });
  return result;
}
// Hold and substitution continue to use the existing workflow. An exchange approval
// must check who teaches both lessons now, including any earlier approved exchange.
function cancelSchoolChangeInOrder_(body) {
  const lock = sourceLock_();
  lock.waitLock(10000);
  try {
    const rows = readObjects_(TIMETABLE_CHANGES_SHEET).map(timetableChangeObject_);
    const item = rows.find(row => row.id===body.id && row.requesterName===body.requesterName);
    if (item && item.status==='approved') {
      const slots = change => [change.originalDate+'/'+(change.originalSlotIndex%7),change.replacementDate+'/'+(change.replacementSlotIndex%7)];
      const affected = slots(item);
      const later = rows.some(other => other.id!==item.id && other.status==='approved' &&
        (other.respondedAt > item.respondedAt || (other.respondedAt===item.respondedAt && other.id>item.id)) &&
        [other.originalTeacher,other.replacementTeacher].some(name => name===item.originalTeacher || name===item.replacementTeacher) &&
        slots(other).some(slot => affected.includes(slot)));
      if (later) throw Error('이 수업을 다시 변경한 승인 건이 있습니다. 나중에 승인한 변경부터 취소해 주세요.');
    }
    return cancelTimetableChange_(body);
  } finally { lock.releaseLock(); }
}
function approveCurrentSchoolChange_(body) {
  const lock = sourceLock_();
  lock.waitLock(10000);
  try {
    const sheet = sourceBook_().getSheetByName(TIMETABLE_CHANGES_SHEET);
    const values = sheet.getDataRange().getValues();
    const headers = values[0].map(String);
    const index = values.findIndex((row,n) => n>0 && String(row[headers.indexOf('id')]) === clean_(body.id,100));
    if (index<1) throw Error('처리할 요청을 찾을 수 없습니다.');
    const row = {};
    headers.forEach((key,i) => { row[key]=values[index][i]; });
    const item = timetableChangeObject_(row);
    if (!['exchange','substitution'].includes(item.kind)) throw Error('수업 변경 종류를 확인하세요.');
    const responder = clean_(body.responderName,30);
    if (!responder || item.targetTeacherName!==responder) throw Error('상대 교사 본인만 응답할 수 있습니다.');
    if (!['pending','held','rejected'].includes(item.status)) throw Error('이미 처리된 요청입니다.');
    validateCurrentDatedExchange_(item);
    const now = new Date().toISOString();
    const updates = {status:'approved',respondedAt:now,responderName:responder,updatedAt:now};
    Object.keys(updates).forEach(key => sheet.getRange(index+1,headers.indexOf(key)+1).setValue(updates[key]));
    touchSyncResource_('timetableChanges');
    return timetableChangeObject_(Object.assign(row,updates));
  } finally { lock.releaseLock(); }
}
// Map the published teacher assignment back to the regular enrolment slot.
// A room alone cannot identify an elective group. Require a unique teacher/lesson match.
function datedAttendanceSource_(table, name, date, period, source) {
  const teacher = table.teachers.find(t=>t.name===name);
  const days = teacher && teacher.datedSlots;
  if (!days || !days[date]) return null;
  const cell = days[date][period-1];
  const value = Array.isArray(cell) ? cell[0] : cell;
  if (!value || !value.includes('\n')) return null;
  const normalize = text => String(text||'').replace(/^([123])[-_]?0?(\d{1,2})\n/,(_,g,c)=>g+'-'+Number(c)+'\n').replace(/[\s_]/g,'');
  const wanted = normalize(value);
  const slot = mobileTimetableDayIndex_(source.date)*7+source.period-1;
  const covered = Array.isArray(cell) && cell[1]==='보강';
  const matches = table.teachers.filter(t => {
    const raw = t.datedSlots && t.datedSlots[date] && t.datedSlots[date][period-1];
    const owner = covered ? Array.isArray(raw) && raw[1]==='보강 배정 완료' : t.name===name;
    return owner && t.slots[slot] && normalize(t.slots[slot].value)===wanted;
  });
  if (matches.length===1) return {date:source.date,period:source.period,teacherName:matches[0].name,changeType:covered?'substitution':'override',originalLabel:'학교 임시시간표'};
  // Two marked lessons exchange teaching periods in the workbook itself.
  if (Array.isArray(cell) && cell[1]==='교환') {
    const pair=[];
    for(const [d,day] of Object.entries(teacher.datedPlanDays)) {
      for(let p=0;p<day[0].length;p++) {
        if(d===date && p===period-1) continue;
        if(!table.teachers.some(t=>{const v=t.datedSlots?.[d]?.[p];return Array.isArray(v) && v[1]==='교환' && v[0].split('\n')[0]===value.split('\n')[0];})) continue;
        const label = day[value.startsWith('3-')?1:0][p], code=/^([월화수목금]) (\d)$/.exec(label);
        if(!code)continue;
        const weekday='월화수목금'.indexOf(code[1]), sourcePeriod=Number(code[2]);
        if(normalize(teacher.slots[weekday*7+sourcePeriod-1]?.value)===wanted) pair.push({date:'2026-12-'+(14+weekday),period:sourcePeriod,teacherName:name,changeType:'exchange',originalLabel:'학교 임시시간표 교환'});
      }
    }
    if(pair.length===1)return pair[0];
    // A teacher can change while the class and subject stay in the same period.
    // Only inherit a unique original enrolment if the former teacher is now free.
    if (!pair.length) {
      const original = table.teachers.filter(t => t.slots[slot] && normalize(t.slots[slot].value)===wanted);
      if (original.length===1 && original[0].name!==name && original[0].datedSlots?.[date]?.[period-1]==='') {
        return {date:source.date,period:source.period,teacherName:original[0].name,changeType:'exchange',originalLabel:'학교 임시시간표 교환'};
      }
    }
  }
  return null;
}

function validateCurrentDatedExchange_(entry) {
  let table = privateSchoolServe_('timetable', getTimetable_);
  if (DATED_PLAN_DATES_.includes(entry.originalDate) || DATED_PLAN_DATES_.includes(entry.replacementDate)) table = attachDatedTeacherPlans_(table,readDatedSchoolPlan_());
  const dates = [entry.originalDate,entry.replacementDate].sort();
  const approved = listTimetableChanges_({viewerName:entry.originalTeacher,includeSchool:true,fromDate:dates[0],toDate:dates[1]});
  DatedExchangeEngine.validateExchangeEntry(table,entry,approved,table && table.pulledLessons || [],readSchoolScheduleOverrides_({}, dates[0], dates[1]));
}
function readSchoolScheduleOverrides_(body, from, to) {
  const manual = listTimetableOverrides_(body);
  if (body.includeInactive || typeof readDatedSchoolPlan_ !== 'function' || !privateSchoolRevision_('timetable')) return manual;
  if (from && to && !DATED_PLAN_DATES_.some(date => date >= from && date <= to)) return manual;
  return datedPlanOverrides_(readDatedSchoolPlan_()).concat(manual);
}

// Server-only immutable snapshots. One new roster per change, never per lesson.
function attendanceMembers_(students, previous, links, seedDate) {
  const before=new Map(), used=new Set(), seats=new Set(), numbers=new Set();
  (previous || []).forEach(s=>before.set(attendanceRosterId_(s),s));
  const result=students.map(s=>{
    const seat=attendanceStudentKey_(s), number=attendanceRosterId_(s), name=clean_(s.name,30);
    if (!seat || !number || !name || seats.has(seat) || numbers.has(number)) throw Error('출결 명렬의 중복 학번 또는 반·번호를 확인해 주세요.');
    seats.add(seat); numbers.add(number);
    const prior=before.get(number);
    const explicit=links && Object.prototype.hasOwnProperty.call(links,number);
    const same=prior && prior.name===name && attendanceStudentKey_(prior)===seat;
    const source=explicit ? attendanceRosterId_({studentId:links[number]}) : same ? number : '';
    if (source && (!before.has(source) || used.has(source))) throw Error('출결 기록을 연결할 이전 학생이 없거나 중복되었습니다.');
    if (source) used.add(source);
    const attendanceId=source ? before.get(source).attendanceId : seedDate ?
      attendanceRosterRows_(seedDate,[s]).rows[0].id : 's-'+migrationHash_(['person',Utilities.getUuid()]).slice(0,40);
    return {attendanceId:attendanceId,studentId:number,grade:String(s.grade),className:String(s.className),number:String(s.number),name:name};
  });
  if (links && Object.keys(links).some(id=>!numbers.has(id))) throw Error('연결 대상 명렬이 변경되었습니다. 다시 확인해 주세요.');
  return result;
}

function attendanceReadArchive_(repo,ref) {
  const doc=repo.get('attendanceRosters/'+ref);
  if (!doc || !doc.data || migrationHash_(doc.data.payload)!==doc.data.digest) throw Error('당시 출결 명렬을 확인할 수 없습니다.');
  return JSON.parse(doc.data.payload);
}

function attendanceArchiveChange_(repo,c,reader,body,captures,next,writes) {
  const today=Utilities.formatDate(new Date(),'Asia/Seoul','yyyy-MM-dd');
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  const history=next.attendanceHistory=Object.assign({},reader.root.attendanceHistory);
  const start='2026-11-25';
  if (body.action==='replaceStudentTimetable') {
    const head=key=>reader.root.resources.find(h=>h.resource===key);
    const old=head('studentRows');
    if (old && old.count && !(history.personal || []).some(item=>item.through===today)) {
      history.personal=(history.personal || []).concat({through:today,head:old});
    }
    return;
  }
  const previous=migrationWithBackend_(reader,c.sourceBookId,false,getStudentRoster_).response;
  if (body.rosterVersion!==undefined && Number(body.rosterVersion)!==Number(previous && previous.version || 0)) {
    throw Error('다른 관리자가 명렬을 변경했습니다. 최신 명렬을 다시 열어 주세요.');
  }
  const fresh=captures.find(item=>item.resource==='students');
  if (!fresh) throw Error('새 명렬을 확인하지 못했습니다.');
  const students=fresh.records.map(record=>{
    const cells=migrationDecode_(record.payload).cells;
    return Object.fromEntries(fresh.headers.map((field,i)=>[field,cells[i]]));
  });
  const versions=(history.rosters || []).slice();
  const save=(rows,from,tag)=>{
    const ref=migrationHash_([c.epoch,next.revision,tag]);
    const payload=JSON.stringify(rows);
    writes.push({path:'attendanceRosters/'+ref,createOnly:true,data:{payload:payload,digest:migrationHash_(payload)}});
    if (versions.length && versions[versions.length-1].from===from) versions.pop();
    versions.push({from:from,ref:ref});
  };
  let before=[];
  if (versions.length) before=attendanceReadArchive_(repo,versions[versions.length-1].ref);
  else if (previous && previous.students.length) {
    before=attendanceMembers_(previous.students,[],null,start);
    save(before,start,'initial');
  }
  const rows=attendanceMembers_(students,before,body.attendanceLinks);
  save(rows,before.length ? tomorrow : today,'next');
  history.rosters=versions;
}

function attendanceRosterAt_(date) {
  const context=migrationBackendContext_, history=context.attendanceHistory;
  if (!history || !history.rosters) {
    if (!context.attendanceLiveRoster) context.attendanceLiveRoster=mobileSchoolData_('studentRoster',getStudentRoster_);
    return context.attendanceLiveRoster;
  }
  const version=history.rosters.filter(v=>v.from<=date).pop();
  if (!version) return {students:[]};
  const cache=context.attendanceArchive || (context.attendanceArchive=new Map());
  if (!cache.has(version.ref)) cache.set(version.ref,{students:attendanceReadArchive_(migrationPrimaryRepository_(migrationPrimaryConfig_()),version.ref)});
  return cache.get(version.ref);
}

function attendancePersonalAt_(date) {
  const history=migrationBackendContext_.attendanceHistory;
  const version=history && (history.personal || []).find(v=>v.through>=date);
  if (!version) return mobileSchoolData_('studentTimetable',getStudentTimetable_);
  const c=migrationPrimaryConfig_(), capture=migrationCachedResource_(migrationPrimaryRepository_(c),c,version.head);
  const column=capture.headers.indexOf('payloadJson');
  if (column<0) throw Error('당시 수강 명단을 확인할 수 없습니다.');
  return {students:capture.records.map(r=>JSON.parse(migrationDecode_(r.payload).cells[column]))};
}

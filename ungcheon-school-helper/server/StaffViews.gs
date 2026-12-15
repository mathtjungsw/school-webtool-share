// The primary writer lock and the primary root updateTime protect every publication.
// Only the owner can bootstrap from the editor. No doPost action exposes this.
const STAFF_VIEW_FROM_ = '2026-12-14';
const STAFF_VIEW_TO_ = '2027-02-05';

function staffViewWrite_(path,data) { return {path:path,data:data,staffView:true}; }
function staffViewStatus_(state) {
  return staffViewWrite_('readViews/status',{notices:state.notices,schedule:state.schedule});
}
function invalidateStaffViews_(next,captures,writes) {
  const changed = captures.map(c => c.resource);
  const roster = changed.some(k => ['staff','staffMeta'].includes(k));
  const schedule = roster || changed.some(k => ['teacherTimetableMeta','teacherRows','timetableChanges','timetableOverrides'].includes(k));
  const notices = changed.includes('notices');
  if (!roster && !schedule && !notices) return;
  const state = next.staffViews = Object.assign({},next.staffViews);
  if (schedule) state.schedule = '';
  if (notices) state.notices = '';
  writes.push(staffViewStatus_(state));
  if (roster) writes.push(staffViewWrite_('readAccess/current',{owners:[],hashes:{}}));
}

function staffViewOwner_(name) { return loginDigest_('ungcheon.staff.v1/'+loginDigest_(name)); }
function staffViewPick_(value,keys) {
  const result = {};
  keys.split(' ').forEach(k => { if (value[k] !== undefined) result[k]=value[k]; });
  return result;
}
function staffViewSchedule_(name,teacher,lessons,changes,overrides) {
  const from = STAFF_VIEW_FROM_, to = STAFF_VIEW_TO_;
  let personal = null;
  if (teacher) {
    if (teacher.name !== name || teacher.slots.length !== 35) throw Error('STAFF_VIEW_TABLE_INVALID');
    personal = staffViewPick_(teacher,'name label load datedSlots datedPlanDays');
    personal.slots = teacher.slots.map(s => ({value:String(s.value || ''),locked:s.locked===true}));
    personal.pulledLessons = lessons.filter(l => l.teacherName===name).map(l =>
      staffViewPick_(l,'id date period classLabel subject teacherName originalTeacherName substituteTeacherName originalSlot originalDate sourceRow'));
  }
  const applied = changes.filter(c => (c.status==='approved' && [c.originalTeacher,c.replacementTeacher,c.targetTeacherName,c.requesterName].includes(name)) ||
    (c.requesterName===name && c.requesterAppliedAt && !['rejected','cancelled'].includes(c.status)));
  return {from:from,to:to,teacherTimetable:personal,timetableOverrides:overrides,
    timetableChanges:mobileMorningOnlyChanges_(applied).map(c => staffViewPick_(c,
      'id kind status requesterName targetTeacherName requesterAppliedAt respondedAt createdAt originalSlotIndex replacementSlotIndex originalDate replacementDate originalTeacher replacementTeacher originalClass replacementClass originalSubject replacementSubject'))};
}
function staffViewTables_(names) {
  let table = mobileSchoolData_('timetable',getTimetable_);
  if (!table || !table.teachers.length) throw Error('STAFF_VIEW_NO_TABLE');
  if (privateSchoolRevision_('timetable')) table=attachDatedTeacherPlans_(table,readDatedSchoolPlan_());
  const inside = d => d>=STAFF_VIEW_FROM_ && d<=STAFF_VIEW_TO_;
  const overrides=readSchoolScheduleOverrides_({},STAFF_VIEW_FROM_,STAFF_VIEW_TO_)
    .filter(o => inside(o.date) || inside(o.sourceDate))
    .map(o => staffViewPick_(o,'id date targetGrade targetClass targetPeriod action sourceDate sourcePeriod active createdAt updatedAt'));
  const changes=readObjects_(TIMETABLE_CHANGES_SHEET).map(timetableChangeObject_)
    .filter(c => (c.originalDate>=STAFF_VIEW_FROM_ || c.replacementDate>=STAFF_VIEW_FROM_) &&
      (c.originalDate<=STAFF_VIEW_TO_ || c.replacementDate<=STAFF_VIEW_TO_))
    .sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const views={};
  names.forEach(name => {
    const matches=table.teachers.filter(t => t.name.trim()===name);
    if (matches.length>1) throw Error('STAFF_VIEW_AMBIGUOUS_TEACHER');
    views[staffViewOwner_(name)]=staffViewSchedule_(name,matches[0],table.pulledLessons || [],changes,overrides);
  });
  return views;
}

function publishStaffViews_(repo,c,bootstrap) {
  const root=migrationPrimaryRoot_(repo,c);
  if (root.data.phase!=='PRIMARY' || (!bootstrap && !root.data.staffViews)) return;
  const state=Object.assign({notices:'',schedule:''},root.data.staffViews);
  if (!bootstrap && state.notices && state.schedule) return;
  const reader=migrationPrimaryReader_(repo,c,root), writes=[];
  // Only timetable rebuilds need the per-person hashes. Keep these off the
  // primary root, which is read by unrelated services on every request.
  const prior=!bootstrap && !state.schedule && repo.get('readAccess/current');
  const put=(key,value) => {
    const payload=JSON.stringify(value), hash=loginDigest_(payload);
    if (!prior || prior.data.hashes[key]!==hash) writes.push(staffViewWrite_('readViews/'+key,{payload:payload}));
    return hash;
  };
  migrationWithBackend_(reader,c.sourceBookId,false,function(){
    if (bootstrap || !state.schedule) {
      const names=getStaffRoster_().members.map(m=>m.name.trim());
      if (!names.length || names.some(n=>!n)) throw Error('STAFF_VIEW_NO_ROSTER');
      const owners=names.map(staffViewOwner_);
      STAFF_ADDITIONAL_LOGIN_NAME_HASHES.forEach(encoded => {
        const hex=Utilities.base64Decode(encoded).map(b=>('0'+((b+256)%256).toString(16)).slice(-2)).join('');
        owners.push(loginDigest_('ungcheon.staff.v1/'+hex));
      });
      const allowed=Array.from(new Set(owners)).sort();
      const tables=staffViewTables_(names), hashes={};
      allowed.forEach(owner => {
        hashes[owner]=put(owner,tables[owner] || staffViewSchedule_('',null,[],[],[]));
      });
      writes.push(staffViewWrite_('readAccess/current',{owners:allowed,hashes:hashes}));
      state.schedule=migrationHash_(hashes);
    }
    if (bootstrap || !state.notices) state.notices=put('notices',listNotices_());
  });
  const next=Object.assign({},root.data,{staffViews:state});
  repo.commit([{path:migrationPrimaryPath_(c),data:next,updateTime:root.updateTime},staffViewStatus_(state)].concat(writes));
  return {changed:writes.filter(w=>w.path.indexOf('readViews/')===0).length};
}
function refreshStaffViewsAfterWrite_(repo,c,action) {
  if (!/^(addNotice|deleteNotice|replaceStaffRoster|replaceTimetable|saveTimetableOverride|deactivateTimetableOverride|createTimetableChange|respondTimetableChange|applyTimetableChangeForRequester|cancelTimetableChange)$/.test(action)) return;
  try { publishStaffViews_(repo,c,false); }
  catch (_) { console.warn('STAFF_VIEW_REFRESH_PENDING'); } // Do not undo or replay a successful business operation.
}
function bootstrapStaffViews_() {
  return migrationWithSourceLock_(function(){
    const c=migrationPrimaryConfig_();
    if (!c || c.phase!=='FIRESTORE' || c.schoolId!=='ungcheon') throw Error('STAFF_VIEW_INACTIVE');
    return publishStaffViews_(migrationPrimaryRepository_(c),c,true);
  });
}

// Editor-only entry point. The Apps Script run menu hides functions ending in "_".
// Never add this operation to a client or a web request handler.
function prepareStaffReadViews() {
  const identity = migrationProductionIdentity_();
  migrationOwnerEvidence_(identity);
  const result = bootstrapStaffViews_();
  if (!result || !Number.isSafeInteger(result.changed)) throw Error('STAFF_VIEW_NOT_PUBLISHED');
  console.log('STAFF_VIEWS_PUBLISHED ' + result.changed);
}

// Editor diagnostics only. Never log tokens, response bodies or school rows.
function inspectStaffScheduleSources() {
  migrationProductionIdentity_();
  const rev = privateSchoolRevision_('timetable');
  if (!/^[a-f0-9]{40}$/.test(rev)) throw Error('STAFF_VIEW_NO_REVISION');
  const check = (label, read) => {
    try { console.log(label + (read() ? ' OK' : ' INVALID')); }
    catch (err) {
      const status = Number(err.githubStatus);
      console.log(label + ' ' + (status || (/quota|too many times/i.test(String(err)) ? 'QUOTA' : 'READ_ERROR')));
    }
  };
  check('PRIVATE_READ', () => privateSchoolGit_('',false).private === true);
  check('PRIVATE_WRITER_METADATA', () => privateSchoolGit_('',true).private === true);
  check('TEACHER_TABLE', () => Array.isArray(privateSchoolRead_('timetable').pulledLessons));
  check('DATED_PLAN', () => !!readDatedSchoolPlan_().teachers);
}

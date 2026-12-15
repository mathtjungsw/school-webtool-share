const ATTENDANCE_FIRST_DATE_ = '2026-11-25';
const ATTENDANCE_EXPORT_BATCH_DAYS_ = 31;

function attendanceEarliestDate_(today) {
  const year = Number(today.slice(0, 4)) - (today.slice(5) < '03-01' ? 1 : 0);
  const academicYearStart = year + '-03-01';
  return academicYearStart > ATTENDANCE_FIRST_DATE_ ? academicYearStart : ATTENDANCE_FIRST_DATE_;
}

function attendanceDateMillis_(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === date ? time : NaN;
}

function attendanceAction_(body) {
  const viewer = body.staffToken ? staffRequire_(body).name : mobileAssertAccess_(body);
  const config = migrationPrimaryConfig_();
  if (!config || config.phase !== 'FIRESTORE' || !migrationBackendContext_ || migrationBackendContext_.quotaBackup) {
    throw Error('출결용 Firebase 연결을 확인할 수 없습니다. 잠시 뒤 다시 시도해 주세요.');
  }
  const members = attendanceStaffMembers_();
  const matches = members.filter(function(member) { return clean_(member.name, 30) === viewer; });
  const member = matches.length === 1 ? matches[0] : null;
  const staffId = member && clean_(member.id, 128);
  if (!staffId || members.filter(function(item) { return clean_(item.id, 128) === staffId; }).length !== 1) {
    if (body.action === 'attendanceInfo') return { dates: [], access: { roles: [], readOnly: false } };
    throw Error('교직원 명렬에서 출결 담당자를 확인할 수 없습니다.');
  }
  const executiveName = typeof executiveIdentity_ === 'function' && (function() {
    try { return Boolean(executiveIdentity_(viewer)); } catch (_) { return false; }
  })();
  const leadership = executiveName || ['교장','교감'].indexOf(clean_(member.position, 15)) >= 0;
  const owner = !leadership && (body.action === 'attendanceInfo' || body.operationId !== undefined)
    ? migrationHash_(['attendance-v2',config.schoolId || 'ungcheon',staffId,viewer]) : '';
  if (body.action === 'attendanceRecord' && body.operationId !== undefined && (!owner || body.outboxOwner !== owner)) {
    throw Error('출결을 입력한 계정으로 다시 로그인해 주세요.');
  }
  const today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  const earliestDate = attendanceEarliestDate_(today);
  if (body.action === 'attendanceLeadership') {
    if (!leadership) throw Error('교장·교감 보호 메뉴 권한이 필요합니다.');
    return executiveVerify_({ viewerName: viewer, password: body.password, staffToken:body.staffToken, mobileParent:body.accessToken });
  }
  let elevated = false;
  if (leadership && body.executiveToken) {
    try {
      executiveAssertAccess_({ viewerName: viewer, accessToken: body.executiveToken, staffToken:body.staffToken, mobileParent:body.accessToken });
      elevated = true;
    } catch (_) {}
  }
  const homeClass = attendanceClassId_(member.homeroom);
  if (body.action === 'attendanceInfo') {
    const timetable = leadership ? null : mobileSchoolData_('timetable', getTimetable_);
    const teaches = Boolean(timetable && timetable.teachers && timetable.teachers.some(function(teacher) {
      return clean_(teacher.name, 30) === viewer;
    }));
    const substitute = !leadership && !teaches && listTimetableChanges_({ viewerName: viewer, includeSchool: true, fromDate: earliestDate, toDate: today })
      .some(function(item) { return item.kind === 'substitution' && item.originalDate >= earliestDate && item.originalDate <= today && item.replacementTeacher === viewer; });
    const roles = elevated ? ['homeroom', 'subject'] : leadership ? [] : [homeClass ? 'homeroom' : '', teaches || substitute ? 'subject' : ''].filter(Boolean);
    return { dates: [today], earliestDate: earliestDate, outboxOwner: roles.length ? owner : '',
      access: { roles: roles, readOnly: leadership, requiresExecutive: leadership && !elevated } };
  }
  if (leadership && !elevated) throw Error('교장·교감 보호 메뉴 인증을 먼저 해 주세요.');
  const period = Number(body.period), role = String(body.role || ''), group = String(body.group || '');
  if (body.action === 'attendanceExport') {
    if (leadership || !homeClass || group !== homeClass) throw Error('담임 교사만 담당 학급 출결을 내려받을 수 있습니다.');
    return attendanceExport_(migrationPrimaryRepository_(config), homeClass, body.fromDate, body.toDate, earliestDate, today);
  }
  const date = body.date;
  if (!Number.isFinite(attendanceDateMillis_(date)) || date < earliestDate || date > today || !Number.isInteger(period) || period < 1 || period > 7) throw Error('조회할 날짜와 교시를 확인해 주세요.');
  if (body.action === 'attendanceRecord' && elevated) throw Error('교장·교감 출결 화면은 읽기 전용입니다.');
  if (body.action !== 'attendanceOptions' && (role !== 'homeroom' && role !== 'subject' || !/^[a-zA-Z0-9-]{1,48}$/.test(group))) throw Error('학급 또는 수업을 확인해 주세요.');
  if (role === 'homeroom' && !elevated && group !== homeClass) throw Error('담당 학급만 열 수 있습니다.');
  if (body.allPeriods === true || body.allPeriods === 'true') {
    if (role !== 'homeroom' || attendanceClassId_(group) !== group) throw Error('담임 학급의 하루 출결을 확인해 주세요.');
    if (body.action !== 'attendanceBoard' && body.action !== 'attendanceRecord') throw Error('허용되지 않는 출결 요청입니다.');
    const closing = body.action === 'attendanceRecord' && body.field === 'closing';
    const value = body.action === 'attendanceRecord' && !closing ? attendanceBulkValue_(body, role, true) : null;
    let data;
    const boards = Array.from({ length: 7 }, function(_, index) {
      const period = index + 1;
      const scope = attendanceScope_(date, period, members, viewer, function() {
        if (!data) data = attendanceScopeData_(date, members, viewer);
        return data;
      });
      return { period: period, rows: scope.rows.filter(function(row) { return row.classId === group; }) };
    });
    const repo = migrationPrimaryRepository_(config);
    if (body.action === 'attendanceBoard') return attendanceReadDay_(repo, date, boards, body.ifRevision);
    if (closing) return attendanceClosing_(repo, date, group, boards, staffId, body);
    return attendanceSaveDay_(repo, date, boards, staffId, body.student, value, body);
  }
  const scope = attendanceScope_(date, period, members, viewer);
  const classes = scope.classes.filter(function(item) { return elevated || item.id === homeClass; });
  const lessons = scope.lessons.filter(function(item) { return elevated || item.teacherIds.indexOf(staffId) >= 0; });
  if (body.action === 'attendanceOptions') return { classes: classes, lessons: lessons.map(attendancePublicLesson_), electiveRosterGrades: scope.electiveRosterGrades };
  const allowed = (role === 'homeroom' ? classes : lessons).some(function(item) { return item.id === group; });
  if (!allowed) throw Error('담당 학급 또는 담당 수업만 열 수 있습니다.');
  const rows = scope.rows.filter(function(row) { return role === 'homeroom' ? row.classId === group : row.lesson && row.lesson.id === group; });
  const repo = migrationPrimaryRepository_(config);
  if (body.action === 'attendanceBoard') return attendanceReadBoard_(repo, date, period, rows, body.ifRevision);
  if (body.action === 'attendanceRecord') return attendanceSaveRecord_(repo, date, period, role, rows, staffId, body);
  throw Error('허용되지 않는 출결 요청입니다.');
}

function attendancePublicLesson_(lesson) {
  const dto = { id: lesson.id, grade: lesson.grade, subject: lesson.subject, teacher: lesson.teacher, kind: lesson.kind, room: lesson.room };
  if (lesson.change) dto.change = lesson.change;
  if (lesson.from) dto.from = lesson.from;
  return dto;
}

function attendanceRecordPath_(date, period, row, field) {
  const base = 'attendanceDays/' + date;
  if (field === 'note') return base + '/notes/' + row.classId;
  return base + '/periods/' + period + '/checks/' + (field === 'homeroom' ? 'home-' + row.classId : 'class-' + row.lesson.id);
}

function attendanceExport_(repo, classId, fromDate, toDate, earliestDate, today) {
  const from = attendanceDateMillis_(fromDate), to = attendanceDateMillis_(toDate), dayMillis = 86400000;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || fromDate < earliestDate || toDate > today ||
      (to - from) / dayMillis >= ATTENDANCE_EXPORT_BATCH_DAYS_) throw Error('내려받을 날짜 범위를 확인해 주세요.');
  const dates = [], paths = [];
  for (let time = from; time <= to; time += dayMillis) {
    const date = new Date(time).toISOString().slice(0, 10);
    dates.push(date);
    for (let period = 1; period <= 7; period++) paths.push(attendanceRecordPath_(date, period, { classId: classId }, 'homeroom'));
  }
  const documents = new Map();
  for (let index = 0; index < paths.length; index += 100) repo.batchGet(paths.slice(index, index + 100)).forEach(function(doc) {
    if (doc) documents.set(doc.path, doc.data.values || {});
  });
  const members = new Map(), rows = [];
  dates.forEach(function(date, index) {
    const records = paths.slice(index * 7, (index + 1) * 7).map(function(path) { return documents.get(path); });
    const ids = new Set(records.flatMap(record=>Object.keys(record || {})));
    if (!ids.size) return;
    const roster=attendanceRosterAt_(date);
    if (!Array.isArray(roster && roster.students)) throw Error('학생 명렬을 확인할 수 없습니다.');
    if (!members.has(roster)) members.set(roster,attendanceRosterRows_(date,roster.students).rows.filter(row=>row.classId===classId));
    members.get(roster).forEach(function(row) {
      ids.delete(row.id);
      const values = records.map(function(record) {
        const entry = record && record[row.id];
        return entry && typeof entry.value === 'string' ? entry.value : '';
      });
      if (values.some(Boolean)) rows.push({ date: date, number: row.number, name: row.name, values: values });
    });
    if (ids.size) throw Error(date+' 출결 중 당시 명렬과 연결되지 않은 기록이 '+ids.size+'건 있습니다. 관리자 확인 후 다시 내려받아 주세요.');
  });
  return { rows: rows };
}

function attendanceBoardDocuments_(repo, date, boards) {
  const paths = new Set();
  boards.forEach(function(board) {
    board.rows.forEach(function(row) {
      paths.add(attendanceRecordPath_(date, board.period, row, 'note'));
      paths.add(attendanceRecordPath_(date, board.period, row, 'homeroom'));
      if (row.lesson) paths.add(attendanceRecordPath_(date, board.period, row, 'subject'));
    });
  });
  const keys = Array.from(paths).sort(), stored = {
    docs: new Map(), closed: new Set(), revision: []
  };
  for (let i = 0; i < keys.length; i += 100) repo.batchGet(keys.slice(i, i + 100)).forEach(function(record) {
    if (!record) return;
    if (record.data.closed === true && record.path.includes('/notes/')) stored.closed.add(record.path.split('/').pop());
    stored.docs.set(record.path, record.data.values || {});
    stored.revision.push([record.path, record.updateTime]);
  });
  return stored;
}

function attendanceBoardValue_(stored, date, period, row, field) {
  if (field === 'subject' && !row.lesson) return;
  const group = stored.docs.get(attendanceRecordPath_(date, period, row, field));
  const entry = group && group[row.id];
  if (entry && typeof entry.value === 'string') return entry.value;
}

function attendanceTarget_(boards) {
  return migrationHash_(boards.map(b=>[b.period,b.rows.map(r=>[r.id,r.classId,r.lesson && r.lesson.id || '',r.exception || ''])]));
}

function attendanceReadBoard_(repo, date, period, rows, ifRevision) {
  const stored = attendanceBoardDocuments_(repo, date, [{ period: period, rows: rows }]);
  const revision = migrationHash_([rows, stored.revision]);
  if (revision === ifRevision) return { notModified: true, revision: revision };
  const records = {};
  const detail = rows.map(function(row) {
    const current = {};
    ['note','homeroom','subject'].forEach(function(field) {
      const value = attendanceBoardValue_(stored, date, period, row, field);
      if (value !== undefined) current[field] = value;
    });
    records[row.id] = current;
    const publicRow = { id: row.id, name: row.name, classId: row.classId, number: row.number };
    if (stored.closed.has(row.classId)) publicRow.closed = true;
    if (row.lesson) publicRow.lesson = attendancePublicLesson_(row.lesson);
    if (row.exception) publicRow.exception = row.exception;
    return publicRow;
  });
  return { rows: detail, records: records, revision: revision, target:attendanceTarget_([{period:period,rows:rows}]) };
}

function attendanceReadDay_(repo, date, boards, ifRevision) {
  const stored = attendanceBoardDocuments_(repo, date, boards);
  const revision = migrationHash_([boards, stored.revision]);
  if (revision === ifRevision) return { notModified: true, revision: revision };
  const students = new Map();
  boards.forEach(function(board) {
    board.rows.forEach(function(row) {
      if (!students.has(row.id)) {
        students.set(row.id, {
          id: row.id, name: row.name, classId: row.classId, number: row.number, periods: {},
          note: attendanceBoardValue_(stored, date, board.period, row, 'note')
        });
      }
      students.get(row.id).periods[board.period] = {
        lesson: row.lesson ? attendancePublicLesson_(row.lesson) : undefined,
        exception: row.exception,
        homeroom: attendanceBoardValue_(stored, date, board.period, row, 'homeroom'),
        subject: attendanceBoardValue_(stored, date, board.period, row, 'subject')
      };
    });
  });
  return { closed: stored.closed.size > 0, students: Array.from(students.values()), revision: revision, target:attendanceTarget_(boards),
    periodTargets:Object.fromEntries(boards.map(board=>[board.period,attendanceTarget_([board])])) };
}

// The class note document doubles as the class/day revision. A closing and
// every mark touching this class compete on the same Firestore precondition.
function attendanceClosing_(repo, date, group, boards, staffId, body) {
  const path = 'attendanceDays/' + date + '/notes/' + group;
  const before = repo.get(path);
  const report = attendanceReadDay_(repo, date, boards);
  const close = body.value === 'close';
  if ((!close && body.value !== 'reopen') || report.closed === close || body.revision !== report.revision)
    throw Error('출결이 바뀌었습니다. 새로고침 후 다시 확인해 주세요.');
  if (close) {
    let count = 0;
    report.students.forEach(function(student) {
      Object.values(student.periods).forEach(function(slot) {
        if (slot.exception === '수업 없음') return;
        count++;
        if (!slot.homeroom || slot.homeroom === '미확인' || (slot.lesson ? slot.homeroom !== slot.subject : slot.exception !== '자습'))
          throw Error('미입력·수업 미배정·불일치를 먼저 확인해 주세요.');
      });
    });
    if (!count) throw Error('마감할 수업이 없습니다.');
  }
  repo.commit([{path:path, updateTime:before && before.updateTime, createOnly:!before,
    data:Object.assign({},before && before.data,{closed:close,changedBy:staffId,changedAt:new Date().toISOString()})}]);
  return { closed: close };
}

function attendanceBulkValue_(body, role, allPeriods) {
  if (body.field !== role) throw Error('담당 출결만 입력할 수 있습니다.');
  const value = body.bulkValue === undefined && body.allPresent === true ? '출석' : body.bulkValue;
  const studentAbsence = allPeriods && role === 'homeroom' && typeof body.student === 'string' && body.student;
  if (value !== '출석' && value !== '미확인' && !(value === '결석' && studentAbsence)) {
    throw Error('전체 출결 입력 내용을 확인해 주세요.');
  }
  return value;
}

function attendanceSaveDay_(repo, date, boards, staffId, student, value, body) {
  if (student !== undefined && (typeof student !== 'string' || !student)) throw Error('학생 명단을 확인해 주세요.');
  const eligible = boards.map(function(board) {
    return { period: board.period, rows: board.rows.filter(function(row) {
      return row.exception !== '수업 없음' && (student === undefined || student === row.id);
    }) };
  }).filter(function(board) { return board.rows.length; });
  if (!eligible.length) throw Error('출결을 입력할 학생이 없습니다.');
  attendanceUpdateRecords_(repo, date, eligible, staffId, 'homeroom', value, body, boards);
  return { updates: eligible.map(function(board) {
    return { period: board.period, students: board.rows.map(function(row) { return row.id; }) };
  }) };
}

function attendanceSaveRecord_(repo, date, period, role, rows, staffId, body) {
  const field = body.field;
  if (body.allPresent === true || body.bulkValue !== undefined) {
    const value = attendanceBulkValue_(body, role, false);
    if (field !== role) throw Error('담당 출결만 수정할 수 있습니다.');
    const eligible = rows.filter(function(row) { return row.exception !== '수업 없음'; });
    if (!eligible.length) throw Error('출결을 입력할 학생이 없습니다.');
    attendanceUpdateRecords_(repo, date, [{ period: period, rows: eligible }], staffId, field, value, body, [{period:period,rows:rows}]);
    return { students: eligible.map(function(row) { return row.id; }), field: field, value: value };
  }
  const row = rows.find(function(item) { return item.id === body.student; });
  if (!row || !(field === role || field === 'note' && role === 'homeroom') || field === 'subject' && !row.lesson || typeof body.value !== 'string') throw Error('수정할 수 없는 기록입니다.');
  if (row.exception === '수업 없음' && field !== 'note') throw Error('수업이 없는 교시에는 출결을 입력할 수 없습니다.');
  if (field === 'note' ? body.value.length > 160 : ['미확인', '출석', '결석'].indexOf(body.value) < 0) throw Error('입력한 출결 내용을 확인해 주세요.');
  const value = body.value.trim();
  attendanceUpdateRecords_(repo, date, [{ period: period, rows: [row] }], staffId, field, value, body, [{period:period,rows:rows}]);
  return { student: row.id, field: field, value: value };
}

function attendanceUpdateRecords_(repo, date, boards, staffId, field, value, body, targets) {
  const paths = boards.map(function(board) { return attendanceRecordPath_(date, board.period, board.rows[0], field); });
  let receipt='', digest='';
  if (body && body.operationId!==undefined) {
    if (!/^[a-f0-9-]{36}$/.test(body.operationId) || body.target!==attendanceTarget_(targets)) {
      throw Error('수업 또는 명단이 변경되었습니다. 출결 화면에서 대상을 다시 확인해 주세요.');
    }
    receipt='attendanceReceipts/'+migrationHash_([staffId,body.operationId]);
    digest=migrationHash_([paths,field,value,body.student || '',body.target]);
  }
  const entry = { value: value, actor: staffId, updatedAt: new Date().toISOString() };
  for (let attempt = 0; attempt < 3; attempt++) {
    const guards = Array.from(new Set(boards.flatMap(board => board.rows.map(row => attendanceRecordPath_(date, board.period, row, 'note')))));
    const keys = Array.from(new Set(paths.concat(guards)));
    const current = repo.batchGet(receipt ? keys.concat(receipt) : keys);
    if (receipt) {
      const prior=current.pop();
      if (prior) {
        if (prior.data.digest!==digest) throw Error('같은 작업 번호로 다른 기록을 저장할 수 없습니다.');
        return;
      }
    }
    guards.forEach(function(path) {
      const doc = current[keys.indexOf(path)];
      if (doc && doc.data.closed) throw Error('이미 마감한 학급입니다. 담임이 마감을 해제한 후 다시 입력해 주세요.');
    });
    const changes = [];
    boards.forEach(function(board, index) {
      const existing = current[index], values = Object.assign({}, existing && existing.data.values);
      const changed = board.rows.filter(function(row) { return !values[row.id] || values[row.id].value !== value; });
      if (!changed.length) return;
      changed.forEach(function(row) { values[row.id] = entry; });
      changes.push({ path: paths[index], data: { values: values }, updateTime: existing && existing.updateTime, createOnly: !existing });
    });
    if (changes.length) guards.forEach(function(path) {
      if (paths.includes(path)) return;
      const doc = current[keys.indexOf(path)];
      changes.push({ path:path, data:Object.assign({},doc && doc.data,{stamp:Utilities.getUuid()}),
        updateTime:doc && doc.updateTime,createOnly:!doc });
    });
    if (receipt) changes.push({path:receipt,data:{digest:digest,day:date},createOnly:true});
    if (!changes.length) return;
    try {
      repo.commit(changes);
      return;
    } catch (error) {
      if (error.code !== 'MIGRATION_FIRESTORE_CONFLICT') throw error;
    }
  }
  throw Error('다른 출결 입력과 겹쳤습니다. 다시 눌러 주세요.');
}

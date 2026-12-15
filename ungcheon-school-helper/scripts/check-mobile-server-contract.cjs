/* Apps Script mobile contract tests. Uses synthetic fixtures only; no network, credentials or writes. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Apps Script Date calendar methods use the manifest timezone. CI runners may
// use UTC; changing only Utilities.formatDate would leave getDay/getDate/setDate
// in the runner timezone and incorrectly drop Korea-midnight school events.
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../server/appsscript.json'), 'utf8'));
assert.equal(manifest.timeZone, 'Asia/Seoul');
process.env.TZ = manifest.timeZone;

const sourcePath = path.resolve(__dirname, '../server/Code.gs');
const source = fs.readFileSync(sourcePath, 'utf8');
new vm.Script(source, { filename: 'server/Code.gs' });
let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

const realDate = Date;
function digest(value) { return crypto.createHash('sha256').update(String(value)).digest('base64'); }
function sessionKey(token) { return `UNG_MOBILE_SESSION_${digest(token).replace(/[^A-Za-z0-9]/g, '').slice(0, 40)}`; }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function sheet(name, values) {
  return { getName: () => name, getDataRange: () => ({
    getValues: () => clone(values), getDisplayValues: () => values.map(row => row.map(value => String(value))),
    getMergedRanges: () => [], getRow: () => 1, getColumn: () => 1,
  }) };
}

function harness(options = {}) {
  let clock = realDate.parse(options.now || '2026-08-30T03:00:00Z');
  const secret = crypto.randomBytes(32).toString('hex');
  const existingToken = crypto.randomBytes(32).toString('hex');
  const properties = new Map([
    ['UNG_MOBILE_SHARED_PASSWORD_HASH', digest(secret)],
    [sessionKey(existingToken), JSON.stringify({ viewerName: '테스트교사', expiresAt: clock + 72 * 3600000 })],
    ['UNG_ADMIN_PASSWORD_SHA256', digest(crypto.randomBytes(32).toString('hex'))],
    ['UNG_SYNC_RESOURCE_fixture', 'preserve-existing-desktop-property'],
  ]);
  const deleted = [];
  const cache = new Map();
  const cacheKeys = [];
  const readNames = [];
  const failSources = new Set();
  let failCacheRead = false;
  let failCacheWrite = false;
  const rows = {
    교원명렬정보: [{ version: 1 }],
    교원명렬: [{ id: 'teacher-1', name: '테스트교사', position: '교사' }, { id: 'teacher-2', name: '다른교사', position: '교사' }],
    시간표정보: [{ version: 1, uploadedAt: '2026-08-29T01:00:00Z' }],
    시간표: [{ teacherName: '테스트교사', teacherLabel: '테스트교사(1)', slot1: '101\n국어' }, { teacherName: '다른교사', slot1: '202\n수학' }],
    학생시간표: options.studentTimetableRows || [],
    위원회명단: [],
    위원회일정: [
      { id: 'committee-own', committeeId: '1', committeeName: '테스트위원회', title: '협의회', date: '2026-08-31', startTime: '13:10', endTime: '13:25', memberNamesJson: '["테스트교사"]' },
      { id: 'committee-other', committeeId: '2', committeeName: '다른위원회', title: '다른 협의회', date: '2026-08-31', startTime: '13:10', endTime: '13:25', memberNamesJson: '["다른교사"]' },
      { id: 'committee-past', committeeId: '1', committeeName: '테스트위원회', title: '지난 회의', date: '2026-08-01', startTime: '13:10', endTime: '13:25', memberNamesJson: '["테스트교사"]' },
    ],
    교환대강반영: [
      ['approved', 'approved', '테스트교사', ''], ['applied', 'pending', '테스트교사', '2026-08-29T01:00:00Z'],
      ['pending', 'pending', '테스트교사', ''], ['cancelled', 'cancelled', '테스트교사', '2026-08-29T01:00:00Z'],
      ['rejected', 'rejected', '테스트교사', '2026-08-29T01:00:00Z'], ['other-applied', 'pending', '다른교사', '2026-08-29T01:00:00Z'],
    ].map(([id, status, requesterName, requesterAppliedAt]) => ({ id, kind: 'exchange', status, requesterName,
      targetTeacherName: requesterName === '테스트교사' ? '다른교사' : '테스트교사', originalTeacher: requesterName,
      replacementTeacher: requesterName === '테스트교사' ? '다른교사' : '테스트교사', requesterAppliedAt,
      originalDate: '2026-08-31', replacementDate: '2026-09-01', createdAt: '2026-08-29T01:00:00Z',
    })),
    NEIS급식: [
      { date: '20260829', mealType: '중식', dishNamesJson: '["지난 급식"]', calories: '500', ntrInfo: 'must-not-be-returned' },
      { date: '20260830', mealType: '중식', dishNamesJson: '["오늘 밥","국"]', calories: '600', ntrInfo: 'must-not-be-returned' },
      { date: '20260831', mealType: '중식', dishNamesJson: '["내일 밥"]', calories: '650', ntrInfo: 'must-not-be-returned' },
      { date: '20260901', mealType: '석식', dishNamesJson: '["저녁 밥"]', calories: '700', ntrInfo: 'must-not-be-returned' },
      { date: '20261001', mealType: '중식', dishNamesJson: '["범위 밖"]', calories: '500' },
    ],
    일일시간표예외: [
      { id: 'override-1', date: '2026-09-11', targetGrade: '1', targetClass: '', targetPeriod: 7, action: 'copy', sourceDate: '2026-09-23', sourcePeriod: 7, note: '수요일 7교시 운영', active: true, createdBy: '관리자', createdAt: '2026-08-30T01:00:00Z', updatedAt: '2026-08-30T01:00:00Z' },
    ],
  };
  const books = {};
  // This suite exercises the existing mobile/executive domain contracts.
  // The new common staff dispatcher is independently tested in check-staff-auth.cjs.
  const context = vm.createContext({
    staffRequire_: function(body) { return { name: body.staffToken === 'fixture-principal' ? '류희열' : '테스트교사' }; },
    Date: class extends realDate {
      constructor(...args) { super(...(args.length ? args : [clock])); }
      static now() { return clock; }
    },
    Utilities: {
      formatDate: (date, zone, format) => {
        assert.equal(zone, 'Asia/Seoul');
        const text = new realDate(date.getTime() + 9 * 3600000).toISOString().slice(0, 10);
        return format === 'yyyyMMdd' ? text.replace(/-/g, '') : text;
      },
      getUuid: () => crypto.randomUUID(), DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (algorithm, value) => [...crypto.createHash(algorithm).update(String(value)).digest()],
      base64Encode: bytes => Buffer.from(bytes).toString('base64'),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) ?? null,
      getProperties: () => Object.fromEntries(properties),
      setProperty: (key, value) => properties.set(key, value),
      deleteProperty: key => { deleted.push(key); properties.delete(key); },
      deleteAllProperties: () => { throw new Error('Property reset is forbidden'); },
    }) },
    CacheService: { getScriptCache: () => ({
      get: key => { cacheKeys.push(key); if (failCacheRead) throw new Error('cache read failure'); return cache.get(key) || null; },
      put: (key, value, ttl) => { assert.ok([60, 300].includes(ttl)); if (failCacheWrite) throw new Error('cache write failure'); cache.set(key, value); },
      remove: key => cache.delete(key),
    }) },
    ContentService: { MimeType: { JSON: 'application/json' }, createTextOutput: text => ({ setMimeType: () => JSON.parse(text) }) },
    SpreadsheetApp: { openById: id => { if (failSources.has(id)) throw new Error('synthetic unavailable source'); if (!books[id]) throw new Error('unexpected source'); return books[id]; } },
    LockService: { getScriptLock: () => { throw new Error('Mobile reads must not obtain initialization locks'); } },
    UrlFetchApp: { fetch: () => { throw new Error('Mobile must not call external APIs'); } },
    __readRows: name => {
      readNames.push(name);
      if (failSources.has(name)) throw new Error('synthetic unavailable source');
      if (!(name in rows)) throw new Error(`Forbidden or unexpected mobile sheet: ${name}`);
      return clone(rows[name]);
    },
  });
  vm.runInContext(source, context);
  vm.runInContext('readObjects_ = __readRows; listTimetableOverrides_ = function() { return __readRows("일일시간표예외").map(normalizeTimetableOverride_).filter(function(item) { return item.active; }); }; ensureSheets_ = function() { throw new Error("Mobile fast path required"); };', context);
  const constants = vm.runInContext('({ version: MOBILE_SERVICE_VERSION, weekly: MOBILE_WEEKLY_PLAN_ID, creative: MOBILE_CREATIVE_SCHEDULE_ID, gate: MOBILE_GATE_DUTY_ID, meal: MOBILE_MEAL_DUTY_ID, attendance: MOBILE_ATTENDANCE_SHEET_ID, notes: RELEASE_NOTES })', context);
  const weekly = sheet('2026.8.31', [['부서', '31(월)', '1(화)'], ['교무부', '교직원 회의', '주간계획']]);
  books[constants.weekly] = { getSheets: () => [weekly] };
  const creative = sheet('창체입력', [['날짜'], ['2026-08-31', '', 5, '', '동아리', true, false, false, '창체', '활동안내']]);
  const academic = sheet('학사일정_2학기', [['', 8, '', '', '', '', '', '', 31, '월요일 시간표 운영']]);
  books[constants.creative] = { getSheetByName: name => name === '창체입력' ? creative : name === '학사일정_2학기' ? academic : null };
  const gate = sheet('교문지도(2학기)', [['8월 31일', ''], ['테스트교사', '정문']]);
  const meal = sheet('급식 지도(2학기)', [['9월 1일'], ['테스트교사']]);
  books[constants.gate] = { getSheetByName: () => gate, getSheets: () => [gate] };
  books[constants.meal] = { getSheetByName: () => meal, getSheets: () => [meal] };
  const attendanceValues = options.attendanceValues || [
    ['2026-08-30 (일)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true],
    ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
  ];
  const attendance = sheet('3학년', attendanceValues);
  books[constants.attendance] = { getSheetByName: name => name === '3학년' ? attendance : null, getSheets: () => [attendance] };
  const request = overrides => ({ action: 'getMobileScheduleBundle', viewerName: '테스트교사', accessToken: existingToken, fromDate: '2026-08-30', toDate: '2026-09-12', ...overrides });
  const post = body => context.doPost({ postData: { contents: JSON.stringify(body) } });
  return { context, constants, properties, existingToken, deleted, rows, readNames, cache, cacheKeys, failSources,
    request, post, login: (overrides = {}) => post({ action: 'verifyMobileViewer', viewerName: '테스트교사', password: secret, ...overrides }),
    advance: ms => { clock += ms; }, now: () => clock,
    failCache: (read, write) => { failCacheRead = read; failCacheWrite = write; },
  };
}

test('Date calendar operations follow the Apps Script manifest timezone', () => {
  const h = harness();
  const midnight = vm.runInContext('new Date("2026-08-30T15:00:00Z")', h.context);
  assert.equal(midnight.getDate(), 31);
  assert.equal(midnight.getDay(), 1);
  midnight.setDate(midnight.getDate() + 1);
  assert.equal(midnight.toISOString(), '2026-08-31T15:00:00.000Z');
  assert.equal(h.context.mobileNearestDate_(31, 1, '2026-08-30', '2026-09-12'), '2026-08-31');
});

test('service v44+, current desktop version and earlier desktop/mobile release notices are retained', () => {
  const h = harness();
  const packageVersion = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')).version;
  assert.ok(h.constants.version >= 44);
  assert.equal(h.constants.notes[0].key, `server-v${h.constants.version}`);
  const latestStableNote = h.constants.notes.find(note => /^v\d+\.\d+\.\d+$/.test(note.key)).key;
  if (packageVersion.includes('-preview.')) {
    const compareVersion = new Intl.Collator('en', { numeric: true });
    assert.ok(compareVersion.compare(latestStableNote, `v${packageVersion.split('-')[0]}`) < 0);
  } else {
    assert.equal(latestStableNote, `v${packageVersion}`);
  }
  for (const key of ['v1.1.24', 'v1.1.25', 'v1.1.26', 'mobile-service-2026-08-26', 'mobile-service-2026-08-30', 'mobile-service-meal-range-2026-08-30']) {
    assert.equal(h.constants.notes.filter(note => note.key === key).length, 1, key);
  }
  assert.equal(h.context.doGet({ parameter: {} }).data.version, h.constants.version);
  assert.equal(h.post({ action: 'health' }).data.version, h.constants.version);
});

test('name/password login creates 360-hour session without resetting existing secrets or live sessions', () => {
  const h = harness();
  const before = [...h.properties];
  const result = h.login();
  assert.equal(result.ok, true);
  assert.equal(result.data.verified, true);
  assert.equal(realDate.parse(result.data.expiresAt) - h.now(), 360 * 3600000);
  assert.ok(result.data.accessToken);
  before.forEach(([key, value]) => assert.equal(h.properties.get(key), value));
  assert.deepEqual(h.deleted, []);
  assert.equal(h.post(h.request({ accessToken: result.data.accessToken })).ok, true);
  assert.equal(h.post(h.request()).ok, true);
});

test('login credentials are not treated as expired sessions or echoed in errors', () => {
  const h = harness();
  for (const result of [h.login({ password: 'synthetic-wrong-input' }), h.login({ viewerName: '명렬에없는이름' })]) {
    assert.equal(result.ok, false);
    assert.equal(result.code, undefined);
    assert.equal(result.errorCode, undefined);
    assert.doesNotMatch(result.error, /synthetic-wrong-input/);
  }
});

test('rotating the common password expires both legacy and versioned mobile sessions', () => {
  const h = harness();
  const oldLogin = h.login().data.accessToken;
  assert.equal(h.post(h.request()).ok, true);
  h.properties.set('UNG_MOBILE_SHARED_PASSWORD_HASH', digest('fixture-next-password'));
  assert.equal(h.post(h.request()).code, 'MOBILE_SESSION_EXPIRED');
  assert.equal(h.post(h.request({ accessToken: oldLogin })).code, 'MOBILE_SESSION_EXPIRED');
  const next = h.login({ password: 'fixture-next-password' }).data.accessToken;
  assert.equal(h.post(h.request({ accessToken: next })).ok, true);
});

test('missing, mismatched and expired sessions provide a machine-readable expiry code', () => {
  const h = harness();
  for (const request of [h.request({ accessToken: '' }), h.request({ accessToken: crypto.randomBytes(32).toString('hex') }), h.request({ viewerName: '다른교사' })]) {
    const result = h.post(request);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'MOBILE_SESSION_EXPIRED');
    assert.equal(result.errorCode, 'MOBILE_SESSION_EXPIRED');
    assert.match(result.error, /로그인이 만료/);
  }
  h.advance(360 * 3600000);
  assert.equal(h.post(h.request()).code, 'MOBILE_SESSION_EXPIRED');
});

test('a fresh session works until day 15 while the prior session keeps its original deadline', () => {
  const h=harness();
  const next=h.request({accessToken:h.login().data.accessToken});
  h.advance(72*3600000);
  assert.equal(h.post(h.request()).code,'MOBILE_SESSION_EXPIRED');
  h.advance((360-72)*3600000-1);
  assert.equal(h.post(next).ok,true);
  h.advance(1);
  assert.equal(h.post(next).code,'MOBILE_SESSION_EXPIRED');
});

test('contract 3 retains all event sources and only the selected teacher timetable', () => {
  const h = harness();
  const result = h.post(h.request());
  assert.equal(result.ok, true);
  const bundle = result.data;
  assert.equal(bundle.contractVersion, 3);
  assert.equal(bundle.teacherTimetable.name, '테스트교사');
  assert.equal(bundle.teacherTimetable.slots.length, 35);
  assert.equal(bundle.teacherTimetable.slots[0].value, '101\n국어');
  assert.deepEqual([...new Set(bundle.events.map(event => event.source))].sort(), ['creative', 'gateDuty', 'mealDuty', 'schoolEvent', 'weekly']);
  const creative = bundle.events.find(event => event.source === 'creative');
  assert.equal(creative.periodStart, 5);
  assert.equal(creative.periodEnd, 5);
  assert.deepEqual(Object.keys(bundle.sourceStatus).sort(), ['attendance', 'changes', 'committee', 'creative', 'gateDuty', 'mealDuty', 'meals', 'overrides', 'timetable', 'weekly']);
  assert.equal(bundle.timetableOverrides[0].id, 'override-1');
  Object.values(bundle.sourceStatus).forEach(status => { assert.ok(['fresh', 'empty'].includes(status.state)); assert.ok(status.lastSuccessAt); });
});

test('committee and changes are scoped to the viewer/range and approved or applied rows', () => {
  const h = harness();
  const bundle = h.post(h.request()).data;
  assert.deepEqual(bundle.committeeEvents.map(item => item.id), ['committee-own']);
  assert.deepEqual(bundle.timetableChanges.map(item => item.id).sort(), ['applied', 'approved']);
});

test('request-range meals and legacy todayMeals use only four public fields', () => {
  const h = harness();
  const bundle = h.post(h.request()).data;
  assert.deepEqual(bundle.meals.map(meal => meal.date), ['2026-08-30', '2026-08-31', '2026-09-01']);
  assert.deepEqual(bundle.todayMeals.map(meal => meal.date), ['2026-08-30']);
  for (const meal of [...bundle.meals, ...bundle.todayMeals]) assert.deepEqual(Object.keys(meal).sort(), ['calories', 'date', 'dishNames', 'mealType']);
  const future = h.post(h.request({ fromDate: '2026-08-31', toDate: '2026-09-01' })).data;
  assert.deepEqual(future.meals.map(meal => meal.date), ['2026-08-31', '2026-09-01']);
  assert.deepEqual(future.todayMeals.map(meal => meal.date), ['2026-08-30']);
});

test('mobile response excludes full student and forbidden NEIS datasets', () => {
  const h = harness();
  const result = h.post(h.request());
  assert.equal(result.ok, true);
  const responseText = JSON.stringify(result.data);
  for (const forbidden of ['studentRoster', 'studentTimetable', 'students', 'NEIS학사일정', 'NEIS학급시간표', 'ntrInfo', 'must-not-be-returned', 'UNG_MOBILE_', 'accessToken', 'password']) {
    assert.equal(responseText.includes(forbidden), false, forbidden);
  }
  assert.ok(h.readNames.includes('NEIS급식'));
  assert.equal(h.readNames.includes('학생시간표'), true);
  assert.equal(h.readNames.some(name => /학생명렬|NEIS학사일정|NEIS학급시간표/.test(name)), false);
  assert.deepEqual(Object.keys(result.data).sort(), ['attendanceSummaries', 'committeeEvents', 'contractVersion', 'events', 'fetchedAt', 'meals', 'revision', 'servedAt', 'sourceStatus', 'teacherTimetable', 'timetableChanges', 'timetableOverrides', 'todayMeals']);
});

test('executive menu uses a separate expiring server session without touching mobile credentials', () => {
  const h = harness();
  h.rows.교원명렬.push({ id: 'principal-1', name: '류희열', position: '교장' });
  const mobilePasswordHash = h.properties.get('UNG_MOBILE_SHARED_PASSWORD_HASH');
  const login = h.post({ staffToken: 'fixture-principal', action: 'verifyExecutive', viewerName: '류희열', password: String(0).repeat(4) });
  assert.equal(login.ok, true);
  assert.equal(login.data.role, 'principal');
  assert.equal(Date.parse(login.data.expiresAt) - h.now(), 360 * 3600000);
  assert.ok(login.data.accessToken);
  const protectedBundle = h.post({ action: 'getExecutiveScheduleBundle', staffToken: 'fixture-principal', viewerName: '류희열', accessToken: login.data.accessToken });
  assert.equal(protectedBundle.ok, true);
  assert.equal(h.post({action:'getExecutiveScheduleBundle',staffToken:'other-session',viewerName:'류희열',accessToken:login.data.accessToken}).code,'EXECUTIVE_SESSION_EXPIRED');
  assert.equal(protectedBundle.data.viewerName, '류희열');
  assert.equal(protectedBundle.data.timetable.teachers.length, 2);
  assert.equal(h.properties.get('UNG_MOBILE_SHARED_PASSWORD_HASH'), mobilePasswordHash);
  assert.equal(h.post({ action: 'getExecutiveScheduleBundle', staffToken: 'fixture-principal', viewerName: '류희열', accessToken: '' }).code, 'EXECUTIVE_SESSION_EXPIRED');
  h.advance(360 * 3600000 - 1);
  const request={action:'getExecutiveScheduleBundle',staffToken:'fixture-principal',viewerName:'류희열',accessToken:login.data.accessToken};
  assert.equal(h.post(request).ok,true);
  h.advance(1);
  assert.equal(h.post(request).code,'EXECUTIVE_SESSION_EXPIRED');
});

test('attendance uses the actual third-grade course roster and reports partial homeroom completion', () => {
  const makeStudent = (className, number, name, teacher = '테스트교사') => ({ payloadJson: JSON.stringify({
    student: { studentId: `3${className}${String(number).padStart(2, '0')}`, name, grade: '3', className: String(className), number: String(number) },
    slots: { 월1: { subject: '기하', teacher, classroom: '수학실', selectedCourse: true } },
    selections: [{ grade: '3', group: 'E2', courseName: '기하', teacher, classroom: '수학실' }],
  }) });
  const h = harness({
    now: '2026-08-31T03:00:00Z',
    studentTimetableRows: [makeStudent(1, 1, '수강학생1'), makeStudent(2, 2, '수강학생2'), makeStudent(2, 3, '다른교사학생', '다른교사')],
    attendanceValues: [
      ['2026-08-31 (월)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['오늘 입력 완', '', false, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true, '오늘 입력 완', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      [1, '수강학생1', '', 2, '수강학생2', '조퇴', 4, '비수강학생', '결석', '', '', '', '', '', '', '', '', '', '', '', ''],
    ],
  });
  const bundle = h.post(h.request()).data;
  assert.equal(bundle.attendanceSummaries.length, 1);
  const summary = bundle.attendanceSummaries[0];
  assert.equal(summary.period, 1);
  assert.equal(summary.rosterBasis, 'course-enrollment');
  assert.equal(summary.state, 'partial');
  assert.equal(summary.flaggedCount, 1);
  assert.equal(summary.enrolledCount, 2);
  assert.deepEqual(summary.classStatus, [{ className: '1', complete: false }, { className: '2', complete: true }]);
  assert.deepEqual(summary.entries, []);
  assert.equal(summary.attendanceCount, 1);
  assert.equal(summary.selfStudyCount, 0);
  const day = h.post(h.request({action:'getMobileResource',resource:'attendance',date:'2026-08-31'})).data;
  assert.deepEqual(day.items[0].entries, []);
  assert.equal(JSON.stringify(day).includes('수강학생2'), false);
  h.cache.clear();
  h.advance(61000);
  assert.deepEqual(h.post(h.request({ifRevision:bundle.revision})).data, {notModified:true,revision:bundle.revision});
  const text = JSON.stringify(bundle);
  for (const forbidden of ['studentId', 'payloadJson', 'selections', '비수강학생', '다른교사학생', '수강학생2', '조퇴']) assert.equal(text.includes(forbidden), false, forbidden);
  assert.ok(h.readNames.includes('학생시간표'));
});

test('attendance detail returns the whole requested course roster only and keeps student-number order', () => {
  const makeStudent = (className, number, name, teacher = '테스트교사') => ({ payloadJson: JSON.stringify({
    student: { studentId: `3${className}${String(number).padStart(2, '0')}`, name, grade: '3', className: String(className), number: String(number) },
    slots: { 월1: { subject: '기하', teacher, classroom: '수학실' } },
    selections: [{ courseName: '기하', teacher }],
  }) });
  const h = harness({
    now: '2026-08-31T03:00:00Z',
    studentTimetableRows: [makeStudent(2, 8, '자습학생'), makeStudent(1, 3, '정상학생'), makeStudent(2, 1, '비고학생'), makeStudent(3, 1, '타교사학생', '다른교사')],
    attendanceValues: [
      ['2026-08-31 (월)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', false, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      [3, '정상학생', '', 1, '비고학생', '조퇴', 1, '타교사학생', '결석', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', '', 8, '자습학생', '도서관 자습', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ],
  });
  const result = h.post({ action: 'getMobileAttendanceRoster', viewerName: '테스트교사', accessToken: h.existingToken, date: '2026-08-31', period: 1, attendancePulledLessons: [], attendanceContextVersion: 'detail-v1' });
  assert.equal(result.ok, true);
  assert.equal(result.data.enrolledCount, 3);
  assert.equal(result.data.flaggedCount, 2);
  assert.deepEqual(result.data.entries.map(entry => [entry.className, entry.number, entry.name, entry.remark]), [
    ['1', '3', '정상학생', ''],
    ['2', '1', '비고학생', '조퇴'],
    ['2', '8', '자습학생', '도서관 자습'],
  ]);
  assert.deepEqual(Object.keys(result.data.entries[0]).sort(), ['className', 'name', 'number', 'remark']);
  const text = JSON.stringify(result.data);
  for (const forbidden of ['studentId', 'payloadJson', 'selections', '타교사학생', 'accessToken']) assert.equal(text.includes(forbidden), false, forbidden);
  assert.ok([...h.cache.keys()].some(key => key.startsWith('mobile-attendance-roster:v')));
});

test('third-grade class and movement lessons accept co-teachers and safely disambiguate abbreviated names', () => {
  const makeStudent = (className, number, name, teacher, subject, classroom) => ({ payloadJson: JSON.stringify({
    student: { name, grade: '3', className: String(className), number: String(number) },
    slots: { 월1: { subject, teacher, classroom } },
  }) });
  const h = harness({
    now: '2026-08-31T03:00:00Z',
    studentTimetableRows: [
      makeStudent(1, 1, '공동수강생', '다른교사,테스트교사', '국어', '101'),
      makeStudent(2, 2, '축약수강생', '테스트', '국어', '101'),
      makeStudent(3, 3, '다른과목학생', '다른교사,테스트교사', '현대문학 감상', '301'),
    ],
    attendanceValues: [
      ['2026-08-31 (월)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      [1, '공동수강생', '지각', 2, '축약수강생', '자습', 3, '다른과목학생', '결석', '', '', '', '', '', '', '', '', '', '', '', ''],
    ],
  });
  const summaries = h.post(h.request()).data.attendanceSummaries;
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].enrolledCount, 2);
  assert.deepEqual(summaries[0].entries, []);
  assert.deepEqual(h.post(h.request({action:'getMobileAttendanceRoster',date:'2026-08-31',period:1})).data.entries.map(entry => entry.name), ['공동수강생', '축약수강생']);
  assert.equal(JSON.stringify(summaries).includes('다른과목학생'), false);
});

test('desktop widget receives the same minimal third-grade attendance without a mobile session payload', () => {
  const h = harness({
    now: '2026-08-31T03:00:00Z',
    studentTimetableRows: [{ payloadJson: JSON.stringify({
      student: { name: '자습학생', grade: '3', className: '2', number: '8' },
      slots: { 월1: { subject: '기하', teacher: '테스트교사', classroom: '수학실' } },
    }) }],
    attendanceValues: [
      ['2026-08-31 (월)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      ['', '', '', 8, '자습학생', '도서관 자습', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ],
  });
  const result = h.post({ action: 'getWidgetAttendanceSummaries', viewerName: '테스트교사', date: '2026-08-31', attendancePulledLessons: [], attendanceContextVersion: 'widget-test-v1' });
  assert.equal(result.ok, true);
  assert.equal(result.data.attendanceSummaries.length, 1);
  assert.deepEqual(result.data.attendanceSummaries[0].entries, [{ className: '2', number: '8', name: '자습학생', remark: '도서관 자습' }]);
  const mobile = h.post(h.request()).data.attendanceSummaries[0];
  assert.deepEqual(mobile.entries, []);
  assert.equal(mobile.selfStudyCount, 1);
  assert.equal(mobile.attendanceCount, 0);
  const responseText = JSON.stringify(result.data);
  for (const forbidden of ['studentId', 'payloadJson', 'slots', 'selections', 'accessToken', 'password']) assert.equal(responseText.includes(forbidden), false, forbidden);
});

test('attendance follows an approved exchange course roster instead of the displayed teacher period', () => {
  const h = harness({
    now: '2026-08-31T03:00:00Z',
    studentTimetableRows: [{ payloadJson: JSON.stringify({
      student: { name: '교체수강생', grade: '3', className: '2', number: '4' },
      slots: { 화2: { subject: '기하', teacher: '테스트교사', classroom: '수학실' } },
    }) }],
    attendanceValues: [
      ['2026-08-31 (월)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', false, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      ['', '', '', 4, '교체수강생', '병결', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ],
  });
  h.rows.교환대강반영 = [{ id: 'exchange-course', kind: 'exchange', status: 'approved', requesterName: '다른교사', targetTeacherName: '테스트교사',
    originalTeacher: '다른교사', replacementTeacher: '테스트교사', originalDate: '2026-08-31', replacementDate: '2026-09-01',
    originalSlotIndex: 0, replacementSlotIndex: 8, originalClass: '301', originalSubject: '국어', replacementClass: '302', replacementSubject: '기하' }];
  const summaries = h.post(h.request()).data.attendanceSummaries;
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].period, 1);
  assert.equal(summaries[0].changeType, 'exchange');
  assert.deepEqual(summaries[0].entries, []);
  assert.equal(h.post(h.request({action:'getMobileAttendanceRoster',date:'2026-08-31',period:1})).data.entries[0].name, '교체수강생');
});

test('attendance moves with a pulled course and disappears from its original slot', () => {
  const h = harness({
    now: '2026-08-31T03:00:00Z',
    studentTimetableRows: [{ payloadJson: JSON.stringify({
      student: { name: '당김수강생', grade: '3', className: '3', number: '5' },
      slots: { 월2: { subject: '미적분', teacher: '테스트교사', classroom: '303' } },
    }) }],
    attendanceValues: [
      ['2026-08-31 (월)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      ['', '', '', '', '', '', 5, '당김수강생', '지각', '', '', '', '', '', '', '', '', '', '', '', ''],
    ],
  });
  h.rows.교환대강반영 = [];
  const pulled = [{ id: 'pulled-test', date: '2026-08-31', period: 3, classLabel: '3-3', subject: '미적분', teacherName: '테스트교사', originalTeacherName: '테스트교사', originalSlot: '월2', originalDate: '2026-08-31' }];
  const getTable=h.context.getTimetable_;h.context.getTimetable_=()=>({...getTable(),pulledLessons:pulled});
  const summaries = h.post(h.request({ attendancePulledLessons: [], attendanceContextVersion: 'pulled-test-v1' })).data.attendanceSummaries;
  assert.deepEqual(summaries.map(item => item.period), [3]);
  assert.equal(summaries[0].changeType, 'pulled');
  assert.deepEqual(summaries[0].entries, []);
  assert.equal(h.post(h.request({action:'getMobileAttendanceRoster',date:'2026-08-31',period:3})).data.entries[0].name, '당김수강생');
});

test('one failing source does not fail other data or cache the partial result', () => {
  const h = harness();
  h.failSources.add(h.constants.weekly);
  const result = h.post(h.request());
  assert.equal(result.ok, true);
  assert.equal(result.data.sourceStatus.weekly.state, 'unavailable');
  assert.equal(result.data.sourceStatus.weekly.errorCode, 'READ_FAILED');
  assert.equal(result.data.sourceStatus.meals.state, 'fresh');
  assert.equal(result.data.teacherTimetable.name, '테스트교사');
  assert.ok(result.data.events.some(event => event.source === 'creative'));
  assert.equal(h.cache.size, 0);
});

test('empty sources are empty, not unavailable', () => {
  const h = harness();
  h.rows.NEIS급식 = [];
  h.rows.시간표 = h.rows.시간표.filter(row => row.teacherName !== '테스트교사');
  const result = h.post(h.request());
  assert.equal(result.ok, true);
  assert.equal(result.data.sourceStatus.meals.state, 'empty');
  assert.equal(result.data.sourceStatus.timetable.state, 'empty');
  assert.equal(result.data.teacherTimetable, null);
  assert.equal(result.data.sourceStatus.meals.errorCode, undefined);
});

test('timetable view reads only three sources, keeps approvals, and isolates cache and revisions', () => {
  const h = harness();
  const full = h.post(h.request()).data;
  const reads = [];
  const load = h.context.mobileLoadSource_;
  h.context.mobileLoadSource_ = (...args) => { reads.push(args[1]); return load(...args); };
  const week = h.post(h.request({view:'timetable', ifRevision:full.revision})).data;
  assert.deepEqual(reads, ['timetable', 'changes', 'overrides']);
  for (const key of ['teacherTimetable','timetableChanges','timetableOverrides']) assert.deepEqual(week[key], full[key]);
  assert.notEqual(week.revision, full.revision);
  assert.equal(h.post(h.request({view:'timetable', ifRevision:week.revision})).data.notModified, true);
  assert.equal(h.post(h.request({view:'timetable', accessToken:'invalid'})).ok, false);
});

test('missing school master is unavailable and retried after recovery', () => {
  const h = harness();
  const rows = h.rows.시간표;
  h.rows.시간표 = [];
  const request = h.request({view:'timetable'});
  const failed = h.post(request).data;
  assert.equal(failed.sourceStatus.timetable.state, 'unavailable');
  h.rows.시간표 = rows;
  assert.equal(h.post(request).data.sourceStatus.timetable.state, 'fresh');
});

test('cache keys include version, viewer, range and Korea date; responses report cache mode', () => {
  const h = harness();
  assert.equal(h.post(h.request()).ok, true);
  const repeated = h.post(h.request()).data;
  Object.values(repeated.sourceStatus).forEach(status => assert.equal(status.mode, 'response-cache'));
  assert.match(h.cacheKeys[0], new RegExp(`^mobile:v${h.constants.version}:.*:20260830:2026-08-30:2026-09-12:`));
  h.advance(24 * 3600000);
  const nextDay = h.post(h.request()).data;
  assert.deepEqual(nextDay.todayMeals.map(meal => meal.date), ['2026-08-31']);
  assert.ok(h.cacheKeys.some(key => key.includes(':20260831:')));
});

test('cache read/write failure or corrupt cache never turns good data into API failure', () => {
  const h = harness();
  h.failCache(true, true);
  assert.equal(h.post(h.request()).ok, true);
  h.failCache(false, false);
  h.post(h.request());
  for (const key of h.cache.keys()) h.cache.set(key, '{invalid-cache');
  assert.equal(h.post(h.request()).ok, true);
});

test('invalid dates, reversed ranges and more than 22 days are rejected', () => {
  const h = harness();
  for (const range of [
    { fromDate: '2026-08-40' }, { fromDate: '2026-02-30' }, { toDate: '2026-13-01' },
    { fromDate: '2026-09-20', toDate: '2026-09-01' }, { toDate: '2026-09-30' },
  ]) assert.equal(h.post(h.request(range)).ok, false);
});

test('mobile operation weekday map exactly matches the desktop academic exceptions', () => {
  const h = harness();
  const desktop = fs.readFileSync(path.resolve(__dirname, '../src/services/specialTimetableDays.ts'), 'utf8');
  const days = [...desktop.matchAll(/date:\s*'([^']+)'[\s\S]*?sourceDayIndex:\s*(\d+)/g)];
  assert.equal(days.length, 4);
  for (const [, date, index] of days) assert.equal(h.context.mobileTimetableDayIndex_(date), Number(index));
  const keys = vm.runInContext('Object.keys(MOBILE_SPECIAL_TIMETABLE_DAY_INDEX)', h.context);
  assert.deepEqual(Array.from(keys).sort(), days.map(match => match[1]).sort());
  assert.equal(h.context.mobileTimetableDayIndex_('2026-10-14'), 2);
  assert.equal(h.context.mobileTimetableDayIndex_('2026-10-17'), -1);
});

test('Friday operation on Tuesday queries Friday students but the actual attendance date', () => {
  const h = harness({
    now: '2026-10-13T03:00:00Z',
    studentTimetableRows: [
      { payloadJson: JSON.stringify({ student: { name: '금요수강생', grade: '3', className: '1', number: '1' }, slots: { 금1: { subject: '국어', teacher: '테스트교사', classroom: '301' } } }) },
      { payloadJson: JSON.stringify({ student: { name: '화요수강생', grade: '3', className: '1', number: '2' }, slots: { 화1: { subject: '수학', teacher: '테스트교사', classroom: '302' } } }) },
    ],
    attendanceValues: [
      ['2026-10-13 (화)', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
      ['', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true, '', '', true],
      ['1반', '이름', '비고', '2반', '이름', '비고', '3반', '이름', '비고', '4반', '이름', '비고', '5반', '이름', '비고', '6반', '이름', '비고', '7반', '이름', '비고'],
      [1, '금요수강생', '지각'], [2, '화요수강생', '결석'],
    ],
  });
  h.rows.교환대강반영 = [];
  h.rows.일일시간표예외 = [];
  h.rows.시간표[0].slot8 = '302\n수학';
  h.rows.시간표[0].slot29 = '301\n국어';
  const result = h.post(h.request({ fromDate: '2026-10-12', toDate: '2026-10-23' }));
  assert.equal(result.ok, true);
  const summary = result.data.attendanceSummaries.find(item => item.period === 1);
  assert.deepEqual(summary.entries, []);
  assert.equal(summary.attendanceCount, 1);
  const detail = h.post({ action: 'getMobileAttendanceRoster', viewerName: '테스트교사', accessToken: h.existingToken, date: '2026-10-13', period: 1 });
  assert.equal(detail.ok, true);
  assert.equal(detail.data.date, '2026-10-13');
  assert.equal(detail.data.entries.length, 1);
  assert.equal(detail.data.entries[0].name, '금요수강생');
});




test('additional login identity can use mobile schedules without a staff roster entry', () => {
  const h = harness();
  const extraName = '추가로그인시험';
  const roster = JSON.stringify(h.rows.교원명렬);
  h.context.__additionalHash = digest(extraName);
  vm.runInContext('const STAFF_ADDITIONAL_LOGIN_NAME_HASHES = [__additionalHash];', h.context);
  const login = h.login({ viewerName: extraName });
  assert.equal(login.ok, true);
  assert.ok(Math.abs(Date.parse(login.data.expiresAt) - h.now() - 360 * 3600000) < 10000);
  assert.equal(h.login({ viewerName: extraName, password: 'synthetic-wrong-input' }).ok, false);
  assert.equal(h.login({ viewerName: '미등록추가이름' }).ok, false);
  const request = h.request({ viewerName: extraName, accessToken: login.data.accessToken });
  const bundle = h.post(request);
  assert.equal(bundle.ok, true);
  assert.equal(bundle.data.contractVersion, 3);
  assert.equal(bundle.data.teacherTimetable, null);
  assert.equal(bundle.data.committeeEvents.length, 0);
  assert.equal(JSON.stringify(h.rows.교원명렬), roster);
  assert.equal(h.post(h.request({ viewerName: '다른교사', accessToken: login.data.accessToken })).ok, false);
  assert.equal(h.post(h.request()).ok, true);
  vm.runInContext('STAFF_ADDITIONAL_LOGIN_NAME_HASHES.length = 0;', h.context);
  assert.equal(h.post(request).ok, false);
});

test('morning-only third-grade schedule uses existing mobile override contract and blocks afternoon attendance', () => {
  const h = harness();
  const before = h.context.mobileMorningOnlyOverrides_('2026-11-16', '2026-11-17');
  assert.equal(before.length, 0);
  const rules = h.context.mobileMorningOnlyOverrides_('2026-11-17', '2026-11-23');
  assert.equal(rules.length, 12);
  assert.ok(rules.every(rule => rule.active && rule.targetGrade === '3' && rule.action === 'clear' && [5, 6, 7].includes(rule.targetPeriod)));
  assert.ok(rules.every(rule => rule.date >= '2026-11-18' && rule.date !== '2026-11-21' && rule.date !== '2026-11-22'));
  for (const period of [5, 6, 7]) {
    assert.equal(h.context.mobileAttendanceContext_('테스트교사', '2026-11-23', period, [], [], []), null);
  }
  assert.ok(h.context.mobileAttendanceSourceSlot_('2026-11-17', 5, []));
  assert.ok(h.context.mobileAttendanceSourceSlot_('2026-11-23', 4, []));
  const bundle = h.post(h.request({ fromDate: '2026-11-17', toDate: '2026-11-23' }));
  assert.equal(bundle.ok, true);
  assert.equal(bundle.data.timetableOverrides.filter(rule => rule.id.startsWith('grade3-morning-only-')).length, 12);
  const mixed = { id: 'mixed', kind: 'exchange', originalDate: '2026-11-23', originalSlotIndex: 4, originalClass: '301', originalSubject: '국어', originalTeacher: '교사1', replacementDate: '2026-11-24', replacementSlotIndex: 0, replacementClass: '201', replacementSubject: '영어', replacementTeacher: '교사2' };
  const remaining = h.context.mobileMorningOnlyChanges_([mixed]);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].kind, 'substitution');
  assert.equal(remaining[0].originalClass, '201');
  assert.equal(remaining[0].originalDate, '2026-11-24');
  assert.equal(remaining[0].replacementTeacher, '교사1');
  assert.equal(mixed.kind, 'exchange');
});

console.log(`Mobile Apps Script contract: ${passed} tests passed. No live services or secrets used.`);

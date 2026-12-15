'use strict'

// Read-only source checks. Never execute a server entry point or print source,
// ScriptProperties, credentials, or an authenticated API response.
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const crypto = require('node:crypto')

// Exact canonical definitions reviewed for the v1.1.31 and v1.1.37 desktop/server releases.
// A later edit to one of these functions/constants must update this digest in a
// separately reviewed release instead of silently bypassing main comparison.
const APPROVED_RELEASE_FUNCTIONS = new Map([
  ['workTasks_', '68f5607401658871382f86adc3efd0b729f9d9083c26baf02cd2b19ee47cb71b'],
  ['workNoticeKey_', 'd663e7d124d15d6789b7f1a664ff620765b84e95dcb15bd60c69f55d3035f41f'],
  ['workCenter_', 'd785050f13e79319742f1d83414f6430b004c6eecc281d4d97da26cabe0a509e'],
  ['getSyncManifest_', 'ad3c4cf9d48e2ff3534f898def4cf1bfc64490abe06af34b652a4b647fc73b5d'],
  ['ensureSheets_', 'a641bb55fce9687b1dd47bd8820d3ca2551eff96d0c374bdc57bd25812a53de0'],
  ['ensureStaffChecklistSheets_', '9754956e3fd8fb24ad7620e73fd5e23e574f96821e3916334a3c3bd6cfae09f5'],
  ['ensureTimetableOverrideSheets_', '8772db8d7908e320ed082bfd56565c144d795d029931b38573f8e7e3d8a15cde'],
  ['ensureStaffAssignments2026_', '1dfcccdf90a8e39d636035c300265ee4442ca383bd69132370023a62266b5a56'],
  ['timetableOverrideRevision_', '503ad9030ecd87f0bc04e60311d39cb7ed8b4b7877f366788fd0ebd63ff876ed'],
  ['normalizeTimetableOverride_', '6fc55458b7791283ecac057ecf2d41de310abc65d90ed85e137a6fcb7b6336d8'],
  ['listTimetableOverrides_', 'f42eff01515259f79b2f7649c6072ab91da4571d9f067f22e05e7384a9b2d879'],
  ['validateTimetableOverride_', 'd3e9a25f46f40e25bf391864501265ec7cbd56178938ea2c3a134d40b3c19dfe'],
  ['appendTimetableOverrideHistory_', 'f6b7d80086075eac9d40ce2e89c9de5b46bfecd01662a4d070560e494a258be1'],
  ['saveTimetableOverride_', '41762f925cd071882c7275bb4704f69eaa109b013879caa183955b4cf824bbeb'],
  ['deactivateTimetableOverride_', 'd77722eec5b153b9ed0f1706e71fedad163bf03bc7b8fbefbce5caff0a422fa9'],
  ['getStaffRoster_', 'a9ced411c7a426b4c082e26c5adca69552b5e2a3c40a7a0112bf3dea98afadcb'],
  ['replaceStaffRoster_', '13ef8adf7bbeeebd81a1e04fb0b61dc2ceb9221f5aa59a22dc2826e5361884a7'],
  ['compareStaffMembers_', '4fbaf01726c660c252346f77f1d4dfdcea50cd743543666a8eeb3d5ff7798b92'],
  ['migrateStaffRosterFileOrder1_1_37_', [
    'dc927ddb15cd84af5db967cf49639c804f28a5848792c6beb8e495a80edf48a0',
    'c2fa5b44ab23d1e9d5ff0ed1ea31f9a0150a16185c8421b27931f816ec394780',
  ]],
  ['migrateStaffRoster1_1_31_', '96e6cb0b402ea42935a1b7f103202c81d70d249843c92ee48d0e7de28603f4ff'],
  ['listStaffChecklists_', 'df440585cd2a49f60930b88fe03adab9ece289b33e29701aca3664155bc19447'],
  ['addStaffChecklist_', 'c4792bf0fcc2177a36578c266782b6b2438ff76db4603a3e102063972eae3f95'],
  ['updateStaffChecklist_', '106b5908781794bd204aecde427417376f66b1094f3271477708877019cfb9f3'],
  ['migrateStaffName1_1_30_', '88d49fc9ec576eaba90238b85c25d6beb242561cd39acad0bad4bdd22bed05c6'],
])
const APPROVED_RELEASE_CONSTANTS = new Map([
  ['STAFF_ROSTER_FILE_ORDER_1_1_37_KEY', '200f7799f6423132f87081c774ca96da8f32077b94e0a3d559496c2bd5defb1a'],
  ['STAFF_ROSTER_FILE_ORDER_20261008', '6c5595bf4667ee1dbd3135bd49b9ea0fa8ee7cdbf15a43413f941c98d5fd0103'],
  ['STAFF_NAME_MIGRATION_1_1_30_KEY', 'f12ca58e4a42dbe9223711be35c2062c4efbf37b1f65e52526c1de94fccbbbb9'],
  ['STAFF_ASSIGNMENTS_2026', '101fd74efd0bbbb3f66492b30a105dcd6ae841774cdf8a703d6e5257b47b157d'],
  ['TIMETABLE_OVERRIDES_SHEET', '8effda14c7665cfa3b3a8c8658f16412e953d724ed01f13e1eb4705be46f69a0'],
  ['TIMETABLE_OVERRIDE_HISTORY_SHEET', '6cc0bec73e3a7756e4d6543fd8100119001c9aefc1d6be4eb107a179afd0e1ff'],
  ['STAFF_ROSTER_MIGRATION_1_1_31_KEY', '1763f436a1ad1161c9954fc6aacb2438a1cd6a27c738408f6ac7008684d30804'],
  ['TIMETABLE_OVERRIDE_SEED_KEY', '5ffc2cb372e23e04f63fa30a615dc5c18eba5709f9b5ff04568965b228a93fdc'],
  ['INITIAL_TIMETABLE_OVERRIDES_1_1_31', 'f9d06ec65d916e28063b86bbeb8ca2ce0d0e87dd5f849b5d0bc9aefe4edf7b1e'],
  ['OFFICIAL_NON_TEACHING_STAFF_2026', '591eb9819aaf8941fb807477065080c9feb9fa1949f0908ec5a5a599ce95c479'],
  ['GET_READ_ACTIONS', 'cc5278385fc98c92d928b8b2d34e214773d53423870749e6ffaef400f982c8ea'],
])
function sha256(value) { return crypto.createHash('sha256').update(String(value || '')).digest('hex') }
function isApprovedReleaseDefinition(info, name, kind) {
  const approved = kind === 'function' ? APPROVED_RELEASE_FUNCTIONS : APPROVED_RELEASE_CONSTANTS
  const definitions = kind === 'function' ? info.functionDefinitions : info.constantDefinitions
  return [].concat(approved.get(name) || []).includes(sha256(definitions.get(name)))
}

function blocked(message) { throw new Error(`Deployment blocked: ${message}`) }
const sourcePrinter = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed })
function canonicalNode(node, ast) { return sourcePrinter.printNode(ts.EmitHint.Unspecified, node, ast).trim() }
// Integration changes may add mobile helpers, revise routing, and merge notices.
// Everything else must preserve the desktop definition approved in origin/main.
function isIntegrationFunction(name) { return name.startsWith('mobile') || name.startsWith('executive') || ['doGet', 'doPost', 'getMobileScheduleBundle_', 'getMobileAttendanceRoster_', 'getWidgetAttendanceSummaries_'].includes(name) }
function isIntegrationConstant(name) { return name.startsWith('MOBILE_') || name.startsWith('EXECUTIVE_') || name === 'RELEASE_NOTES' }
function literal(node) {
  if (!node) return undefined
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (node.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal)
  if (ts.isObjectLiteralExpression(node)) return Object.fromEntries(node.properties.map(property => {
    if (!ts.isPropertyAssignment(property)) blocked('non-literal release notice')
    return [property.name.text, literal(property.initializer)]
  }))
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'join') {
    const values = literal(node.expression.expression)
    if (Array.isArray(values)) return values.join(literal(node.arguments[0]))
  }
  return undefined
}
function inspectSource(source, label) {
  if (typeof source !== 'string' || !source.trim()) blocked(`${label}: Code.gs missing`)
  try { new vm.Script(source, { filename: 'Code.gs' }) } catch { blocked(`${label}: Code.gs syntax check failed`) }
  const ast = ts.createSourceFile('Code.gs', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const functions = new Map()
  const functionDefinitions = new Map()
  const duplicateFunctions = new Set()
  const constants = new Map()
  const constantDefinitions = new Map()
  const actions = new Set()
  for (const node of ast.statements) {
    if (ts.isFunctionDeclaration(node) && node.name) {
      if (functions.has(node.name.text)) duplicateFunctions.add(node.name.text)
      functions.set(node.name.text, node.getText(ast))
      functionDefinitions.set(node.name.text, canonicalNode(node, ast))
    } else if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          const value = literal(declaration.initializer)
          if (value === undefined) blocked(`${label}: executable top-level initializer is not allowed`)
          constants.set(declaration.name.text, value)
          constantDefinitions.set(declaration.name.text, JSON.stringify({
            declarationKind: node.declarationList.flags & ts.NodeFlags.BlockScoped,
            value,
            source: canonicalNode(declaration, ast)
          }))
        }
      }
    } else if (!ts.isEmptyStatement(node)) blocked(`${label}: executable top-level statement is not allowed`)
  }
  function walk(node) {
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind)) {
      if (ts.isIdentifier(node.left) && node.left.text === 'action' && ts.isStringLiteralLike(node.right)) actions.add(node.right.text)
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text
      if (method === 'deleteAllProperties') blocked(`${label}: blanket ScriptProperties deletion is forbidden`)
      if (method === 'setProperties' && literal(node.arguments[1]) === true) blocked(`${label}: ScriptProperties replacement is forbidden`)
      if (method === 'deleteProperty' && /MOBILE_SHARED_PASSWORD|MOBILE_SESSION_PROPERTY_PREFIX/.test(node.arguments[0]?.getText(ast) || '')) blocked(`${label}: protected mobile property deletion is forbidden`)
    }
    ts.forEachChild(node, walk)
  }
  walk(ast)
  const notes = constants.get('RELEASE_NOTES')
  if (!Array.isArray(notes) || !notes.length) blocked(`${label}: literal RELEASE_NOTES are required`)
  return { source, functions, functionDefinitions, duplicateFunctions, constants, constantDefinitions, actions, notes, serviceVersion: constants.get('MOBILE_SERVICE_VERSION') }
}
function requireFunction(info, name) {
  const value = info.functions.get(name)
  if (!value) blocked(`required function missing: ${name}`)
  return value
}
function assertSessionPreservation(info) {
  // Synthetic properties only: no real password or live session is read.
  const prefix = info.constants.get('MOBILE_SESSION_PROPERTY_PREFIX')
  const passwordKey = info.constants.get('MOBILE_SHARED_PASSWORD_HASH_PROPERTY')
  const now = Date.now()
  const activeValue = JSON.stringify({ viewerName: 'guard-viewer', expiresAt: now + 3600000 })
  const properties = new Map([[passwordKey, 'guard-hash'], [prefix + 'active', activeValue], [prefix + 'expired', JSON.stringify({ expiresAt: now - 1 })], ['unrelated', 'keep']])
  const api = {
    getProperties: () => Object.fromEntries(properties),
    getProperty: key => properties.get(key) || null,
    setProperty: (key, value) => { properties.set(key, value); return api },
    deleteProperty: key => { properties.delete(key); return api },
    deleteAllProperties: () => blocked('session initialization deleted all properties'),
    setProperties: () => blocked('session initialization replaced properties')
  }
  const sandbox = { PropertiesService: { getScriptProperties: () => api }, Utilities: { getUuid: () => 'guard-session' }, sha256_: sha256, mobileSharedPasswordHash_: () => properties.get(passwordKey) }
  const versionHelper = info.functions.has('mobileSessionAuthVersion_') ? requireFunction(info, 'mobileSessionAuthVersion_') : ''
  const code = `const MOBILE_SESSION_PROPERTY_PREFIX=${JSON.stringify(prefix)}; const MOBILE_SESSION_HOURS=360;\n${versionHelper}\n${requireFunction(info, 'mobileCreateSession_')}\nmobileCreateSession_('guard-viewer');`
  let result
  try { result = vm.runInNewContext(code, sandbox, { timeout: 1000 }) } catch { blocked('360-hour session lifecycle check failed') }
  if (properties.get(passwordKey) !== 'guard-hash' || properties.get(prefix + 'active') !== activeValue || properties.get('unrelated') !== 'keep') blocked('session creation removed existing credentials or active sessions')
  const hours = (Date.parse(result?.expiresAt) - now) / 3600000
  if (!result?.verified || !result?.accessToken || hours < 359.99 || hours > 360.01) blocked('session lifetime must remain 360 hours')
}
function validateContract(info) {
  for (const name of info.duplicateFunctions) if (isIntegrationFunction(name)) blocked(`duplicate mobile/widget entry point: ${name}`)
  if (!Number.isInteger(info.serviceVersion) || info.serviceVersion < 51) blocked('MOBILE_SERVICE_VERSION must include on-demand attendance rosters (51 or newer)')
  if (info.constants.get('MOBILE_SESSION_HOURS') !== 360) blocked('MOBILE_SESSION_HOURS must remain 360')
  if (info.constants.get('EXECUTIVE_SESSION_HOURS') !== 360) blocked('EXECUTIVE_SESSION_HOURS must remain 360')
  if (info.constants.get('MOBILE_SHARED_PASSWORD_HASH_PROPERTY') !== 'UNG_MOBILE_SHARED_PASSWORD_HASH' || info.constants.get('MOBILE_SESSION_PROPERTY_PREFIX') !== 'UNG_MOBILE_SESSION_') blocked('existing mobile credential property names must be preserved')
  for (const name of ['verifyMobileViewer', 'getMobileScheduleBundle', 'getMobileAttendanceRoster', 'getWidgetAttendanceSummaries']) if (!info.actions.has(name)) blocked(`mobile/widget action missing: ${name}`)
  for (const name of ['verifyExecutive', 'getExecutiveScheduleBundle', 'changeExecutivePassword', 'resetExecutivePassword']) if (!info.actions.has(name)) blocked(`executive action missing: ${name}`)
  for (const name of ['getTimetableOverrides', 'saveTimetableOverride', 'deactivateTimetableOverride']) if (!info.actions.has(name)) blocked(`daily timetable override action missing: ${name}`)
  const post = requireFunction(info, 'doPost')
  if (!/mobileAssertViewer_/.test(post) || !/mobileSharedPasswordHash_/.test(post) || !/mobileCreateSession_/.test(post)) blocked('name/password login route is incomplete')
  if (post.indexOf("action === 'getMobileScheduleBundle'") > post.indexOf('ensureSheets_(') && post.includes('ensureSheets_(')) blocked('mobile action must precede full desktop sheet initialization')
  const bundle = requireFunction(info, 'getMobileScheduleBundle_')
  if (!/mobileAssertAccess_\s*\(\s*body\s*\)/.test(bundle)) blocked('mobile bundle must require its existing login session')
  if (!/contractVersion\s*:\s*3\b/.test(bundle) || !/sourceStatus\s*:\s*sourceStatus/.test(bundle)) blocked('contractVersion 3/sourceStatus response missing')
  for (const key of ['weekly', 'creative', 'gateDuty', 'mealDuty', 'timetable', 'committee', 'changes', 'overrides', 'meals', 'attendance']) {
    if (!new RegExp(`mobileLoadSource_\\(sourceStatus,\\s*['"]${key}['"]`).test(bundle)) blocked(`independent sourceStatus loader missing: ${key}`)
  }
  if (!/timetableOverrides\s*:\s*timetableOverrides/.test(bundle)) blocked('daily timetable override response missing')
  if (!/attendanceSummaries\s*:\s*attendanceSummaries/.test(bundle)) blocked('course-enrollment attendance response missing')
  if (!/meals\s*:\s*meals/.test(bundle) || !/todayMeals\s*:\s*todayMeals/.test(bundle) || !/mobileSharedMealsInRange_\([^;\n]*fromDate[^;\n]*toDate/.test(bundle)) blocked('range meals/legacy todayMeals contract missing')
  if (!/todayKey/.test(bundle) || !/cacheKey[^\n]*todayKey/.test(bundle)) blocked('mobile cache key must include the Korea date')
  if (!/attendanceContextVersion/.test(bundle) || !/cacheKey[^\n]*attendanceContextVersion/.test(bundle)) blocked('mobile cache key must include changed-course attendance context')
  const attendanceRoster = requireFunction(info, 'getMobileAttendanceRoster_')
  if (!/mobileAssertAccess_\s*\(\s*body\s*\)/.test(attendanceRoster)) blocked('attendance roster must require the existing mobile login session')
  if (!/mobileAttendanceStudentsForSlot_/.test(attendanceRoster) || !/entries\s*:\s*entries/.test(attendanceRoster)) blocked('attendance roster must use the course-enrollment matcher and return its minimal entries')
  if (!/CacheService\.getScriptCache\(\)\.put\([^;]*300\)/.test(attendanceRoster)) blocked('attendance roster cache must be limited to five minutes')
  if (/studentId\s*:|payloadJson\s*:|slots\s*:|selections\s*:/.test(attendanceRoster)) blocked('attendance roster exposes a full student record')
  const widgetAttendance = requireFunction(info, 'getWidgetAttendanceSummaries_')
  if (!/mobileAssertViewer_\s*\(\s*body\.viewerName\s*\)/.test(widgetAttendance) || !/mobileAttendanceSummaries_/.test(widgetAttendance)) blocked('desktop widget attendance route must validate the viewer and reuse the course-enrollment matcher')
  if (!/CacheService\.getScriptCache\(\)\.put\([^;]*300\)/.test(widgetAttendance)) blocked('desktop widget attendance must retain the five-minute server cache')
  const load = requireFunction(info, 'mobileLoadSource_')
  for (const state of ['fresh', 'empty', 'unavailable']) if (!load.includes(`'${state}'`)) blocked(`sourceStatus state missing: ${state}`)
  const meals = requireFunction(info, 'mobileSharedMealsInRange_')
  if (!/readObjects_\(NEIS_MEALS_SHEET\)/.test(meals) || !/dateKey\s*>=\s*fromKey/.test(meals) || !/dateKey\s*<=\s*toKey/.test(meals)) blocked('shared NEIS meal date range filtering missing')
  const attendance = requireFunction(info, 'mobileAttendanceSummaries_')
  const attendanceStudents = requireFunction(info, 'mobileAttendanceStudentsForSlot_')
  const attendanceSummary = requireFunction(info, 'mobileAttendanceSummaryForSlot_')
  if (!/readObjects_\(STUDENT_TIMETABLE_SHEET\)/.test(attendanceStudents)) blocked('attendance must be matched server-side from the actual course timetable')
  const attendanceContext = requireFunction(info, 'mobileAttendanceContext_')
  for (const marker of ["'pulled'", "'exchange'", "'substitution'"]) if (!attendanceContext.includes(marker)) blocked(`changed-course attendance marker missing: ${marker}`)
  if (!/rosterBasis\s*:\s*['"]course-enrollment['"]/.test(attendanceSummary) || !/entries\s*:\s*entries/.test(attendanceSummary)) blocked('attendance response must document the course-enrollment basis and return only filtered entries')
  if (/studentId\s*:|payloadJson\s*:|slots\s*:|selections\s*:/.test(attendanceSummary)) blocked('attendance response exposes a full student record')
  for (const [name, body] of info.functions) {
    if (!name.startsWith('mobile') && name !== 'getMobileScheduleBundle_' && name !== 'getMobileAttendanceRoster_' && name !== 'getWidgetAttendanceSummaries_') continue
    if (/UrlFetchApp|open\.neis\.go\.kr|NEIS_SCHEDULE_SHEET|NEIS_CLASS_TIMETABLE_SHEET|getStudentRoster_|getStudentTimetable_|getNeisSnapshot_/.test(body)) blocked(`forbidden mobile data/API dependency in ${name}`)
  }
  if (/\b(?:studentRoster|studentTimetable|studentTimetables|neisSchedule|neisClassTimetable|classTimetable|students)\s*:/.test(bundle)) blocked('forbidden student/NEIS field in mobile response')
  for (const key of ['v1.1.24', 'v1.1.25']) if (!info.notes.some(note => note.key === key)) blocked(`desktop release note missing: ${key}`)
  assertSessionPreservation(info)
}
function compareDesktopDefinitions(local, baseline, label, main) {
  for (const name of baseline.functions.keys()) {
    if (isIntegrationFunction(name)) continue
    const authority = main?.functionDefinitions.has(name) ? main : baseline
    if (local.functionDefinitions.get(name) !== authority.functionDefinitions.get(name)
      && !isApprovedReleaseDefinition(local, name, 'function')) blocked(`${label}: protected desktop function changed: ${name}`)
  }
  for (const name of baseline.constants.keys()) {
    if (isIntegrationConstant(name)) continue
    if (!local.constants.has(name)) blocked(`${label}: protected desktop constant removed: ${name}`)
    const authority = main?.constantDefinitions.has(name) ? main : baseline
    if (local.constantDefinitions.get(name) !== authority.constantDefinitions.get(name)
      && !isApprovedReleaseDefinition(local, name, 'constant')) blocked(`${label}: protected desktop constant changed: ${name}`)
  }
}
function compareBaseline(local, baselineSource, label, deployed, main = null) {
  const baseline = inspectSource(baselineSource, label)
  for (const name of baseline.functions.keys()) if (!local.functions.has(name)) blocked(`${label}: existing desktop/mobile function removed: ${name}`)
  for (const action of baseline.actions) if (!local.actions.has(action)) blocked(`${label}: existing action removed: ${action}`)
  compareDesktopDefinitions(local, baseline, label, main)
  for (const note of baseline.notes) {
    const matching = local.notes.filter(candidate => candidate.key === note.key)
    if (!matching.length) blocked(`${label}: release note removed: ${note.key}`)
    const combinedBody = matching.map(candidate => candidate.body).join('\n')
    for (const line of String(note.body || '').split('\n').filter(Boolean)) if (!combinedBody.includes(line)) blocked(`${label}: release note content removed: ${note.key}`)
  }
  if (Number.isInteger(baseline.serviceVersion)) {
    if (local.serviceVersion < baseline.serviceVersion) blocked(`${label}: mobile service version downgrade`)
    if (deployed && local.serviceVersion === baseline.serviceVersion && local.source.replace(/\r\n/g, '\n').trimEnd() !== baseline.source.replace(/\r\n/g, '\n').trimEnd()) blocked(`${label}: changed deployed code requires a newer MOBILE_SERVICE_VERSION`)
    for (const key of ['MOBILE_SESSION_HOURS', 'MOBILE_SHARED_PASSWORD_HASH_PROPERTY', 'MOBILE_SESSION_PROPERTY_PREFIX']) if (local.constants.get(key) !== baseline.constants.get(key) &&
      !(key === 'MOBILE_SESSION_HOURS' && baseline.serviceVersion <= 100 && baseline.constants.get(key) === 72 && local.serviceVersion >= 101 && local.constants.get(key) === 360)) blocked(`${label}: protected login constant changed: ${key}`)
  }
}
function validate(input) {
  const local = inspectSource(input.localSource, 'local')
  validateContract(local)
  const baselines = input.baselines || []
  const mainBaselines = baselines.filter(baseline => baseline.role === 'origin-main' || baseline.label === 'origin/main')
  if (mainBaselines.length > 1) blocked('ambiguous origin/main source baseline')
  const main = mainBaselines.length ? inspectSource(mainBaselines[0].source, 'origin/main') : null
  for (const baseline of baselines) compareBaseline(local, baseline.source, baseline.label || 'baseline', baseline.deployed === true, main)
  if (main) {
    // Three-way policy: main is authoritative for existing desktop definitions;
    // remote-only definitions must be kept unchanged, never silently discarded.
    // A new local desktop definition not found in either source needs main review.
    const knownFunctions = new Set()
    const knownConstants = new Set()
    for (const baseline of baselines) {
      const info = inspectSource(baseline.source, baseline.label || 'baseline')
      for (const name of info.functions.keys()) knownFunctions.add(name)
      for (const name of info.constants.keys()) knownConstants.add(name)
    }
    for (const name of local.functions.keys()) if (!isIntegrationFunction(name) && !knownFunctions.has(name)
      && !isApprovedReleaseDefinition(local, name, 'function')) blocked(`unreviewed desktop function added outside origin/main: ${name}`)
    for (const name of local.constants.keys()) if (!isIntegrationConstant(name) && !knownConstants.has(name)
      && !isApprovedReleaseDefinition(local, name, 'constant')) blocked(`unreviewed desktop constant added outside origin/main: ${name}`)
  }
  return { ok: true, serviceVersion: local.serviceVersion, functions: local.functions.size, actions: local.actions.size, releaseNotes: local.notes.length, baselineCount: baselines.length, desktopBodyProtection: Boolean(main) }
}
module.exports = { inspectSource, validate, compareBaseline, validateContract, compareDesktopDefinitions }
if (require.main === module) {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''))
    process.stdout.write(JSON.stringify(validate(input)))
  } catch (error) {
    // Only our explicit, source-free messages may reach logs.
    process.stderr.write(error?.message?.startsWith('Deployment blocked:') ? error.message : 'Deployment blocked: source validation failed')
    process.exitCode = 1
  }
}

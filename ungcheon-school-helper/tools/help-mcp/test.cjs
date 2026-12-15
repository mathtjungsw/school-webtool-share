const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { spawnSync } = require('node:child_process')
const { guides, bells } = require('./catalog.cjs')
const { connect, makeBridge, route } = require('./client.cjs')
const { launch } = require('./config.cjs')
const { search } = require('./help.cjs')
test('PC와 모바일의 공개 도움말 원본 일치', () => {
  assert.deepEqual(require('../../src/workCenter/guides.json'),{guides,bells})
})

test('8 · MCP 시작, 허용한 읽기 전용 도구만 공개', async (t) => {
  const client = await connect()
  t.after(() => client.close())
  assert.equal(client.getServerVersion().name, 'ungcheon-public-help')
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map((t) => t.name).sort(), ['get_bell_schedule', 'get_guide', 'search_help'])
  assert.ok(!client.getServerCapabilities().resources && !client.getServerCapabilities().prompts)
  for (const tool of tools) {
    assert.equal(tool.inputSchema.additionalProperties, false)
    assert.equal(tool.annotations.readOnlyHint, true)
    assert.equal(tool.annotations.openWorldHint, false)
    assert.equal(tool.annotations.destructiveHint, false)
  }
})
test('8 · 공개 사용법 전체 조회 및 한국어 검색, PC와 모바일 구분', async (t) => {
  const client = await connect()
  t.after(() => client.close())
  const call = (name, args) => client.callTool({ name, arguments: args })
  const list = (await call('search_help', {})).structuredContent.matches
  assert.equal(new Set(list.map((row) => row.id)).size, 16)
  for (const summary of list) {
    const response = await call('get_guide', { id: summary.id })
    assert.ok(!response.isError)
    const { steps, ...info } = response.structuredContent
    assert.deepEqual(info, summary)
    assert.ok(steps.length >= 2)
    assert.ok(search(summary.title).some((m) => m.id === summary.id))
    assert.doesNotMatch(
      JSON.stringify(response),
      /@|https?:|file:|[A-Za-z]:\\|Bearer |password|api[_-]?key|school\.example|attendanceId/i,
    )
  }
  for (const [query, expected] of [
    ['수업 교환은 어떻게 하나요?', 'swap'],
    ['나이스 성적 파일 받는 방법', 'split'],
    ['위젯 업데이트', 'widget'],
    ['이수증', 'certificate'],
    ['미전송', 'closing'],
    ['공동공강', 'free-time'],
    ['업무알리미', 'notice'],
    ['추정분할점수', 'split'],
  ]) {
    const data = (await call('search_help', { query })).structuredContent
    assert.equal(data.matches[0]?.id, expected, query)
  }
  assert.equal(list.find((g) => g.id === 'work').scope, 'PC·모바일')
  assert.equal(list.find((g) => g.id === 'swap').scope, 'PC')
})
test('8 · 잘못된 경로·계정 인수와 미지원 작업 거부, 민감 검색어 반사 방지', async (t) => {
  const client = await connect()
  t.after(() => client.close())
  for (const [name, args] of [
    ['get_guide', { id: '../service.cjs' }],
    ['get_guide', { id: 'unknown' }],
    ['get_guide', { id: 'swap', student: 'demo' }],
    ['search_help', { query: 'x'.repeat(81) }],
    ['get_bell_schedule', { date: '2027-03-02' }],
    ['get_bell_schedule', { period: 9 }],
    ['get_bell_schedule', { period: -1 }],
    ['get_bell_schedule', { period: 1.5 }],
    ['search_help', { query: '', url: 'demo' }],
    ['taskSave', {}],
    ['work', {}],
    ['read_file', {}],
  ]) {
    const result = await client.callTool({ name, arguments: args })
    assert.equal(result.isError, true, name)
    assert.equal(result.structuredContent, undefined)
  }
  for (const query of [
    '성적 조회 12345',
    '공지 demo@school.example',
    '../service.cjs',
    '출결 비고 조회',
    '모르는검색어',
  ]) {
    const result = await client.callTool({ name: 'search_help', arguments: { query } })
    assert.deepEqual(result.structuredContent.matches, [])
    assert.ok(!JSON.stringify(result).includes(query))
  }
})
test('8 · 기본 교시·점심시간·전체 목록과 실제 교시표 소스 대조', async (t) => {
  const client = await connect()
  t.after(() => client.close())
  const get = async (args) =>
    (await client.callTool({ name: 'get_bell_schedule', arguments: args })).structuredContent
  assert.deepEqual((await get({})).rows, bells)
  assert.equal((await get({ period: 0 })).rows[0].label, '점심시간')
  assert.equal((await get({ period: 5 })).rows[0].start, '13:30')
  assert.match((await get({})).note, /실제 수업은 반영하지 않습니다/)
  const path = join(__dirname, '../../src/services/ungcheonSchedule.ts')
  const schedule = require(path)
  const expected = schedule.UNGCHEON_PERIOD_PLAN.map(({ period, start, end }) => ({
    label: period + '교시',
    start,
    end,
  }))
  const { after, start, end } = schedule.UNGCHEON_LUNCH
  expected.splice(after, 0, { label: '점심시간', start, end })
  assert.deepEqual(bells, expected)
  const registry = readFileSync(join(__dirname, '../../src/config/navigationRegistry.ts'), 'utf8')
  for (const g of guides) assert.ok(registry.includes("id: '" + g.page + "'"), g.page)
})
test('8 · 브라우저 요청 허용 목록과 동시 연결, 종료 후 재연결', async (t) => {
  const bridge = makeBridge()
  t.after(() => bridge.close())
  for (const input of [
    { view: 'index', query: 'secret' },
    { view: 'work' },
    { guide: '../school.cjs' },
    null,
    { guide: 'swap', token: 'demo' },
  ]) {
    assert.equal(route(input), null)
    await assert.rejects(bridge.query(input), { status: 400 })
  }
  const [a, b] = await Promise.all([bridge.query({ guide: 'closing' }), bridge.query({ view: 'bells' })])
  assert.equal(a.id, 'closing')
  assert.equal(b.rows.length, 9)
  await bridge.close()
  assert.equal((await bridge.query({ view: 'index' })).matches.length, 16)
})
test('8 · 실행 설정은 도움말 폴더만 읽고 쓰기와 추가 프로세스 생성을 차단', () => {
  const args = launch.args.slice(0, -1)
  const probe = spawnSync(
    launch.command,
    [
      ...args,
      '-e',
      "console.log(JSON.stringify([process.permission.has('fs.read',process.argv[1]),process.permission.has('fs.read',process.argv[2]),process.permission.has('fs.write'),process.permission.has('child')]))",
      join(__dirname, 'catalog.cjs'),
      join(__dirname, '../service.cjs'),
    ],
    { encoding: 'utf8' },
  )
  assert.equal(probe.status, 0)
  assert.deepEqual(JSON.parse(probe.stdout), [true, false, false, false])
})

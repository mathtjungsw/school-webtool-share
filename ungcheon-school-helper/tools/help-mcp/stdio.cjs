const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js')
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js')
const { z } = require('zod')
const { search, lookup, timetable } = require('./help.cjs')
const { version } = require('./package.json')
const server = new McpServer(
  { name: 'ungcheon-public-help', version },
  {
    instructions:
      '웅천고 업무도우미의 공개 사용법과 기본 일과표 전용입니다. 개인 정보, 명렬, 개별 일정, 성적, 학생부, 업무 내용, 로그인 정보, 파일 경로를 인수로 보내지 마세요. 사용법은 적용 화면을 명시하세요.',
  },
)
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const text = z.string()
const item = { id: text, title: text, menu: text, scope: text }
function reply(structuredContent, body) {
  return { content: [{ type: 'text', text: body }], structuredContent }
}
server.registerTool(
  'search_help',
  {
    title: '웅천고 사용법 검색',
    description:
      '일반적인 기능 이름이나 사용법을 짧게 검색합니다. 인수를 생략하면 전체 공개 안내 목록을 반환합니다. 이름, 학번, 실제 학교 자료를 넣지 마세요.',
    inputSchema: z.object({ query: z.string().trim().min(1).max(80).optional() }).strict(),
    outputSchema: { matches: z.array(z.object(item)) },
    annotations,
  },
  ({ query }) => {
    const matches = search(query)
    return reply(
      { matches },
      matches.map((m) => '[' + m.scope + '] ' + m.title + ' · ' + m.menu + ' (' + m.id + ')').join('\n') ||
        '일치하는 공개 안내가 없습니다. 개인 정보 없이 기능 이름만 검색하세요.',
    )
  },
)
server.registerTool(
  'get_guide',
  {
    title: '단계별 사용법',
    description:
      'search_help 결과의 id 하나로 메뉴 위치와 단계별 사용법을 반환합니다. 앱을 조작하지 않습니다.',
    inputSchema: z.object({ id: z.string().regex(/^[a-z-]{1,32}$/) }).strict(),
    outputSchema: { ...item, steps: z.array(text) },
    annotations,
  },
  ({ id }) => {
    const guide = lookup(id)
    if (!guide)
      return {
        isError: true,
        content: [
          { type: 'text', text: '등록된 공개 안내가 아닙니다. search_help에서 안내 번호를 선택하세요.' },
        ],
      }
    return reply(
      guide,
      [
        '[' + guide.scope + '] ' + guide.title,
        guide.menu,
        ...guide.steps.map((s, i) => i + 1 + '. ' + s),
      ].join('\n'),
    )
  },
)
server.registerTool(
  'get_bell_schedule',
  {
    title: '기본 교시 시간표',
    description:
      '웅천고 기본 일과표를 조회합니다. 1~8은 교시, 0은 점심시간입니다. 생략하면 전체를 반환합니다. 실제 수업이나 특정일의 변경 사항은 조회할 수 없습니다.',
    inputSchema: z.object({ period: z.number().int().min(0).max(8).optional() }).strict(),
    outputSchema: { note: text, rows: z.array(z.object({ label: text, start: text, end: text })) },
    annotations,
  },
  ({ period }) => {
    const result = timetable(period)
    return reply(
      result,
      [result.note, ...result.rows.map((r) => r.label + ' ' + r.start + '–' + r.end)].join('\n'),
    )
  },
)
server.connect(new StdioServerTransport()).catch(() => {
  process.stderr.write('도움말 MCP를 시작할 수 없습니다.\n')
  process.exitCode = 1
})

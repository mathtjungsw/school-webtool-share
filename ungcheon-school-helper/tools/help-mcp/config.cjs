const path = require('node:path')
const launch = {
  command: process.execPath,
  args: ['--permission', '--allow-fs-read=' + __dirname, path.join(__dirname, 'stdio.cjs')],
}
module.exports = { launch }
if (require.main === module) {
  const fs = require('node:fs')
  const dir = path.resolve(__dirname, '../.local')
  fs.mkdirSync(dir, { recursive: true })
  const toml = [
    '[mcp_servers.ungcheon_help]',
    'command = ' + JSON.stringify(launch.command),
    'args = ' + JSON.stringify(launch.args),
    '',
  ].join('\n')
  fs.writeFileSync(path.join(dir, 'ungcheon-help.toml'), toml, 'utf8')
  fs.writeFileSync(
    path.join(dir, 'ungcheon-help.json'),
    JSON.stringify({ mcpServers: { ungcheon_help: launch } }, null, 2) + '\n',
    'utf8',
  )
  console.log('로컬 설정 예시 생성 완료 · 실제 클라이언트 설정은 변경하지 않습니다.')
}

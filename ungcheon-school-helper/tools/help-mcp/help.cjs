const { guides, bells } = require('./catalog.cjs')
const compact = (s) => s.toLowerCase().replace(/[^a-z0-9가-힣]/g, '')
const index = guides.map(({ id, scope, title, menu, keywords }) => ({
  summary: { id, scope, title, menu },
  words: [...new Set([title, menu, ...keywords].map(compact))],
}))
const scheduleNote =
  '기본 일과표 기준입니다. 날짜별 변경, 단축수업 및 교사·학급별 실제 수업은 반영하지 않습니다.'
const privatePattern =
  /@|https?:|[\\/:]|\d{4}|(?:학번|전화번호|비밀번호|인증키|주민번호|연락처|원본자료|생년월일|개인정보|명단조회|명렬조회|비고조회|성적조회|학생명|교사명|토큰|apikey|password)/iu
function search(query) {
  if (query === undefined) return index.map((x) => x.summary)
  const phrase = compact(query)
  if (!phrase || privatePattern.test(query) || privatePattern.test(phrase)) return []
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9가-힣]+/)
    .map((word) =>
      word.replace(
        /(하는법|어떻게|하려면|어디서|하는|에서|받는|할까|방법|알려줘|하는지|은|는|를|을|가|이)$/,
        '',
      ),
    )
    .filter((s) => s.length >= 2)
  const ranked = index
    .map(({ summary, words }) => {
      let score = 0
      for (const word of words) {
        if (word === phrase) score = Math.max(score, 100 + word.length)
        else if (phrase.includes(word)) score = Math.max(score, 20 + word.length * 3)
        else if (word.includes(phrase)) score = Math.max(score, 12)
      }
      for (const token of new Set(tokens)) {
        if (words.some((w) => w.includes(token))) score += 6
      }
      return { summary, score }
    })
    .sort((a, b) => b.score - a.score)
  return ranked
    .filter((r) => r.score > 0 && r.score >= ranked[0].score * 0.2)
    .slice(0, 5)
    .map((r) => r.summary)
}
function lookup(id) {
  const g = guides.find((g) => g.id === id)
  if (!g) return null
  return { id: g.id, title: g.title, menu: g.menu, scope: g.scope, steps: g.steps }
}
function timetable(period) {
  return {
    note: scheduleNote,
    rows:
      period === undefined
        ? bells
        : bells.filter((row) => row.label === (period === 0 ? '점심시간' : period + '교시')),
  }
}
module.exports = { search, lookup, timetable }

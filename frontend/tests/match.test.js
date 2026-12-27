import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { applyBall, updateMatch, numbered } from '../src/state/match.js'

const start = { id: 'demo', game_no: 1, last_seq: 0, innings: 1, balls: [], overs_limit: 1, summaries: [] }
const ball = seq => ({ type: 'ball', match_id: 'demo', game_no: 1, seq, innings: 1,
  over: 1, extra: 'none', extra_runs: 0, bat_runs: 1, wicket: false })

test('duplicate and unrelated balls are ignored, gaps require a fresh snapshot', () => {
  const first = applyBall(start, ball(1))
  assert.equal(applyBall(first, ball(1)), first)
  assert.equal(applyBall(first, { ...ball(2), match_id: 'other' }), first)
  assert.throws(() => applyBall(first, ball(3)), /Missing delivery/)
})

test('over numbers do not advance on wides and no-balls', () => {
  const balls = [ball(1), { ...ball(2), extra: 'wide' }, { ...ball(3), extra: 'no_ball' }, ball(4)]
  assert.deepEqual(numbered(balls).map(b => b.number), ['0.1','0.2','0.2','0.2'])
})

test('chase target, winning delivery and looping game stay consistent', () => {
  let match = start
  for (let i = 1; i <= 6; i++) match = applyBall(match, ball(i))
  assert.equal(match.innings, 2)
  assert.equal(match.scorecard.target, 7)
  match = applyBall(match, { ...ball(7), innings: 2, bat_runs: 6 })
  match = applyBall(match, { ...ball(8), innings: 2, bat_runs: 0, extra: 'wide', extra_runs: 1 })
  assert.equal(match.finished, true)
  const next = applyBall(match, { ...ball(9), game_no: 2 })
  assert.equal(next.last_seq, 9)
  assert.equal(next.balls.length, 1)
  assert.equal(next.scorecard.first.runs, 1)
  assert.equal(next.finished, false)
})

test('saved snapshot and delayed commentary preserve score and replay cursor', () => {
  const match = applyBall(applyBall(start, ball(1)), ball(2))
  const cached = JSON.parse(JSON.stringify(match))
  const next = updateMatch(cached, { type: 'commentary', match_id: 'demo', seq: 1, commentary: 'Single' })
  assert.equal(next.balls[0].commentary, 'Single')
  assert.equal(next.last_seq, 2)
  assert.deepEqual(next.scorecard, match.scorecard)
  assert.equal(updateMatch(next, { type: 'summary', match_id: 'demo', game_no: 0 }), next)
})

test('offline worker serves the cached homepage and never caches API calls', async () => {
  const handlers = {}
  const cache = { match: async path => path === '/index.html' ? 'homepage' : undefined }
  runInNewContext(readFileSync(new URL('../pwa/worker.js', import.meta.url), 'utf8'), {
    URL, shell: ['/index.html'], cacheName: 'krikbuzz-test',
    self: { location: { origin: 'https://local.test' }, addEventListener: (type, fn) => { handlers[type] = fn } },
    caches: { open: async () => cache }
  })
  function request(path, method) {
    let response
    handlers.fetch({ request: { url: 'https://local.test' + path, method }, respondWith: r => { response = r } })
    return response
  }
  assert.equal(await request('/', 'GET'), 'homepage')
  assert.equal(request('/api/matches', 'GET'), undefined)
  assert.equal(request('/api/auth/login', 'POST'), undefined)
})

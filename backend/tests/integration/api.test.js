import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { pool, setup } from '../../src/database/db.js'
import { createApp } from '../../src/app.js'
import { tick } from '../../src/match/simulator.js'
import { attachHub } from '../../src/realtime/hub.js'
import WebSocket from 'ws'

test('HTTP, PostgreSQL transactions and fan actions', { timeout: 30000 }, async t => {
  delete process.env.GEMINI_API_KEY
  const schema = 'test_' + randomBytes(8).toString('hex')
  await pool.query('CREATE SCHEMA ' + schema)
  const db = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: '-c search_path=' + schema
  })
  t.after(async () => {
    await db.end()
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE')
    await pool.end()
  })
  await setup(db)
  const events = []
  let attempts = 0
  function check(text) {
    if (text === 'unavailable') throw Error('Test timeout')
    return text !== 'blocked'
  }
  const server = createApp(db, event => {
    events.push(event)
    hub.broadcast(event)
  },
    () => ++attempts <= 5, check).listen(0, '127.0.0.1')
  const hub = attachHub(server, db)
  await once(server, 'listening')
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  async function request(path, status, data, token) {
    const headers = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(base + path, {
      method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data)
    })
    assert.equal(response.status, status, path)
    return response.json()
  }

  assert.deepEqual(await request('/health', 200), { status: 'ok' })
  const before = await request('/matches', 200)
  assert.equal(before.matches[0].id, 'demo')
  assert.equal(before.matches[0].last_seq, 0)
  const response = await request('/matches/demo/ask', 200, { question: 'Score?' })
  assert.match(response.answer, /0\/0/)
  await request('/matches/demo/ask', 400, { question: ' ' })
  await request('/matches/missing/ask', 404, { question: 'Score?' })
  const refusal = await request('/matches/demo/ask', 200, { question: 'Bowling speed?' })
  assert.match(refusal.answer, /not recorded/)
  const login = { email: 'fan@example.test', password: randomBytes(16).toString('hex') }
  const signup = { ...login, name: 'Fan', role: 'admin' }
  const fan = await request('/auth/signup', 201, signup)
  assert.equal(fan.user.role, 'fan')
  assert.ok(!('password_hash' in fan.user))
  await request('/auth/signup', 409, signup)
  await request('/auth/login', 401, { ...login, password: 'invalid-password' })
  const { token } = await request('/auth/login', 200, login)
  const picks = '/matches/demo/predictions'
  const board = '/matches/demo/leaderboard'
  const chat = '/matches/demo/chat'
  const pick = { innings: 1, over: 1, bucket: '6-10' }
  await request(picks, 401, pick)
  await request(picks, 400, { ...pick, bucket: 'invalid' }, token)
  const submit = () => fetch(base + picks, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(pick)
  }).then(response => response.status)
  assert.deepEqual((await Promise.all([submit(), submit()])).sort(), [201, 409])
  assert.deepEqual((await request(board, 200)).leaderboard, [])
  await request(chat, 401, { text: 'Hello' })
  await request(chat, 422, { text: 'blocked' }, token)
  await request(chat, 503, { text: 'unavailable' }, token)
  for (let i = 0; i < 3; i++) await request(chat, 201, { text: 'Good shot' }, token)
  await request(chat, 429, { text: 'Too fast' }, token)
  assert.equal(events.filter(e => e.type === 'chat').length, 3)
  assert.equal((await db.query('SELECT id FROM chat')).rowCount, 3)
  const simulate = '/matches/demo/simulate'
  await request(simulate, 401, {})
  await request(simulate, 403, {}, token)
  await db.query("UPDATE users SET role='admin' WHERE id=$1", [fan.user.id])
  const ws = new WebSocket('ws://127.0.0.1:' + server.address().port + '/ws?matchId=demo&since=0')
  t.after(() => ws.terminate())
  await once(ws, 'open')
  const firstFrame = once(ws, 'message', { signal: AbortSignal.timeout(5000) })
  assert.equal((await request(simulate, 200, {}, token)).ball.seq, 1)
  const first = JSON.parse((await firstFrame)[0])
  assert.equal(first.type, 'ball')
  assert.equal(first.seq, 1)
  assert.equal(first.match_id, 'demo')
  ws.terminate()
  await setup(db)
  assert.equal((await request('/matches', 200)).matches[0].last_seq, 1)
  const late = await request(picks, 409, pick, token)
  assert.equal(late.error, 'Over already started')
  const due = () => db.query("UPDATE matches SET next_ball_at=now() WHERE id='demo'")
  await due()
  await db.query('ALTER TABLE matches ADD CONSTRAINT force_rollback CHECK (last_seq < 2)')
  await assert.rejects(tick(db, 'demo'), { code: '23514' })
  assert.equal((await db.query('SELECT seq FROM balls')).rowCount, 1)
  await db.query('ALTER TABLE matches DROP CONSTRAINT force_rollback')
  const race = await Promise.all([tick(db, 'demo'), tick(db, 'demo')])
  assert.equal(race.filter(Boolean).length, 1)
  const replay = await request('/matches/demo/balls?since=1', 200)
  assert.deepEqual(replay.balls.map(b => b.seq), [2])
  assert.equal((await request('/matches', 200)).matches[0].last_seq, 2)
  await request('/matches/demo/balls?since=-1', 400)
  await request('/matches/unknown/balls?since=0', 404)

  await db.query('UPDATE matches SET overs_limit=1')
  let ball
  for (let i = 0; i < 100; i++) {
    await due()
    ball = await tick(db, 'demo')
    if (ball.game_no === 1 && ball.innings === 2) {
      const standings = await request(board, 200)
      assert.equal(standings.leaderboard[0].user_id, fan.user.id)
      assert.ok([3, 10].includes(standings.leaderboard[0].points))
    }
    if (ball.game_no === 2) break
  }
  assert.equal(ball.game_no, 2)
  assert.equal(ball.innings, 1)
  assert.deepEqual((await request(board, 200)).leaderboard, [])
  const { balls } = await request('/matches/demo/balls?since=0', 200)
  assert.deepEqual(balls.map(b => b.seq), Array.from({ length: ball.seq }, (_, i) => i + 1))
})


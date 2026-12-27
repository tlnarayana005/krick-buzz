import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { duplexPair } from 'node:stream'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import { attachHub } from '../../src/realtime/hub.js'

const ball = seq => ({ type: 'ball', match_id: 'demo', seq })

test('commentary waits for its replay ball and does not advance seq', async t => {
  const { data, hub, join } = fixture(t)
  const gate = Promise.withResolvers()
  data.latest = 1
  data.paused = gate.promise
  const fan = join(0)
  await once(fan.ws, 'open')
  const patch = { type: 'commentary', match_id: 'demo', seq: 1, commentary: 'Dot ball.' }
  hub.broadcast(patch)
  hub.broadcast(ball(2))
  gate.resolve()
  await waitUntil(() => fan.received.length >= 3)
  assert.deepEqual(fan.received, [ball(1), patch, ball(2)])
})

test('chat and standings do not advance the ball cursor', async t => {
  const { hub, join } = fixture(t)
  const fan = join(0)
  await once(fan.ws, 'open')
  const chat = { type: 'chat', match_id: 'demo', id: 80, text: 'Good shot' }
  const board = { type: 'leaderboard', match_id: 'demo', through: 5, leaderboard: [] }
  hub.broadcast({ ...chat, match_id: 'other' })
  for (const event of [chat, ball(1), board, ball(2)]) hub.broadcast(event)
  await waitUntil(() => fan.received.length >= 4)
  assert.deepEqual(fan.received, [chat, ball(1), board, ball(2)])
})

function fixture(t) {
  const server = createServer()
  const data = { latest: 0, paused: Promise.resolve(), reads: 0 }
  const hub = attachHub(server, {
    async query(sql, [id, after, end]) {
      if (sql.includes('FROM matches')) {
        return { rows: id === 'demo' ? [{ last_seq: data.latest }] : [] }
      }
      data.reads++
      await data.paused
      return { rows: Array.from({ length: Math.min(250, end - after) }, (_, i) => ball(after + i + 1)) }
    }
  })
  function join(since, id = 'demo') {
    // Run real WebSocket handshakes over paired streams without a listening port.
    const ws = new WebSocket('ws://localhost/ws?matchId=' + id + '&since=' + since, {
      createConnection() {
        const [client, peer] = duplexPair()
        t.after(() => { peer.destroy(); client.destroy() })
        server.emit('connection', peer)
        return client
      }
    })
    const received = []
    ws.on('message', frame => received.push(JSON.parse(frame)))
    t.after(() => ws.terminate())
    return { ws, received }
  }
  return { data, hub, join }
}

async function waitUntil(check) {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await delay(10)
  }
  assert.fail('Expected WebSocket activity did not arrive')
}

test('50 fans replay, drain overlap, repair gaps and reconnect on another hub', async t => {
  const a = fixture(t)
  const b = fixture(t)
  const gate = Promise.withResolvers()
  a.data.latest = b.data.latest = 42
  a.data.paused = b.data.paused = gate.promise
  const fans = Array.from({ length: 50 }, (_, i) => (i % 2 ? a : b).join(40))
  await Promise.all(fans.map(f => once(f.ws, 'open')))
  assert.equal(a.data.reads + b.data.reads, 2)
  for (const { hub, data } of [a, b]) {
    data.latest = 45
    for (const seq of [42, 45, 43, 43]) hub.broadcast(ball(seq))
  }
  gate.resolve()
  await waitUntil(() => fans.every(f => f.received.length >= 5))
  for (const { hub, data } of [a, b]) {
    data.latest = 47
    hub.broadcast(ball(45))
    hub.broadcast(ball(46))
    await hub.reconcile()
  }
  await waitUntil(() => fans.every(f => f.received.length >= 7))
  for (const fan of fans) {
    assert.deepEqual(fan.received, [41, 42, 43, 44, 45, 46, 47].map(ball))
    fan.ws.terminate()
  }
  a.data.latest = b.data.latest = 49
  const resumed = fans.map((f, i) => (i % 2 ? b : a).join(f.received.at(-1).seq))
  await waitUntil(() => resumed.every(f => f.received.length >= 2))
  for (const fan of resumed) assert.deepEqual(fan.received, [ball(48), ball(49)])
})

test('replay crosses batch boundary and ignores another match', async t => {
  const { data, hub, join } = fixture(t)
  data.latest = 251
  const f = join(0)
  await waitUntil(() => f.received.length >= 251)
  hub.broadcast({ ...ball(252), match_id: 'other' })
  hub.broadcast({ ...ball(252), bat_runs: 4 })
  await waitUntil(() => f.received.length >= 252)
  assert.equal(f.received.at(-1).bat_runs, 4)
  assert.equal(data.reads, 2)
})

test('future cursor and unknown match close with policy error', async t => {
  const { join } = fixture(t)
  for (const [since, id] of [[1, 'demo'], [0, 'unknown']]) {
    const f = join(since, id)
    const [code] = await once(f.ws, 'close')
    assert.equal(code, 1008)
  }
})



test('a stalled replay closes on queue overflow instead of skipping balls', async t => {
  const { data, hub, join } = fixture(t)
  const gate = Promise.withResolvers()
  data.paused = gate.promise
  data.latest = 1
  const f = join(0)
  await once(f.ws, 'open')
  const closed = once(f.ws, 'close')
  for (let seq = 2; seq <= 258; seq++) hub.broadcast(ball(seq))
  const [code] = await closed
  gate.resolve()
  assert.equal(code, 1013)
  assert.deepEqual(f.received, [])
})

test('invalid cursor is rejected before upgrade', async t => {
  const { join } = fixture(t)
  const f = join('-1')
  const [error] = await once(f.ws, 'error')
  assert.match(error.message, /400/)
})

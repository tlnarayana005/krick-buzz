import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'
import WebSocket from 'ws'
import { setup, pool } from '../../src/database/db.js'
import { tick } from '../../src/match/simulator.js'
import { attachHub } from '../../src/realtime/hub.js'
import { connectRedis } from '../../src/realtime/redis.js'
import { takeChatSlot } from '../../src/routes/chat.js'

test('50 clients across two servers with PostgreSQL and Redis', { timeout: 30000 }, async t => {
  assert.ok(process.env.REDIS_URL, 'Set REDIS_URL in .env to run the live test')
  const schema = 'ws_' + randomBytes(8).toString('hex')
  await pool.query('CREATE SCHEMA ' + schema)
  const db = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: '-c search_path=' + schema
  })
  const servers = []
  const buses = []
  const clients = []
  t.after(async () => {
    for (const ws of clients) ws.terminate()
    for (const server of servers) server.close()
    for (const bus of buses) bus.close()
    await db.end()
    await pool.query('DROP SCHEMA ' + schema + ' CASCADE')
    await pool.end()
  })
  await setup(db)
  for (let i = 0; i < 2; i++) {
    const server = createServer()
    servers.push(server)
    const hub = attachHub(server, db)
    // No periodic repair here. A missing Redis delivery must fail this test.
    buses.push(await connectRedis(process.env.REDIS_URL, hub.broadcast, schema))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
  }

  async function join(index, since) {
    const port = servers[index % 2].address().port
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws?matchId=demo&since=' + since)
    clients.push(ws)
    const seqs = []
    ws.on('message', data => seqs.push(JSON.parse(data).seq))
    await once(ws, 'open')
    return { ws, seqs }
  }

  async function deliver(index) {
    await db.query('UPDATE matches SET next_ball_at=now()')
    const ball = await tick(db, 'demo')
    await buses[index].publish(ball)
  }

  async function check(fans, since, count) {
    for (let i = 0; i < 250 && fans.some(f => f.seqs.length < count); i++) await delay(20)
    const { rows } = await db.query('SELECT seq FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq', ['demo', since])
    assert.equal(rows.length, count)
    for (const f of fans) assert.deepEqual(f.seqs, rows.map(row => Number(row.seq)))
  }

  await deliver(0)
  const fans = await Promise.all(Array.from({ length: 50 }, (_, i) => join(i, 0)))
  await check(fans, 0, 1)
  await deliver(1)
  await check(fans, 0, 2)
  for (const f of fans) f.ws.terminate()
  await deliver(0)
  const resumed = await Promise.all(fans.map((f, i) => join(i + 1, f.seqs.at(-1))))
  await check(resumed, 2, 1)
  await deliver(0)
  await check(resumed, 2, 2)

  const attempts = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    takeChatSlot(buses[i % 2].client, schema)))
  assert.equal(attempts.filter(Boolean).length, 5)
  assert.ok(await takeChatSlot(buses[1].client, schema + '_other'))
  await delay(10050)
  assert.ok(await takeChatSlot(buses[0].client, schema))
})

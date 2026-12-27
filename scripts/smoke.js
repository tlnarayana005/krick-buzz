import assert from 'node:assert/strict'
import WebSocket from 'ws'

const origin = new URL(process.argv[2] || 'http://127.0.0.1:' + (process.env.PORT || 3000))

async function read(path) {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(10000) })
  assert.equal(response.status, 200, path)
  return response
}

async function receive(since, count) {
  const url = new URL('/ws?matchId=demo&since=' + since, origin)
  url.protocol = origin.protocol === 'https:' ? 'wss:' : 'ws:'
  const ws = new WebSocket(url)
  const balls = []
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No consecutive balls within 12 seconds')), 12000)
      ws.on('error', reject)
      ws.on('close', () => {
        clearTimeout(timer)
        if (balls.length < count) reject(Error('Socket closed during replay'))
      })
      ws.on('message', data => {
        try {
          const event = JSON.parse(data)
          if (event.type !== 'ball' || balls.length === count) return
          assert.equal(event.match_id, 'demo')
          assert.equal(event.seq, since + balls.length + 1)
          balls.push(event)
          if (balls.length === count) resolve(balls)
        } catch (error) { reject(error) }
      })
    })
  } finally {
    ws.terminate()
  }
}

assert.match(await (await read('/')).text(), /id="root"/)
assert.deepEqual(await (await read('/api/health')).json(), { status: 'ok' })
const { matches } = await (await read('/api/matches')).json()
const demo = matches.find(match => match.id === 'demo')
assert.ok(Number.isSafeInteger(demo?.last_seq))
const live = await receive(demo.last_seq, 3)
const seqs = live.map(b => b.seq)
for (let i = 1; i < live.length; i++) {
  const ms = Date.parse(live[i].emitted_at) - Date.parse(live[i - 1].emitted_at)
  assert.ok(ms > 0 && ms <= 3000, 'Demo delivery interval was ' + ms + ' ms')
}
const replay = await receive(seqs[0], 2)
assert.deepEqual(replay.map(b => b.seq), seqs.slice(1))
const { balls } = await (await read('/api/matches/demo/balls?since=' + seqs[0])).json()
assert.deepEqual(balls.slice(0, 2).map(b => b.seq), seqs.slice(1))
console.log('Homepage, health, cadence, WebSocket replay and REST agree on balls', seqs)

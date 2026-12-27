import { WebSocket, WebSocketServer } from 'ws'
import { ballEvent } from '../match/simulator.js'

export function attachHub(server, db) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const rooms = new Map()
  const reads = new Map()

  // Fans reconnecting at the same cursor can share an in-flight database read.
  function read(key, sql, params) {
    if (!reads.has(key)) {
      reads.set(key, db.query(sql, params).finally(() => reads.delete(key)))
    }
    return reads.get(key)
  }

  async function head(id) {
    const { rows } = await db.query('SELECT last_seq FROM matches WHERE id=$1', [id])
    return rows.length ? Number(rows[0].last_seq) : null
  }

  function send(fan, seq, text) {
    if (fan.ws.readyState !== WebSocket.OPEN) return false
    if (fan.ws.bufferedAmount > 1024 * 1024) {
      fan.ws.close(1013, 'Reconnect from last applied seq')
      return false
    }
    fan.ws.send(text)
    fan.cursor = seq
    fan.pending.delete(seq)
    if (fan.patches.has(seq)) {
      fan.ws.send(fan.patches.get(seq))
      fan.patches.delete(seq)
    }
    return true
  }

  async function replay(fan, through) {
    fan.state = 'REPLAYING'
    try {
      let end = through ?? await head(fan.id)
      if (end === null || fan.cursor > end) {
        fan.ws.close(1008, 'Unknown match or future cursor')
        return
      }
      while (fan.ws.readyState === WebSocket.OPEN) {
        while (fan.cursor < end) {
          const params = [fan.id, fan.cursor, end]
          const { rows } = await read(JSON.stringify(params), `
            SELECT * FROM balls WHERE match_id=$1 AND seq>$2 AND seq<=$3
            ORDER BY seq ASC LIMIT 250`, params)
          if (!rows.length) throw Error('Missing replay history')
          for (const row of rows) {
            const ball = ballEvent(row)
            if (ball.seq !== fan.cursor + 1) throw Error('Non-contiguous replay')
            if (!send(fan, ball.seq, JSON.stringify(ball))) return
          }
        }

        // No await between draining the last queued ball and switching to LIVE.
        while (fan.pending.has(fan.cursor + 1)) {
          const next = fan.cursor + 1
          if (!send(fan, next, fan.pending.get(next))) return
        }
        if (fan.pending.size === 0) {
          fan.state = 'LIVE'
          return
        }
        end = Math.min(...fan.pending.keys()) - 1
      }
    } catch (error) {
      console.error('Replay failed', error.message)
      fan.ws.close(1011, 'Replay unavailable')
    }
  }

  function broadcast(ball) {
    const fans = rooms.get(ball.match_id)
    if (!fans) return
    if (['chat', 'leaderboard', 'commentary', 'summary'].includes(ball.type)) {
      const message = JSON.stringify(ball)
      for (const fan of fans) {
        const { ws } = fan
        if (ws.readyState !== WebSocket.OPEN) continue
        if (ball.type === 'commentary' && ball.seq > fan.cursor) {
          fan.patches.set(ball.seq, message)
          if (fan.patches.size > 256) ws.close(1013, 'Commentary queue full')
          continue
        }
        if (ws.bufferedAmount > 1024 * 1024) ws.close(1013, 'Slow connection')
        else ws.send(message)
      }
      return
    }
    if (ball.type !== 'ball' || !Number.isSafeInteger(ball.seq)) return
    const text = JSON.stringify(ball)
    for (const fan of fans) {
      if (ball.seq <= fan.cursor || fan.ws.readyState !== WebSocket.OPEN) continue
      if (fan.state === 'LIVE' && ball.seq === fan.cursor + 1) {
        send(fan, ball.seq, text)
        continue
      }
      fan.pending.set(ball.seq, text)
      if (fan.pending.size > 256) fan.ws.close(1013, 'Replay queue full')
      else if (fan.state === 'LIVE') replay(fan, ball.seq - 1)
    }
  }

  server.on('upgrade', (req, socket, data) => {
    const url = URL.parse(req.url, 'http://localhost')
    const id = url?.searchParams.get('matchId')
    const since = url?.searchParams.get('since') ?? '0'
    if (url?.pathname !== '/ws' || !id || !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since))) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      return
    }
    sockets.handleUpgrade(req, socket, data, ws => {
      const fan = { ws, id, cursor: Number(since), pending: new Map(), patches: new Map(), state: 'REPLAYING' }
      if (!rooms.has(id)) rooms.set(id, new Set())
      const fans = rooms.get(id)
      fans.add(fan)
      ws.on('close', () => {
        fans.delete(fan)
        if (!fans.size) rooms.delete(id)
      })
      ws.on('error', () => ws.terminate())
      ws.alive = true
      ws.on('pong', () => { ws.alive = true })
      replay(fan)
    })
  })

  // A lost final publish has no later event to reveal the gap.
  async function reconcile() {
    for (const [id, fans] of rooms) {
      const latest = await head(id)
      for (const fan of fans) {
        if (fan.state === 'LIVE' && fan.cursor < latest) replay(fan, latest)
      }
    }
  }

  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) ws.terminate()
      else {
        ws.alive = false
        ws.ping()
      }
    }
  }, 30000)
  heartbeat.unref()
  server.on('close', () => clearInterval(heartbeat))
  return { broadcast, reconcile }
}

import { pool, setup } from './database/db.js'
import { createApp } from './app.js'
import { tick } from './match/simulator.js'
import { createServer } from 'node:http'
import { attachHub } from './realtime/hub.js'
import { connectRedis } from './realtime/redis.js'
import { takeChatSlot } from './routes/chat.js'
import { saveCommentary, saveHighlights, repairNarration } from './ai/commentary.js'

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST || (process.env.RAILWAY_ENVIRONMENT_ID ? '0.0.0.0' : '127.0.0.1')
await setup(pool)
console.log('PostgreSQL ready. Demo match initialized.')

const server = createServer()
const hub = attachHub(server, pool)
const redis = process.env.REDIS_URL
  ? await connectRedis(process.env.REDIS_URL, hub.broadcast)
  : null
console.log(redis ? 'Redis fan-out enabled' : 'Local fan-out only (REDIS_URL unset)')
const takeSlot = redis ? userId => takeChatSlot(redis.client, userId) : null
server.on('request', createApp(pool, publish, takeSlot))

function reportFailure(error) {
  console.error('Narration storage failed', error.message)
}

function publish(event, completed) {
  if (!redis) hub.broadcast(event)
  else redis.publish(event).catch(error => {
    console.error('Redis publish failed', error.message)
    hub.broadcast(event)
  })
  if (event.type === 'ball') {
    saveCommentary(pool, publish, event).catch(reportFailure)
    if (completed) saveHighlights(pool, publish, event, completed).catch(reportFailure)
  }
}

async function simulate() {
  try {
    await tick(pool, 'demo', publish)
  } catch (error) {
    console.error('Simulation failed', error.message)
  }
  setTimeout(simulate, 250)
}

pool.on('error', error => console.error('Database connection lost', error.message))
server.listen(port, host, () => {
  console.log('Krikbuzz Live listening on http://' + host + ':' + port)
  simulate()
  setInterval(() => repairNarration(pool, publish).catch(reportFailure), 30000)
  setInterval(() => hub.reconcile().catch(error => console.error('Head check failed', error.message)), 2000)
})

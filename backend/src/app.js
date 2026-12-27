import express from 'express'
import { fileURLToPath } from 'node:url'
import { authRoutes, requireUser, requireAdmin } from './routes/auth.js'
import { predictionRoutes } from './routes/predictions.js'
import { chatRoute } from './routes/chat.js'
import { askRoute } from './routes/ask.js'
import { tick, scorecard, ballEvent } from './match/simulator.js'

export function createApp(db, publish = () => {}, takeSlot, check) {
  const app = express()
  app.use(express.static(fileURLToPath(new URL('../../dist/', import.meta.url))))
  app.locals.db = db
  app.use(express.json({ limit: '8kb' }))
  app.get('/api/health', (req, res) => res.json({ status: 'ok' }))
  authRoutes(app, db)
  predictionRoutes(app, db)
  chatRoute(app, db, publish, takeSlot, check)
  askRoute(app, db)

  app.get('/api/matches', async (req, res) => {
    // A single snapshot keeps the score and its replay cursor consistent.
    const { rows } = await db.query(`
      SELECT m.*, (SELECT min(seq) FROM balls
        WHERE match_id=m.id AND game_no=m.game_no) AS first_seq, ARRAY(
        SELECT json_build_object('innings', i.innings, 'highlights', i.highlights)
        FROM innings i WHERE i.match_id=m.id AND i.game_no=m.game_no
          AND i.highlights IS NOT NULL ORDER BY i.innings
      ) AS summaries, ARRAY(
        SELECT json_build_object('innings', innings, 'bat_runs', bat_runs,
          'extra_runs', extra_runs, 'extra', extra, 'wicket', wicket)
        FROM balls WHERE match_id=m.id AND game_no=m.game_no
      ) AS deliveries FROM matches m ORDER BY m.id`)
    res.json({ matches: rows.map(({ deliveries, ...match }) => ({
      ...match, first_seq: Number(match.first_seq), last_seq: Number(match.last_seq),
      scorecard: scorecard(match, deliveries)
    })) })
  })

  app.get('/api/matches/:id/balls', async (req, res) => {
    const id = req.params.id
    const since = req.query.since ?? '0'
    if (typeof since !== 'string' || !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since)))
      return res.status(400).json({ error: 'Invalid since' })
    const { rows: [match] } = await db.query('SELECT last_seq FROM matches WHERE id=$1', [id])
    if (!match) return res.status(404).json({ error: 'Unknown match' })

    let cursor = Number(since)
    res.type('json').write('{"balls":[')
    while (cursor < match.last_seq && !res.destroyed) {
      const { rows } = await db.query(`
        SELECT * FROM balls WHERE match_id=$1 AND seq>$2 AND seq<=$3
        ORDER BY seq ASC LIMIT 500`, [id, cursor, match.last_seq])
      if (!rows.length) throw Error('Incomplete replay history')
      const chunk = rows.map(row => JSON.stringify(ballEvent(row))).join(',')
      const prefix = cursor === Number(since) ? '' : ','
      cursor = Number(rows.at(-1).seq)
      if (!res.write(prefix + chunk) && !res.destroyed) {
        await new Promise(resolve => {
          function resume() {
            res.off('close', resume)
            res.off('drain', resume)
            resolve()
          }
          res.once('close', resume)
          res.once('drain', resume)
        })
      }
    }
    res.end(']}')
  })

  app.post('/api/matches/:id/simulate', requireUser, requireAdmin, async (req, res) => {
    const ball = await tick(db, req.params.id, publish)
    if (ball === undefined) return res.status(404).json({ error: 'Unknown match' })
    res.json({ ball })
  })

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    if (error.status === 400 || error.status === 413)
      return res.status(error.status).json({ error: 'Invalid request body' })
    console.error(error.message)
    res.status(500).json({ error: 'Internal server error' })
  })
  return app
}

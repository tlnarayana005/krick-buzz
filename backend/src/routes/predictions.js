import { requireUser } from './auth.js'

const buckets = ['0-5', '6-10', '11+']

export function pointsFor(bucket, runs) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2
  return [10, 3, 0][Math.abs(buckets.indexOf(bucket) - actual)]
}

export async function settleOver(db, ball, runs) {
  const points = buckets.map(bucket => pointsFor(bucket, runs))
  await db.query(`
    UPDATE predictions SET points = CASE bucket
      WHEN '0-5' THEN $5::smallint WHEN '6-10' THEN $6::smallint ELSE $7::smallint END
    WHERE match_id=$1 AND game_no=$2 AND innings=$3 AND "over"=$4 AND points IS NULL`,
    [ball.match_id, ball.game_no, ball.innings, ball.over, ...points])
}

export async function leaderboard(db, id) {
  const { rows } = await db.query(`
    SELECT m.game_no, m.last_seq, u.id AS user_id, u.name, sum(p.points)::int AS points
    FROM matches m
    LEFT JOIN predictions p ON p.match_id=m.id AND p.game_no=m.game_no AND p.points IS NOT NULL
    LEFT JOIN users u ON u.id=p.user_id
    WHERE m.id=$1
    GROUP BY m.id, u.id ORDER BY points DESC, u.id ASC`, [id])
  if (!rows.length) return null
  return {
    game_no: rows[0].game_no,
    through: Number(rows[0].last_seq),
    leaderboard: rows.filter(row => row.user_id != null)
      .map(({ user_id, name, points }) => ({ user_id, name, points }))
  }
}

async function placePick(db, id, user, innings, over, bucket) {
  // The simulator takes this same lock before it writes the first delivery.
  const { rows: [match] } = await db.query('SELECT * FROM matches WHERE id=$1 FOR UPDATE', [id])
  if (!match) return [404, { error: 'Unknown match' }]
  if (over > match.overs_limit) return [400, { error: 'Over exceeds innings limit' }]
  if (match.finished || innings !== match.innings) return [409, { error: 'Innings is not open' }]

  const started = await db.query(`
    SELECT 1 FROM balls WHERE match_id=$1 AND game_no=$2 AND innings=$3 AND "over"=$4 LIMIT 1`,
    [id, match.game_no, innings, over])
  if (started.rowCount) return [409, { error: 'Over already started' }]

  const result = await db.query(`
    INSERT INTO predictions(match_id,user_id,game_no,innings,"over",bucket)
    VALUES ($1,$2,$3,$4,$5,$6)
    ON CONFLICT (match_id,user_id,innings,"over") DO NOTHING
    RETURNING id, game_no, innings, "over", bucket`, [id, user, match.game_no, innings, over, bucket])
  if (!result.rowCount) return [409, { error: 'Already predicted' }]
  return [201, result.rows[0]]
}

export function predictionRoutes(app, pool) {
  app.post('/api/matches/:id/predictions', requireUser, async (req, res) => {
    const { innings, over, bucket } = req.body ?? {}
    if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || !buckets.includes(bucket))
      return res.status(400).json({ error: 'Invalid innings, over or bucket' })

    const db = await pool.connect()
    try {
      await db.query('BEGIN')
      const [status, body] = await placePick(db, req.params.id, req.user.id, innings, over, bucket)
      await db.query('COMMIT')
      res.status(status).json(body)
    } catch (error) {
      await db.query('ROLLBACK')
      throw error
    } finally {
      db.release()
    }
  })

  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    const board = await leaderboard(pool, req.params.id)
    if (!board) return res.status(404).json({ error: 'Unknown match' })
    res.json(board)
  })
}

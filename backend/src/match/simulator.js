import { score, ended, players } from '../../../shared/score.js'
import { settleOver, leaderboard } from '../routes/predictions.js'

export function ballEvent(row) {
  const seq = Number(row.seq)
  if (!Number.isSafeInteger(seq)) throw Error('Unsafe ball sequence')
  return { ...row, type: 'ball', seq }
}

export async function inningsBalls(db, match) {
  const result = await db.query(
    'SELECT * FROM balls WHERE match_id=$1 AND game_no=$2 ORDER BY seq',
    [match.id, match.game_no])
  return result.rows
}

export function scorecard(match, balls) {
  const first = score(balls.filter(b => b.innings === 1))
  const second = score(balls.filter(b => b.innings === 2))
  return { first, second, target: match.innings === 2 ? first.runs + 1 : null }
}

export async function tick(pool, id, publish) {
  const db = await pool.connect()
  let ball, refreshBoard, completed
  try {
    await db.query('BEGIN')
    const { rows: [match] } = await db.query(
      'SELECT * FROM matches WHERE id=$1 FOR UPDATE', [id])
    if (!match) {
      await db.query('ROLLBACK')
      return undefined
    }
    // Recheck after taking the lock so a second replica cannot win this tick.
    const due = await db.query('SELECT 1 FROM matches WHERE id=$1 AND next_ball_at <= clock_timestamp()', [id])
    if (!due.rowCount) {
      await db.query('ROLLBACK')
      return null
    }
    refreshBoard = match.finished
    if (match.finished) {
      await db.query('DELETE FROM predictions WHERE match_id=$1', [id])
      match.game_no++
      match.innings = 1
      match.finished = false
      await db.query('INSERT INTO innings(match_id,game_no,innings) VALUES ($1,$2,1)', [id, match.game_no])
    }

    const balls = await inningsBalls(db, match)
    const current = balls.filter(b => b.innings === match.innings)
    const card = score(current)
    const teams = [match.team_a, match.team_b]
    if (match.innings === 2) teams.reverse()
    const { striker, partner, bowler } = players(teams[0], teams[1], current, card)
    const outcomes = [0, 0, 1, 1, 1, 2, 2, 3, 4, 4, 6, 'wide', 'no_ball', 'wicket']
    const outcome = outcomes[Math.floor(Math.random() * outcomes.length)]
    const extra = ['wide', 'no_ball'].includes(outcome) ? outcome : 'none'
    const runs = typeof outcome === 'number' ? outcome : 0
    const result = await db.query(`
      INSERT INTO balls(match_id,seq,game_no,innings,"over",striker,non_striker,
                        bowler,bat_runs,extra,extra_runs,wicket)
      VALUES ($1,$2::bigint+1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [id, match.last_seq, match.game_no, match.innings, Math.floor(card.legal / 6) + 1,
        striker, partner, bowler, runs, extra, extra === 'none' ? 0 : 1, outcome === 'wicket'])
    ball = ballEvent(result.rows[0])
    const target = scorecard(match, balls).target
    const after = score([...current, ball])
    const inningsDone = ended(after, match.overs_limit, target)
    if (inningsDone || (ball.extra === 'none' && after.legal % 6 === 0)) {
      const overBalls = current.filter(b => b.over === ball.over)
      await settleOver(db, ball, score([...overBalls, ball]).runs)
      refreshBoard = true
    }
    if (inningsDone) {
      completed = [...current, ball]
      await db.query('UPDATE innings SET ended=true WHERE match_id=$1 AND game_no=$2 AND innings=$3',
        [id, match.game_no, match.innings])
      if (match.innings === 1) {
        match.innings = 2
        await db.query('INSERT INTO innings(match_id,game_no,innings) VALUES ($1,$2,2)', [id, match.game_no])
      } else {
        match.finished = true
      }
    }
    await db.query(`UPDATE matches SET last_seq=$2, game_no=$3, innings=$4, finished=$5,
      next_ball_at=clock_timestamp() + interval '2 seconds' WHERE id=$1`,
      [id, ball.seq, match.game_no, match.innings, match.finished])
    await db.query('COMMIT')
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
  if (publish) {
    publish(ball, completed)
    if (refreshBoard) {
      leaderboard(pool, id)
        .then(board => publish({ type: 'leaderboard', match_id: id, ...board }))
        .catch(error => console.error('Standings refresh failed', error.message))
    }
  }
  return ball
}

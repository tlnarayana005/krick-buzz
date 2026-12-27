import { inningsStats, highlightFacts } from '../../../shared/facts.js'
import { narrate } from './narration.js'

export function commentaryOptions(ball) {
  const { striker, bowler, wicket, extra, extra_runs, bat_runs } = ball
  if (wicket) return [`Wicket! ${bowler} dismisses ${striker}.`, `${striker} is out. A wicket for ${bowler}!`]
  if (extra !== 'none') {
    const kind = extra === 'wide' ? 'Wide' : 'No-ball'
    const total = extra_runs + bat_runs
    return [`${kind} from ${bowler}. Runs added: ${total}.`, `${bowler} to ${striker} — ${kind}, total added: ${total}.`]
  }
  if (!bat_runs) return [`Dot ball. No run for ${striker}.`, `${bowler} keeps ${striker} scoreless on this delivery.`]
  const runs = bat_runs === 1 ? '1 run' : bat_runs + ' runs'
  return [`${striker} scores ${runs} off ${bowler}.`, `${bowler} to ${striker} — ${runs}.`]
}

export async function saveCommentary(db, publish, ball, repair = false) {
  const options = commentaryOptions(ball)
  const [commentary] = repair ? options : await narrate('Choose a concise live cricket call.', options)
  const result = await db.query(`
    UPDATE balls SET commentary=$3 WHERE match_id=$1 AND seq=$2 AND commentary IS NULL`,
    [ball.match_id, ball.seq, commentary])
  if (result.rowCount) publish({ type: 'commentary', match_id: ball.match_id, seq: Number(ball.seq), commentary })
}

export async function saveHighlights(db, publish, innings, balls, repair = false) {
  if (!balls.length) return
  const [score, ...facts] = highlightFacts(inningsStats(balls))
  const choices = repair ? facts.slice(0, 2) : await narrate('Select the two most significant distinct innings highlights.', facts, 2)
  const highlights = [score, ...choices]
  const { match_id, game_no } = innings
  const result = await db.query(`
    UPDATE innings SET highlights=$4
    WHERE match_id=$1 AND game_no=$2 AND innings=$3 AND ended AND highlights IS NULL`,
    [match_id, game_no, innings.innings, highlights])
  if (result.rowCount) publish({ type: 'summary', match_id, game_no, innings: innings.innings, highlights })
}

// Repair missed writes after a crash without spending quota on old deliveries.
export async function repairNarration(db, publish) {
  const { rows } = await db.query(`
    SELECT b.* FROM matches m JOIN balls b ON b.match_id=m.id
    WHERE b.seq > m.last_seq - 250 AND b.commentary IS NULL
      AND b.emitted_at < now() - interval '15 seconds'
    ORDER BY b.emitted_at LIMIT 25`)
  for (const b of rows) await saveCommentary(db, publish, b, true)

  const pending = await db.query(`
    SELECT i.* FROM innings i JOIN matches m ON m.id=i.match_id
    WHERE i.ended AND i.highlights IS NULL AND i.game_no >= m.game_no - 1
    LIMIT 4`)
  for (const innings of pending.rows) {
    const { rows: balls } = await db.query(`
      SELECT * FROM balls WHERE match_id=$1 AND game_no=$2 AND innings=$3 ORDER BY seq`,
      [innings.match_id, innings.game_no, innings.innings])
    if (balls.length && Date.now() - new Date(balls.at(-1).emitted_at).getTime() > 15000)
      await saveHighlights(db, publish, innings, balls, true)
  }
}

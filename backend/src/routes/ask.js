import { inningsStats, battingLine, bowlingLine } from '../../../shared/facts.js'
import { narrate } from '../ai/narration.js'
import { score } from '../../../shared/score.js'

export async function answerQuestion(question, match, balls, report) {
  let q = question.toLowerCase().replace(/[?!.,"']/g, '').replace(/[-\s]+/g, ' ').trim()
  if (/speed|fastest|how fast|km\/h|mph|pace of/.test(q)) return 'Bowling speed is not recorded in this match.'
  if (/weather|rain|temperature|humidity|wind|pitch|dew/.test(q)) return 'Weather and pitch conditions are not recorded.'
  if (/career|histor|previous match|last match|all time|record|yesterday/.test(q)) return 'Historical player and match records are unavailable.'
  if (/predict|will win|probability|odds|forecast/.test(q)) return 'Future results cannot be verified from completed deliveries.'

  if (/\b(first innings|1st innings|innings 1)\b/.test(q) && /\b(second innings|2nd innings|innings 2)\b/.test(q))
    return 'Please ask about one innings at a time.'
  const innings = /\b(first innings|1st innings|innings 1)\b/.test(q) ? 1
    : /\b(second innings|2nd innings|innings 2)\b/.test(q) ? 2 : match.innings
  if (innings > match.innings) return 'The second innings has not started.'
  q = q.replace(/\b(?:(?:in|of|for|during) )?(?:the )?(?:(?:first|1st|second|2nd) innings|innings [12])\b/g, '')
    .replace(/^(please |tell me |show me |give me )/, '')
    .replace(/^(whats |what is |what are |how many |who is |who has |whos |who |which )/, '')
    .replace(/\b(the|current|currently|so far|right now|please)\b/g, '').replace(/\s+/g, ' ').trim()

  const current = balls.filter(b => b.innings === innings)
  const s = inningsStats(current)
  const team = innings === 1 ? match.team_a : match.team_b
  const prefix = `${team}, innings ${innings}`
  const done = match.finished || innings < match.innings
  const target = score(balls.filter(b => b.innings === 1)).runs + 1
  const left = match.overs_limit * 6 - s.legal
  const needed = Math.max(0, target - s.runs)
  let fact

  if (/^(score|scorecard|live score|match status|match state|runs|runs scored|wickets|wickets (have )?fallen|overs|overs played|runs and wickets)$/.test(q)) {
    fact = `${s.runs}/${s.wickets} in ${s.overs} overs`
  } else if (/^(target|chase|runs (are )?(needed|required|left)( to win)?|balls (left|remaining)|required run rate|won( match)?|result|winner)$/.test(q)) {
    if (innings === 1) return 'The chase has not started in the first innings.'
    if (done) fact = needed === 0 ? `${team} won` : needed === 1 ? 'The match was tied' : `${match.team_a} won`
    else if (/won|winner|result/.test(q)) return 'The match is still in progress.'
    else fact = `Target ${target}. ${needed} runs needed from ${left} legal balls. Required run rate ${(6 * needed / left).toFixed(2)}`
  } else if (!current.length) {
    return 'No deliveries have been recorded in this innings yet.'
  } else if (/^(top scorer|top scorers|highest scorer|leading scorer|scored (most|highest) runs|most runs|batting figures|strike rates?)$/.test(q)) {
    const leaders = s.batters.filter(b => b.runs === s.batters[0].runs)
    const list = /strike rate|batting/.test(q) ? s.batters : q === 'top scorers' ? s.batters.slice(0, 3) : leaders
    fact = list.map(battingLine).join('. ')
  } else if (/^(bowling figures|bowling stats|bowlers|most wickets|taken most wickets|best bowler|leading wicket taker)$/.test(q)) {
    const list = /bowling|bowlers/.test(q) ? s.bowlers : s.bowlers.filter(b => b.wickets === s.bowlers[0].wickets)
    fact = list.map(bowlingLine).join('. ')
  } else if (/^(partnership|partnership runs|runs in partnership)$/.test(q)) {
    if (done) return 'This innings has ended. There is no current partnership.'
    fact = `The current partnership is worth ${s.partnership} runs`
  } else if (/^(fall of wickets|wicket timeline|when did wickets fall)$/.test(q)) {
    fact = s.falls.map(f => `${f.total}/${f.wicket} (${f.name})`).join(', ') || 'No wickets have fallen'
  } else if (/^(runs (were )?(scored )?in )?(last|past) (5|five) overs$/.test(q)) {
    const count = Math.min(5, s.overTotals.length)
    fact = `${s.recentRuns} runs across the last ${count} ${count === 1 ? 'over' : 'overs'} played, including any partial over`
  } else if (/^(over by over( totals| scores| runs)?|runs per over|over totals)$/.test(q)) {
    fact = s.overTotals.map(o => `Over ${o.over} yielded ${o.runs} runs`).join('. ')
  } else if (/^(runs (were )?(scored )?in )?over \d+$/.test(q)) {
    const over = s.overTotals.find(o => o.over === Number(q.split(' ').at(-1)))
    if (!over) return 'There are no recorded deliveries for that over.'
    fact = `Over ${over.over} yielded ${over.runs} runs`
  } else if (/^(run rate|scoring rate)$/.test(q)) {
    if (!s.legal) return 'Run rate is unavailable until a legal ball has been bowled.'
    fact = `Run rate is ${(6 * s.runs / s.legal).toFixed(2)} per over`
  } else {
    const player = q.match(/^(strike rate|runs|bowling figures) (?:of |for )?(.+)$/)
    if (!player) return 'I cannot verify that question from this scorecard. Try the score, top scorer, bowling figures, partnership or over totals.'
    const bowling = player[1] === 'bowling figures'
    const person = (bowling ? s.bowlers : s.batters).find(p => p.name.toLowerCase() === player[2])
    if (!person) return 'No recorded figures for that player in this innings.'
    fact = bowling ? bowlingLine(person) : battingLine(person)
  }

  const options = [`${prefix} — ${fact}.`, `${fact}. (${prefix})`]
  const [answer] = await narrate('Choose the clearer cricket scorecard answer.', options, 1, report)
  return answer
}

export function askRoute(app, db) {
  app.post('/api/matches/:id/ask', async (req, res) => {
    const question = req.body?.question
    if (typeof question !== 'string' || !question.trim() || question.length > 300)
      return res.status(400).json({ error: 'Ask a question of 1 to 300 characters' })

    // Pin game and sequence so a new delivery cannot change half the answer.
    const { rows: [match] } = await db.query('SELECT * FROM matches WHERE id=$1', [req.params.id])
    if (!match) return res.status(404).json({ error: 'Unknown match' })
    const { rows } = await db.query(`
      SELECT innings, "over", striker, bowler, bat_runs, extra_runs, extra, wicket
      FROM balls WHERE match_id=$1 AND game_no=$2 AND seq<=$3 ORDER BY seq`,
      [match.id, match.game_no, match.last_seq])
    let source = 'scorecard'
    const answer = await answerQuestion(question, match, rows, value => { source = value })
    res.set('X-Answer-Source', source).json({ answer })
  })
}

import { score, ended } from '../../../shared/score.js'

export function label(b) {
  if (b.wicket) return 'W'
  if (b.extra === 'wide') return 'Wd'
  if (b.extra === 'no_ball') return 'Nb'
  return String(b.bat_runs)
}

export function describe(b) {
  if (b.commentary) return b.commentary
  if (b.wicket) return `Wicket! ${b.bowler} dismisses ${b.striker}.`
  if (b.extra !== 'none') return (b.extra === 'wide' ? 'Wide' : 'No-ball') + ' from ' + b.bowler + '.'
  if (b.bat_runs === 0) return 'Dot ball. No run added.'
  return `${b.striker} scores ${b.bat_runs} ${b.bat_runs === 1 ? 'run' : 'runs'}.`
}

export function applyBall(match, ball) {
  if (ball.match_id !== match.id || ball.seq <= match.last_seq) return match
  if (ball.seq !== match.last_seq + 1) throw Error('Missing delivery')
  const rollover = ball.game_no !== match.game_no
  const balls = rollover ? [ball] : [...match.balls, ball]
  const first = score(balls.filter(b => b.innings === 1))
  const second = score(balls.filter(b => b.innings === 2))
  const innings = ball.innings === 2 || ended(first, match.overs_limit) ? 2 : 1
  const target = innings === 2 ? first.runs + 1 : null
  return {
    ...match, innings, game_no: ball.game_no, balls, last_seq: ball.seq,
    first_seq: rollover ? ball.seq : match.first_seq,
    scorecard: { first, second, target },
    finished: innings === 2 && ended(second, match.overs_limit, target),
    summaries: rollover ? [] : match.summaries
  }
}

export function updateMatch(match, event) {
  if (event.match_id !== match.id) return match
  if (event.type === 'ball') return applyBall(match, event)
  if (event.type === 'commentary') {
    return { ...match, balls: match.balls.map(b => b.seq === event.seq ? { ...b, commentary: event.commentary } : b) }
  }
  if (event.type === 'summary' && event.game_no === match.game_no) {
    return { ...match, summaries: [...match.summaries.filter(s => s.innings !== event.innings), event] }
  }
  return match
}

export function numbered(balls) {
  let legal = 0
  return balls.map(b => {
    const number = Math.floor(legal / 6) + '.' + (legal % 6 + 1)
    if (b.extra === 'none') legal++
    return { ...b, number }
  })
}

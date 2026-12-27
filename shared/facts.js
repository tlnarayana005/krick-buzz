import { score } from './score.js'

export function inningsStats(balls) {
  const batting = new Map()
  const bowling = new Map()
  const overs = new Map()
  const falls = []
  let total = 0
  let partnership = 0
  for (const b of balls) {
    const runs = b.bat_runs + b.extra_runs
    total += runs
    partnership += runs
    const bat = batting.get(b.striker) ?? { name: b.striker, runs: 0, balls: 0 }
    bat.runs += b.bat_runs
    if (b.extra !== 'wide') bat.balls++
    batting.set(b.striker, bat)

    const bowler = bowling.get(b.bowler) ?? { name: b.bowler, runs: 0, legal: 0, wickets: 0 }
    bowler.runs += runs
    if (b.extra === 'none') bowler.legal++
    if (b.wicket) {
      bowler.wickets++
      falls.push({ name: b.striker, total, wicket: falls.length + 1 })
      partnership = 0
    }
    bowling.set(b.bowler, bowler)
    overs.set(b.over, (overs.get(b.over) ?? 0) + runs)
  }
  const batters = [...batting.values()].sort((a, b) => b.runs - a.runs)
  const bowlers = [...bowling.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
  const overTotals = [...overs].map(([over, runs]) => ({ over, runs }))
  const recent = overTotals.slice(-5)
  return {
    ...score(balls), batters, bowlers, falls, partnership, overTotals,
    recentRuns: recent.reduce((sum, over) => sum + over.runs, 0)
  }
}

export function battingLine(bat) {
  const rate = bat.balls ? (100 * bat.runs / bat.balls).toFixed(2) : 'unavailable'
  return `${bat.name} scored ${bat.runs} off ${bat.balls} balls (strike rate ${rate})`
}

export function bowlingLine(bowler) {
  const wickets = bowler.wickets === 1 ? '1 wicket' : bowler.wickets + ' wickets'
  return `${bowler.name} took ${wickets} for ${bowler.runs} runs in ${bowler.legal} legal balls`
}

export function highlightFacts(stats) {
  const best = [...stats.overTotals].sort((a, b) => b.runs - a.runs)[0]
  const lines = [
    `The innings ended at ${stats.runs}/${stats.wickets} in ${stats.overs} overs.`,
    battingLine(stats.batters[0]) + '.',
    `Over ${best.over} yielded ${best.runs} runs.`,
    bowlingLine(stats.bowlers[0]) + '.'
  ]
  if (stats.falls.length) lines.push(`The first wicket fell at ${stats.falls[0].total} runs.`)
  return lines
}

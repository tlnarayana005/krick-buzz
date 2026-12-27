export function score(balls) {
  let runs = 0, wickets = 0, legal = 0
  for (const ball of balls) {
    runs += ball.bat_runs + ball.extra_runs
    if (ball.wicket) wickets++
    if (ball.extra === 'none') legal++
  }
  const overs = Math.floor(legal / 6) + '.' + legal % 6
  return { runs, wickets, legal, overs }
}

export function ended(card, limit, target) {
  return card.wickets >= 10 || card.legal >= limit * 6 ||
    (target != null && card.runs >= target)
}

export function players(team, opponent, balls, card) {
  const last = balls.at(-1)
  let striker = team + ' 1'
  let partner = team + ' 2'
  if (last) {
    striker = last.wicket ? team + ' ' + (card.wickets + 2) : last.striker
    partner = last.non_striker
    // Automatic wide and no-ball penalties don't change ends.
    const swap = last.bat_runs % 2 === 1
    const overDone = last.extra === 'none' && card.legal % 6 === 0
    if (swap !== overDone) [striker, partner] = [partner, striker]
  }
  const bowler = opponent + ' ' + (7 + Math.floor(card.legal / 6) % 5)
  return { striker, partner, bowler }
}

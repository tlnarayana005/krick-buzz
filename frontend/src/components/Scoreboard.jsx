import React from 'react'
import { Activity } from 'lucide-react'
import { label } from '../state/match.js'
import { score } from '../../../shared/score.js'

function Crest({ first }) {
  return <svg aria-hidden="true" className="crest" viewBox="0 0 54 54">
    <circle cx="27" cy="27" r="26" fill={first ? '#ff8334' : '#ffd054'} stroke="#ffffff66" strokeWidth="2"/>
    {first ? <>
      <path fill="#9c321a" d="M5 15l19 10 4-7 5 2 6 1-8 6 18-12-6 13-10 5 8-1-12 8-2 6-5-8-10-6 8 1-10-6z"/>
      <path fill="#fff3d6" d="M5 13l17 10-3-5 8 6 2-7 10 4-7 1-3 5 19-14-4 8-12 8 10-4-14 12-15-12 11 4-15-9z"/>
    </> : <>
      <path fill="#995114" d="M9 10l11 4 7-5 7 5 11-4-2 13 3 8-8-2 3 7-14 11-14-11 3-7-8 2 3-8z"/>
      <path fill="#fff1af" d="M14 17l8 2 5-5 5 5 8-2-4 8-1 9-8 6-8-6-1-9z"/>
      <path fill="#924314" d="M16 22l9 3-1 3-4-1zm22 0-9 3 1 3 4-1zM22 31h10l-5 5z"/>
    </>}
  </svg>
}

export function Run({ ball }) {
  const value = label(ball)
  return <span className={'run run-' + value}>{value}</span>
}

export default function Scoreboard({ match, status }) {
  const { first, second, target } = match.scorecard
  const card = match.innings === 1 ? first : second
  const balls = match.balls.filter(b => b.innings === match.innings)
  const over = balls.filter(b => b.over === balls.at(-1)?.over)
  const now = score(over)
  const rate = card.legal ? (card.runs * 6 / card.legal).toFixed(2) : '—'
  let state = match.team_a + ' batting first'
  if (target) state = match.team_b + ' need ' + (target - second.runs) + ' from ' + (match.overs_limit * 6 - second.legal) + ' balls'
  if (match.finished) state = second.runs === first.runs ? 'Match tied' : (second.runs > first.runs ? match.team_b : match.team_a) + ' won'
  return <section className="hero" aria-label="Live scoreboard">
    <div className="hero-body">
      <div className="flex items-center gap-3 text-xs font-semibold">
        <span className={'status ' + (status === 'Live' ? 'online' : '')}><i/>{status}</span>
        <span>T20</span><span className="muted">•</span><span>Demo match</span>
      </div>
      <div className="teams">
        {[first, second].map((s,i) => <React.Fragment key={i}>
          {i === 1 && <span className="versus">vs</span>}
          <div className={'team ' + (match.innings === i + 1 ? 'batting' : '')}>
            <div className="team-name"><Crest first={!i}/>{i ? match.team_b : match.team_a}</div>
            {i === 1 && !target ? <div className="waiting">Yet to bat</div> :
            <div className="team-score">{s.runs}<span>/</span>{s.wickets} <small>({s.overs} ov)</small></div>}
          </div>
        </React.Fragment>)}
      </div>
      <div className="state"><span>{state}</span><span className="rate">CRR <b>{rate}</b></span></div>
    </div>
    <div className="over">
      <span className="flex items-center gap-2"><Activity size={17}/>This over</span>
      <div className="flex gap-2 flex-wrap items-center">{over.map(b => <Run ball={b} key={b.seq}/>)}
        {Array.from({ length: 6 - now.legal }, (_,i) => <span key={i} className="unplayed"/>)}
      </div>
      <b>{now.runs} {now.runs === 1 ? 'run' : 'runs'}</b>
    </div>
  </section>
}

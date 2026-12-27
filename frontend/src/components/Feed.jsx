import React, { useState } from 'react'
import { MessageSquare, List, Table2, Send, Sparkles } from 'lucide-react'
import { useLive, api } from '../state/store.js'
import { describe, numbered } from '../state/match.js'
import { inningsStats } from '../../../shared/facts.js'
import { Run } from './Scoreboard.jsx'

function Commentary({ balls }) {
  const [filter, select] = useState('All')
  const [limit, show] = useState(12)
  const entries = numbered(balls).reverse().filter(b => filter === 'All' ||
    (filter === 'Wickets' ? b.wicket : [4,6].includes(b.bat_runs)))
  return <>
    <div className="filters">{['All', 'Boundaries', 'Wickets'].map(f =>
      <button key={f} aria-pressed={filter === f} onClick={() => select(f)}>{f}</button>)}</div>
    {!entries.length && <p className="empty">{balls.length ? 'No ' + filter.toLowerCase() + ' yet.' : 'Waiting for the first ball.'}</p>}
    {entries.slice(0, limit).map(b => <article key={b.seq} className="delivery">
      <time>{b.number}</time><Run ball={b}/>
      <div><h3>{b.bowler} <span>to</span> {b.striker}</h3><p>{describe(b)}</p></div>
    </article>)}
    {entries.length > limit && <button className="more" onClick={() => show(limit + 20)}>Show older deliveries</button>}
  </>
}

function Details({ match, innings, balls }) {
  const stats = inningsStats(balls)
  const highlights = match.summaries.find(s => s.innings === innings)?.highlights
  if (!balls.length) return <p className="empty">Waiting for the first delivery.</p>
  return <div className="details">
    <table><thead><tr><th>Batting</th><th>R</th><th>B</th><th>SR</th></tr></thead>
      <tbody>{stats.batters.map(b => <tr key={b.name}><th>{b.name}</th><td>{b.runs}</td><td>{b.balls}</td>
        <td>{b.balls ? (b.runs * 100 / b.balls).toFixed(1) : '—'}</td></tr>)}</tbody></table>
    <p>Extras <b>{balls.reduce((total, b) => total + b.extra_runs, 0)}</b> · Total <b>{stats.runs}/{stats.wickets}</b> ({stats.overs} ov)</p>
    <table><thead><tr><th>Bowling</th><th>O</th><th>R</th><th>W</th></tr></thead>
      <tbody>{stats.bowlers.map(b => <tr key={b.name}><th>{b.name}</th><td>{Math.floor(b.legal / 6)}.{b.legal % 6}</td>
        <td>{b.runs}</td><td>{b.wickets}</td></tr>)}</tbody></table>
    {highlights && <section className="summary"><h3><Sparkles size={16}/> Innings highlights</h3>
      {highlights.map(text => <p key={text}>{text}</p>)}</section>}
  </div>
}

function Chat({ session, login, live }) {
  const messages = useLive(s => s.messages)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  async function send(e) {
    e.preventDefault()
    if (!session) return login()
    if (!text.trim() || !live || sending) return
    setSending(true)
    setError('')
    try {
      await api('matches/demo/chat', { text }, session.token)
      setText('')
    } catch (err) {
      if (err.status === 401) login()
      setError(err.message)
    } finally { setSending(false) }
  }
  return <div className="chat">
    <form className="entry" onSubmit={send}>
      <input aria-label="Chat message" placeholder="Join the conversation…" value={text} maxLength={500}
        onChange={e => setText(e.target.value)} disabled={!live || sending}/>
      <button disabled={!live || sending} aria-label={session ? 'Send message' : 'Sign in to chat'}>{session ? <Send size={18}/> : 'Sign in'}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {!messages.length && <p className="empty">No messages since you joined.</p>}
    <div aria-live="polite">{messages.slice().reverse().map(m => <article key={m.id}><b>{m.name}</b><p>{m.text}</p></article>)}</div>
  </div>
}

export default function Feed({ match, session, login, live }) {
  const [tab, open] = useState('Commentary')
  const [chosen, choose] = useState(null)
  const innings = chosen ?? match.innings
  const balls = match.balls.filter(b => b.innings === innings)
  return <section className="panel feed" id="feed">
    <div className="tabs">
      {[[List,'Commentary'], [Table2,'Scorecard'], [MessageSquare,'Fan chat']].map(([Icon,name]) =>
        <button key={name} aria-pressed={name === tab} onClick={() => open(name)}><Icon size={17}/>{name}</button>)}
    </div>
    {match.innings === 2 && tab !== 'Fan chat' && <div className="innings">
      {[match.team_a, match.team_b].map((team,i) => <button key={team} aria-pressed={innings === i + 1}
        onClick={() => choose(i + 1)}>{team}</button>)}</div>}
    {tab === 'Commentary' && <Commentary balls={balls}/>}
    {tab === 'Scorecard' && <Details match={match} innings={innings} balls={balls}/>}
    {tab === 'Fan chat' && <Chat session={session} login={login} live={live}/>}
  </section>
}

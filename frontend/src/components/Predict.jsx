import React, { useState } from 'react'
import { Check, Lock, Target } from 'lucide-react'
import { api } from '../state/store.js'

export default function Predict({ match, session, login, live, over }) {
  const [bucket, select] = useState('')
  const [saved, save] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const closed = over > match.overs_limit || match.finished
  async function submit() {
    if (!session) return login()
    setBusy(true)
    setError('')
    try {
      await api('matches/demo/predictions', { innings: match.innings, over, bucket }, session.token)
      save(bucket)
    } catch (err) {
      if (err.status === 401) login()
      setError(err.message)
    } finally { setBusy(false) }
  }
  return <section id="predict" className="panel side predict">
    <h2><Target className="green" size={22}/>Predict the over</h2>
    {closed ? <p>Predictions reopen next innings.</p> : <>
      <p>How many runs in <b>over {over}</b>?</p>
      <div className="choices">{['0-5','6-10','11+'].map(n => <button key={n} aria-pressed={n === bucket}
        disabled={!live || busy || !!saved} onClick={() => select(n)}>{n.replace('-', '–')}</button>)}</div>
      <button className="primary" disabled={!live || busy || !!saved || (!bucket && !!session)} onClick={submit}>
        {saved ? <><Check size={16}/>Locked in · {saved} runs</> : busy ? 'Submitting…' :
          session ? <><Lock size={15}/>Lock prediction</> : 'Sign in to predict'}</button>
      {error && <p role="alert">{error}</p>}
      <small>Exact +10 pts · Adjacent +3 pts</small>
    </>}
  </section>
}

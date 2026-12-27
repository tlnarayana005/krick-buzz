import React from 'react'
import { Trophy } from 'lucide-react'
import { useLive } from '../state/store.js'

export default function Standings() {
  const board = useLive(s => s.board)
  return <section id="standings" className="panel side standings">
    <h2><Trophy size={21} color="#c38308"/>Leaderboard</h2>
    {!board ? <p>Waiting for standings…</p> : board.error ? <p>Standings unavailable.</p> :
      !board.leaderboard.length ? <p>No points yet. Predict an over to join the leaderboard.</p> :
      <ol>{board.leaderboard.map((user,i) => <li key={user.user_id}><span>{i+1}</span>{user.name}<b>{user.points} pts</b></li>)}</ol>}
  </section>
}

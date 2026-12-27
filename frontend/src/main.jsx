import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Radio, Bell, BellRing, UserRound, Sparkles, Target, Trophy } from 'lucide-react'
import { connect, useLive } from './state/store.js'
import Scoreboard from './components/Scoreboard.jsx'
import Feed from './components/Feed.jsx'
import SignIn from './components/SignIn.jsx'
import Ask from './components/Ask.jsx'
import Predict from './components/Predict.jsx'
import Standings from './components/Standings.jsx'
import './styles/styles.css'

function App() {
  const { match, status, savedAt, alerts, error, cacheError } = useLive()
  const [session, setSession] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('fan')) } catch { return null }
  })
  const [auth, showAuth] = useState(false)
  const [notice, notify] = useState('')
  const [page, setPage] = useState(location.hash.slice(1) || 'match')
  const live = status === 'Live'
  useEffect(() => {
    function change() {
      const id = location.hash.slice(1) || 'match'
      setPage(id)
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView())
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  function remember(value) {
    setSession(value)
    try {
      if (value) sessionStorage.setItem('fan', JSON.stringify(value))
      else sessionStorage.removeItem('fan')
    } catch {}
  }
  function login() { remember(null); showAuth(true) }
  async function toggleAlerts() {
    if (alerts) {
      useLive.setState({ alerts: false })
      notify('Wicket alerts off.')
      return
    }
    try {
      if (!('Notification' in window) || !('serviceWorker' in navigator) || !import.meta.env.PROD)
        return notify('Wicket alerts need a supported browser and the built site on HTTPS or localhost.')
      if (await Notification.requestPermission() !== 'granted') return notify('Notification permission was not granted.')
      const registration = await navigator.serviceWorker.getRegistration()
      if (!registration) return notify('Notifications unavailable. Reload and try again.')
      useLive.setState({ alerts: true })
      notify('Wicket alerts on while this page is open.')
    } catch { notify('Wicket alerts unavailable in this browser.') }
  }

  const over = match ? (match.balls.filter(b => b.innings === match.innings).at(-1)?.over ?? 0) + 1 : 1
  const fan = { session, login, live }
  return <>
    <header id="match"><div className="wrap bar">
      <a href="#match" className="brand"><img src="/ball.svg" alt=""/>Krikbuzz<span>Live</span></a>
      <nav aria-label="Match navigation">
        {[[Radio,'Match centre','match'], [Sparkles,'Ask AI','ask'], [Target,'Predict','predict'], [Trophy,'Leaderboard','standings']]
          .map(([Icon,text,id]) => <a key={id} href={'#' + id} aria-current={page === id ? 'location' : undefined}>
            <Icon size={18}/>{text}</a>)}
      </nav>
      <div className="actions">
        <button className="icon" aria-pressed={alerts} aria-label="Wicket alerts" title="Wicket alerts" onClick={toggleAlerts}>
          {alerts ? <BellRing size={20}/> : <Bell size={20}/>}</button>
        <button className="signin" onClick={() => session ? remember(null) : login()}>
          <UserRound size={17}/>{session ? 'Sign out' : 'Sign in'}</button>
      </div>
    </div></header>
    <main className="wrap">
      {notice && <div className="banner" role="status">{notice}<button onClick={() => notify('')}>Dismiss</button></div>}
      {!match ? <div className="panel loading" role="status">
        <img src="/ball.svg" width="44" alt=""/>
        <h2>{error || (status === 'Offline' ? 'No saved match yet. Connect to load a match.' : 'Loading match…')}</h2>
        {error && <button className="primary" onClick={connect}>Retry</button>}
      </div> : <>
        {!live && <div className="banner" role="status">{status} · Saved score from {new Date(savedAt).toLocaleTimeString()}
          <button onClick={connect}>Retry</button></div>}
        {cacheError && <p role="alert">Device storage unavailable. This score may not be saved offline.</p>}
        <Scoreboard match={match} status={status}/>
        <div className="columns">
          <Feed key={match.game_no} match={match} {...fan}/>
          <aside>
            <Ask key={match.game_no} live={live}/>
            <Predict key={[match.game_no, match.innings, over, session?.user.id].join('-')} {...fan} match={match} over={over}/>
            <Standings/>
          </aside>
        </div>
      </>}
    </main>
    {auth && <SignIn close={() => showAuth(false)} signedIn={remember}/>}
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => useLive.setState({ cacheError: true }))
}
connect()

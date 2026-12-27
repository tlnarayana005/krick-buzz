import { create } from 'zustand'
import { updateMatch, describe } from './match.js'

const key = 'krikbuzz-demo-v1'
let saved
try { saved = JSON.parse(localStorage.getItem(key)) } catch {}

export const useLive = create(() => ({
  match: saved?.match, savedAt: saved?.savedAt, status: navigator.onLine ? 'Connecting' : 'Offline',
  error: '', messages: [], board: null, alerts: false, cacheError: false
}))

const set = useLive.setState
const get = useLive.getState

function save(match) {
  const savedAt = Date.now()
  set({ match, savedAt })
  try { localStorage.setItem(key, JSON.stringify({ match, savedAt })) }
  catch { set({ cacheError: true }) }
}

export async function api(path, body, token) {
  const headers = {}
  if (token) headers.Authorization = 'Bearer ' + token
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch('/api/' + path, {
    headers, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000), cache: 'no-store'
  })
  const result = await res.json()
  if (!res.ok) {
    const error = Error(result.error || 'Request failed')
    error.status = res.status
    throw error
  }
  const source = res.headers.get('X-Answer-Source')
  return source ? { ...result, source } : result
}

function receive(event, connectedAt) {
  const { match, messages, board, alerts } = get()
  if (event.match_id !== match.id) return
  if (event.type === 'chat') {
    if (!messages.some(m => m.id === event.id)) set({ messages: [...messages.slice(-79), event] })
    return
  }
  if (event.type === 'leaderboard') {
    if (event.game_no === match.game_no && (!board || event.through >= board.through)) set({ board: event })
    return
  }
  const next = updateMatch(match, event)
  if (next === match) return
  if (next.game_no !== match.game_no) set({ board: null })
  save(next)
  if (alerts && event.type === 'ball' && event.wicket && Date.parse(event.emitted_at) >= connectedAt) {
    navigator.serviceWorker.ready.then(reg => reg.showNotification('Wicket!', {
      body: describe(event), icon: '/ball.svg', tag: 'wicket-' + event.seq
    })).catch(() => set({ alerts: false }))
  }
}

let socket, timer, failures = 0, generation = 0

export async function connect() {
  const attempt = ++generation
  clearTimeout(timer)
  socket?.close()
  if (!navigator.onLine) return set({ status: 'Offline', error: '' })
  set({ status: 'Connecting', error: '' })
  function retry(error) {
    if (attempt !== generation) return
    set({ status: 'Reconnecting', error })
    const delay = Math.min(15000, 800 * 2 ** failures++) + Math.random() * 500
    timer = setTimeout(connect, delay)
  }
  try {
    const { matches } = await api('matches')
    const match = matches.find(m => m.id === 'demo')
    if (!match) throw Error('No demo match is available.')
    // Only fetch this game. The socket will replay commits newer than the snapshot.
    const since = match.first_seq ? match.first_seq - 1 : match.last_seq
    const { balls } = await api('matches/demo/balls?since=' + since)
    if (attempt !== generation) return
    match.balls = balls.filter(b => b.game_no === match.game_no && b.seq <= match.last_seq)
    if (match.balls.length !== match.last_seq - since) throw Error('Incomplete scorecard.')
    save(match)
    set({ board: null })
    api('matches/demo/leaderboard').then(board => {
      if (attempt === generation) receive({ ...board, match_id: 'demo', type: 'leaderboard' })
    }).catch(() => {
      if (attempt === generation && !get().board) set({ board: { error: true, through: 0 } })
    })

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(protocol + '//' + location.host + '/ws?matchId=demo&since=' + match.last_seq)
    let connectedAt
    socket = ws
    ws.onopen = () => {
      if (attempt !== generation) return
      failures = 0
      connectedAt = Date.now()
      set({ status: 'Live', error: '' })
    }
    ws.onmessage = e => {
      if (attempt !== generation) return
      try { receive(JSON.parse(e.data), connectedAt) } catch { ws.close() }
    }
    ws.onclose = () => retry('Live connection interrupted.')
  } catch (error) {
    retry(error.message)
  }
}

window.addEventListener('online', connect)
window.addEventListener('offline', connect)
window.addEventListener('pageshow', e => { if (e.persisted) connect() })

import WebSocket from 'ws'

const host = '127.0.0.1:' + (process.env.PORT ?? 3000)
const response = await fetch('http://' + host + '/api/matches')
if (!response.ok) throw Error('Matches request failed: ' + response.status)
const { matches } = await response.json()
let cursor = matches.find(match => match.id === 'demo').last_seq
const socket = new WebSocket('ws://' + host + '/ws?matchId=demo&since=' + cursor)
let count = 0

const timer = setTimeout(() => {
  console.error('Timed out waiting for three balls. Check the running server version.')
  socket.terminate()
}, 12000)

socket.on('message', data => {
  const ball = JSON.parse(data)
  if (ball.type !== 'ball') return
  if (ball.seq !== cursor + 1) {
    console.error('Expected', cursor + 1, 'received', ball.seq)
    socket.close()
    return
  }
  cursor = ball.seq
  console.log('Ball', cursor, ball.striker, ball.wicket ? 'OUT' : ball.bat_runs + ball.extra_runs + ' runs')
  if (++count === 3) socket.close()
})
socket.on('error', error => console.error(error.message))
socket.on('close', () => {
  clearTimeout(timer)
  if (count !== 3) process.exitCode = 1
})

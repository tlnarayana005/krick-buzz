import test from 'node:test'
import assert from 'node:assert/strict'
import { score, ended, players } from '../score.js'

const dot = { bat_runs: 0, extra_runs: 0, extra: 'none', wicket: false, striker: 'A 1', non_striker: 'A 2' }
const single = { ...dot, bat_runs: 1 }
const wide = { ...dot, extra: 'wide', extra_runs: 1 }

test('empty innings', () => {
  assert.deepEqual(score([]), { runs: 0, wickets: 0, legal: 0, overs: '0.0' })
})

test('wide and no-ball add extras without advancing the over', () => {
  const noBall = { ...wide, extra: 'no_ball', bat_runs: 4 }
  const balls = [wide, noBall, single, { ...dot, wicket: true }]
  assert.deepEqual(score(balls), { runs: 7, wickets: 1, legal: 2, overs: '0.2' })
})

test('a sixth legal delivery rolls the over to 1.0', () => {
  const balls = Array(5).fill(dot)
  assert.equal(score([...balls, wide]).overs, '0.5')
  assert.equal(score([...balls, wide, dot]).overs, '1.0')
})

test('chase can finish on a wide', () => {
  assert.equal(ended(score([single]), 20, 2), false)
  assert.equal(ended(score([single, wide]), 20, 2), true)
})

test('all out and overs limit both close an innings', () => {
  assert.ok(ended(score(Array(10).fill({ ...dot, wicket: true })), 20))
  assert.ok(ended(score(Array(6).fill(dot)), 1))
})

test('odd run and change of over cancel the strike swap', () => {
  const balls = [...Array(5).fill(dot), single]
  assert.equal(players('A', 'B', balls, score(balls)).striker, 'A 1')
  assert.equal(players('A', 'B', [single], score([single])).striker, 'A 2')
})

test('wicket brings in next batter', () => {
  const balls = [{ ...dot, wicket: true }]
  assert.equal(players('A', 'B', balls, score(balls)).striker, 'A 3')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { pointsFor } from '../../src/routes/predictions.js'
import { moderationDecision } from '../../src/routes/chat.js'
import { tick } from '../../src/match/simulator.js'

test('all nine bucket pairs including boundaries', () => {
  for (const [runs, expected] of [
    [0, [10, 3, 0]], [5, [10, 3, 0]], [6, [3, 10, 3]],
    [10, [3, 10, 3]], [11, [0, 3, 10]], [28, [0, 3, 10]]
  ]) {
    assert.deepEqual(['0-5', '6-10', '11+'].map(b => pointsFor(b, runs)), expected)
  }
})

test('moderation accepts only an explicit verdict and blocks safety refusals', () => {
  const result = text => ({ candidates: [{ finishReason: 'STOP' }], text })
  assert.equal(moderationDecision(result('"ALLOW"')), true)
  assert.equal(moderationDecision(result('"BLOCK"')), false)
  assert.equal(moderationDecision({ promptFeedback: { blockReason: 'SAFETY' } }), false)
  assert.equal(moderationDecision({ candidates: [{ finishReason: 'SAFETY' }] }), false)
  assert.throws(() => moderationDecision(result('invalid')))
  assert.throws(() => moderationDecision(result('"unknown"')))
  assert.throws(() => moderationDecision({}))
})

function delivery(extra = 'none', bat_runs = 0) {
  return { extra, bat_runs, extra_runs: extra === 'none' ? 0 : 1, innings: 1,
    over: 1, match_id: 'demo', game_no: 1, striker: 'A 1', non_striker: 'A 2' }
}

function simulation(history, next, fail = false) {
  const log = []
  const match = { id: 'demo', game_no: 1, innings: next.innings, team_a: 'A',
    team_b: 'B', overs_limit: 20, last_seq: history.length }
  const db = {
    async connect() { return db },
    release() {},
    async query(sql, args) {
      if (sql.includes('FROM matches') && sql.includes('FOR UPDATE')) return { rows: [match] }
      if (sql.includes('next_ball_at <=')) return { rowCount: 1 }
      if (sql.includes('FROM balls')) return { rows: history }
      if (sql.includes('INSERT INTO balls')) return { rows: [{ ...next, seq: history.length + 1 }] }
      if (sql.includes('UPDATE predictions')) log.push(args.slice(4))
      if (sql.includes('UPDATE matches') && fail) throw Error('forced failure')
      if (['COMMIT', 'ROLLBACK'].includes(sql)) log.push(sql)
      return { rows: [] }
    }
  }
  return { db, log }
}

test('wide after five balls keeps over open, sixth legal delivery includes extras', async () => {
  const five = Array(5).fill(delivery('none', 1))
  const wide = delivery('wide')
  const open = simulation(five, wide)
  await tick(open.db, 'demo')
  assert.deepEqual(open.log, ['COMMIT'])
  const complete = simulation([...five, wide], delivery())
  await tick(complete.db, 'demo')
  assert.deepEqual(complete.log, [[3, 10, 3], 'COMMIT'])
})

test('a successful chase on a wide settles a partial over', async () => {
  const { db, log } = simulation([delivery()], { ...delivery('wide'), innings: 2 })
  await tick(db, 'demo')
  assert.deepEqual(log, [[10, 3, 0], 'COMMIT'])
})

test('failed match update rolls back scoring and emits nothing', async () => {
  const { db, log } = simulation(Array(5).fill(delivery()), delivery(), true)
  await assert.rejects(tick(db, 'demo', () => log.push('published')), /forced failure/)
  assert.deepEqual(log, [[10, 3, 0], 'ROLLBACK'])
})

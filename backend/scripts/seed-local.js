import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { pool } from '../src/database/db.js'
import { hashPassword } from '../src/routes/auth.js'

const url = new URL(process.env.DATABASE_URL)
if (process.env.NODE_ENV === 'production' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  throw Error('Local development database required')

const accounts = []
const db = await pool.connect()
try {
  await db.query('BEGIN')
  for (const role of ['fan', 'admin']) {
    const email = role + '@krikbuzz.test'
    const password = randomBytes(18).toString('base64url')
    const result = await db.query(`
      INSERT INTO users(email, name, password_hash, role) VALUES ($1,$2,$3,$4)
      ON CONFLICT (email) DO NOTHING RETURNING id`, [email, 'Demo ' + role, await hashPassword(password), role])
    if (!result.rowCount) throw Error('Test account already exists. No existing accounts were changed.')
    accounts.push({ email, password, role })
  }
  await mkdir('.local', { recursive: true })
  await writeFile('.local/test-logins.json', JSON.stringify(accounts, null, 2), { flag: 'wx', mode: 0o600 })
  await db.query('COMMIT')
  console.log('Local test accounts created. Credentials are in the ignored .local/test-logins.json file.')
} catch (error) {
  await db.query('ROLLBACK')
  throw error
} finally {
  db.release()
  await pool.end()
}

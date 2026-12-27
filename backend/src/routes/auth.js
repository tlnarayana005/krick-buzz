import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
const hashToken = token => createHash('sha256').update(token).digest('hex')

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt, 64)
  return salt + ':' + key.toString('hex')
}

async function issueToken(db, user) {
  const token = randomBytes(32).toString('hex')
  await db.query('INSERT INTO sessions(token_hash,user_id) VALUES ($1,$2)', [hashToken(token), user.id])
  return { token, user }
}

function credentials(body) {
  const { email, password } = body ?? {}
  if (typeof email !== 'string' || typeof password !== 'string') return
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254) return
  if (password.length < 8 || password.length > 128) return
  return { email: email.trim().toLowerCase(), password }
}

export function authRoutes(app, db) {
  app.post('/api/auth/signup', async (req, res) => {
    const input = credentials(req.body)
    const name = req.body?.name
    if (!input || typeof name !== 'string' || !name.trim() || name.length > 80)
      return res.status(400).json({ error: 'Invalid name, email or password' })

    const result = await db.query(`
      INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3)
      ON CONFLICT (email) DO NOTHING RETURNING id,email,name,role`,
      [input.email, name.trim(), await hashPassword(input.password)])
    if (!result.rowCount) return res.status(409).json({ error: 'Email already registered' })
    res.status(201).json(await issueToken(db, result.rows[0]))
  })

  app.post('/api/auth/login', async (req, res) => {
    const input = credentials(req.body)
    if (!input) return res.status(400).json({ error: 'Invalid input' })
    const { rows: [user] } = await db.query(
      'SELECT id,email,name,role,password_hash FROM users WHERE email=$1', [input.email])
    const [salt, expected] = user?.password_hash.split(':') ?? ['missing']
    const key = await derive(input.password, salt, 64)
    if (!user || !timingSafeEqual(key, Buffer.from(expected, 'hex')))
      return res.status(401).json({ error: 'Invalid credentials' })
    delete user.password_hash
    res.json(await issueToken(db, user))
  })
}

export async function requireUser(req, res, next) {
  const token = /^Bearer ([a-f0-9]{64})$/i.exec(req.get('authorization'))?.[1]
  if (!token) return res.status(401).json({ error: 'Login required' })
  const result = await req.app.locals.db.query(`
    SELECT users.id, name, role FROM sessions JOIN users ON users.id=sessions.user_id
    WHERE token_hash=$1 AND expires_at > now()`, [hashToken(token)])
  if (!result.rowCount) return res.status(401).json({ error: 'Invalid session' })
  req.user = result.rows[0]
  next()
}

export function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin required' })
  next()
}

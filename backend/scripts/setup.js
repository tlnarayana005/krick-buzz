import { pool, setup } from '../src/database/db.js'

try {
  await setup(pool)
} finally {
  await pool.end()
}

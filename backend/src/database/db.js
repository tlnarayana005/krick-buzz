import pg from 'pg'
import { readFile } from 'node:fs/promises'

if (!process.env.DATABASE_URL) throw Error('Set DATABASE_URL before starting')
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

export async function setup(client) {
  const { rows: [state] } = await client.query("SELECT to_regclass('matches') AS existing")
  if (state.existing) {
    // A redeploy must never reset the live sequence or recreate demo data.
    const demo = await client.query("SELECT last_seq FROM matches WHERE id='demo'")
    if (!demo.rowCount) throw Error('Existing schema has no demo match. Check DATABASE_URL.')
    return
  }
  const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8')
  await client.query(schema)
}


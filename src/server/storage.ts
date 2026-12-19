import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const databaseFile = 'hut.sqlite'

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const platformMigrations = [`
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY CHECK (id BETWEEN 1 AND 2),
    handle TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL
  ) STRICT;
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL,
    device TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id, expires_at);
`]

export function migrate(db: DatabaseSync, id: string, migrations: readonly string[]): void {
  transaction(db, () => {
    const row = db.prepare('SELECT max(version) AS version FROM plugin_migrations WHERE plugin = ?').get(id)
    const applied = Number(row?.version ?? 0)
    if (applied > migrations.length) throw new Error(`数据库的 ${id} 版本较新，请升级小屋后再启动`)
    for (let index = applied; index < migrations.length; index++) {
      db.exec(migrations[index])
      db.prepare('INSERT INTO plugin_migrations (plugin, version, applied_at) VALUES (?, ?, ?)').run(id, index + 1, Date.now())
    }
  })
}

export async function openDatabase(folder: string): Promise<DatabaseSync> {
  await mkdir(folder, { recursive: true })
  const db = new DatabaseSync(join(folder, databaseFile), { timeout: 5000 })
  try {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS plugin_migrations (
        plugin TEXT NOT NULL, version INTEGER NOT NULL, applied_at INTEGER NOT NULL,
        PRIMARY KEY (plugin, version)
      ) STRICT;
    `)
    migrate(db, 'platform', platformMigrations)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

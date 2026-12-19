import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { openDatabase } from '../dist/server/src/server/storage.js'
import { initializeAccounts } from '../dist/server/src/server/accounts.js'
import { readConfig } from '../dist/server/src/server/config.js'

export async function workspace(t) {
  const parent = await realpath(tmpdir())
  const dir = await mkdtemp(join(parent, 'xiaowu-test-'))
  const closers = []
  t.after(async () => {
    for (const close of closers.reverse()) await close()
    const child = relative(parent, await realpath(dir))
    if (!child.startsWith('xiaowu-test-') || child.includes(sep)) throw new Error('Unexpected test directory')
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 })
  })
  return { dir, close: callback => closers.push(callback) }
}

export async function seed(dataDir) {
  const accounts = [
    { handle: 'pear', name: '小梨', password: randomUUID() },
    { handle: 'willow', name: '阿柳', password: randomUUID() },
  ]
  const db = await openDatabase(dataDir)
  try { await initializeAccounts(db, accounts) }
  finally { db.close() }
  return accounts
}

export async function ephemeralConfig() {
  const config = await readConfig(new URL('../config/example.yaml', import.meta.url))
  config.server.port = 0
  return config
}


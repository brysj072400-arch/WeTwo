import { access } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { DatabaseSync } from 'node:sqlite'
import { Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import { checkAccount, initializeAccounts, resetPassword } from './accounts.js'
import { assertPassword } from './auth.js'
import { configPath, dataPath, readConfig, webPath } from './config.js'
import { createBackupIdentity, makeBackup, restoreBackup } from './ops/backup.js'
import { databaseFile, openDatabase } from './storage.js'

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  output: { type: 'string' }, recipient: { type: 'string' }, identity: { type: 'string' },
  input: { type: 'string' }, target: { type: 'string' }, handle: { type: 'string' },
} })
function need(key: keyof typeof values): string {
  const value = values[key]
  if (!value) throw new Error(`请提供 --${key}`)
  return value
}

async function withPrompts<T>(work: (ask: (question: string, secret?: boolean) => Promise<string>) => Promise<T>): Promise<T> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('请在本机交互式终端中设置账号和密码')
  let muted = false
  const output = new Writable({ write(chunk, _encoding, done) {
    if (!muted) process.stdout.write(chunk)
    done()
  } })
  const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 })
  const controller = new AbortController()
  terminal.on('SIGINT', () => controller.abort())
  try {
    return await work(async (question, secret = false) => {
      if (!secret) return (await terminal.question(question, { signal: controller.signal })).trim()
      process.stdout.write(question)
      muted = true
      try { return await terminal.question('', { signal: controller.signal }) }
      finally { muted = false; process.stdout.write('\n') }
    })
  } finally { terminal.close() }
}

async function prepareAccount(ask: (question: string, secret?: boolean) => Promise<string>, index: number) {
  const handle = (await ask(`第 ${index} 位的账号名（用于登录） `)).toLowerCase()
  const name = await ask(`第 ${index} 位的昵称 `)
  const password = await ask('密码（15 字以上，输入隐藏） ', true)
  if (password !== await ask('再输入一次密码 ', true)) throw new Error('两次密码不同，请重新运行设置')
  const account = { handle, name, password }
  checkAccount(account)
  return account
}

async function doctor() {
  const config = await readConfig()
  console.log(`配置有效 ${configPath()}`)
  console.log(`Node.js ${process.version} · SQLite ${process.versions.sqlite}`)
  await access(join(webPath, 'index.html'))
  const path = join(dataPath(), databaseFile)
  await access(path).catch(() => { throw new Error(`尚未初始化 ${path}，请运行 npm run setup`) })
  const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 })
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('数据库检查失败')
    if (Number(db.prepare('SELECT count(*) AS count FROM accounts').get()?.count) !== 2) throw new Error('请运行 npm run setup 创建两个账号')
    console.log(`两个账号与 SQLite 检查通过 ${path}`)
  } finally { db.close() }
  console.log(`已启用插件 ${Object.entries(config.plugins).filter(([, plugin]) => plugin.enabled).map(([id]) => id).join(', ') || '无'}`)
  try {
    const health = await fetch(`http://127.0.0.1:${config.server.port}/api/health`, { signal: AbortSignal.timeout(1500) })
    console.log(health.ok ? '本机服务健康' : `本机服务返回 HTTP ${health.status}`)
  } catch { console.log('本机服务当前未启动，可运行 npm start') }
  console.log(`HTTPS 入口 ${config.server.httpsOrigins.join('、') || '未配置，当前可通过本机地址访问'}`)
}

try {
  switch (positionals[0]) {
    case 'setup': {
      await readConfig()
      const db = await openDatabase(dataPath())
      try {
        if (db.prepare('SELECT id FROM accounts LIMIT 1').get()) throw new Error('小屋已创建账号，可用 reset-password 重置密码')
        await withPrompts(async ask => initializeAccounts(db, [await prepareAccount(ask, 1), await prepareAccount(ask, 2)]))
      } finally { db.close() }
      console.log('两个账号已建立，可启动小屋或刷新登录页。')
      break
    }
    case 'reset-password': {
      const handle = need('handle').trim().toLowerCase()
      const db = await openDatabase(dataPath())
      try {
        await withPrompts(async ask => {
          const password = await ask('新密码（输入隐藏） ', true)
          assertPassword(password)
          if (password !== await ask('再输入一次新密码 ', true)) throw new Error('两次密码不同')
          await resetPassword(db, handle, password)
        })
      } finally { db.close() }
      console.log('密码已更新，此账号的旧设备会话已撤销。')
      break
    }
    case 'doctor': await doctor(); break
    case 'backup-key': {
      const path = resolve(need('identity'))
      const publicKey = await createBackupIdentity(path)
      console.log(`备份公钥 ${publicKey}\n恢复私钥已写入 ${path}，请把文件放到独立于备份的位置。`)
      break
    }
    case 'backup': {
      const output = need('output')
      const count = await makeBackup(dataPath(), configPath(), output, need('recipient'))
      console.log(`加密备份已完成（${count} 张照片） ${resolve(output)}`)
      break
    }
    case 'restore': {
      const count = await restoreBackup(need('input'), need('identity'), need('target'))
      console.log(`恢复已完成（${count} 张照片） ${resolve(need('target'))}`)
      break
    }
    default: throw new Error('命令可用 setup、reset-password、doctor、backup-key、backup、restore')
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}


import type { DatabaseSync } from 'node:sqlite'
import { assertPassword, handlePattern, hashPassword } from './auth.js'
import { transaction } from './storage.js'

export interface AccountSeed { handle: string; name: string; password: string }
export function checkAccount(account: AccountSeed): void {
  if (!new RegExp(handlePattern).test(account.handle)) throw new Error('账号名需要 2 到 24 个小写英文字母、数字、下划线或连字符')
  if (!account.name.trim() || Array.from(account.name).length > 24 || /[\x00-\x1F\x7F]/.test(account.name)) throw new Error('昵称需要 1 到 24 个可显示字符')
  assertPassword(account.password)
}

export async function initializeAccounts(db: DatabaseSync, accounts: [AccountSeed, AccountSeed]): Promise<void> {
  for (const account of accounts) checkAccount(account)
  if (accounts[0].handle === accounts[1].handle) throw new Error('两个人需要不同账号名')
  if (accounts[0].password === accounts[1].password) throw new Error('请给两个人设置不同密码')
  const hashes = await Promise.all(accounts.map(account => hashPassword(account.password)))
  transaction(db, () => {
    if (db.prepare('SELECT id FROM accounts LIMIT 1').get()) throw new Error('小屋已创建账号，可用 reset-password 重置密码')
    for (const [index, account] of accounts.entries()) db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?)').run(index + 1, account.handle, account.name.trim(), hashes[index])
  })
}

export async function resetPassword(db: DatabaseSync, handle: string, password: string): Promise<void> {
  assertPassword(password)
  const hashed = await hashPassword(password)
  transaction(db, () => {
    const account = db.prepare('SELECT id FROM accounts WHERE handle = ?').get(handle)
    if (!account) throw new Error('该账号不存在')
    db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(hashed, account.id)
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(account.id)
  })
}

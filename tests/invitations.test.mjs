import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('邀请文案非空、简短、不重复，且不含外部链接', async () => {
  const lines = JSON.parse(await readFile(new URL('../plugins/aurora/invitations.json',import.meta.url), 'utf8'))
  assert.ok(Array.isArray(lines) && lines.length > 1)
  const accepted = new Set()
  for(const line of lines) {
    assert.equal(typeof line,'string')
    assert.ok(line.trim() && Array.from(line).length <= 26 && line.trim()===line, '每条邀请写成 1 至 26 字的短句')
    assert.doesNotMatch(line, /[\r\n<>]|https?:\/\//i)
    const key = line.replace(/[，。、！？,.!?\s]/g,'')
    assert.ok(key && !accepted.has(key),'请写一句新的邀请')
    accepted.add(key)
  }
})

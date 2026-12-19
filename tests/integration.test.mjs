import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { access, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'
import sharp from 'sharp'
import { createApp } from '../dist/server/src/server/app.js'
import { configPath, readConfig } from '../dist/server/src/server/config.js'
import { createBackupIdentity, makeBackup, restoreBackup } from '../dist/server/src/server/ops/backup.js'
import { calendarDay } from '../dist/server/src/shared/protocol.js'
import { seed, workspace } from './support.mjs'

const host = '127.0.0.1:4321'
const origin = `http://${host}`
function client(app, remoteHost = host, remoteOrigin = origin) {
  let cookie = ''
  let csrf = ''
  const send = async (method, url, payload, headers = {}) => {
    const response = await app.inject({ method, url, payload, headers: { host: remoteHost,
      ...(method !== 'GET' && method !== 'HEAD' ? { origin: remoteOrigin, 'x-csrf-token': csrf } : {}),
      ...(cookie ? { cookie } : {}), ...headers } })
    return response
  }
  const login = async ({ handle, password }) => {
    const response = await send('POST', '/api/auth/login', { handle, password })
    assert.equal(response.statusCode, 200, response.payload)
    const header = response.headers['set-cookie']
    assert.equal(typeof header, 'string')
    cookie = header.split(';')[0]
    const data = (await send('GET', '/api/bootstrap')).json()
    csrf = data.csrf
    assert.equal(data.user.handle, handle)
    return header
  }
  return { send, login, injectCookie(value) { cookie = value.split(';')[0] } }
}
async function upload(who, bytes, name, caption, clientId = randomUUID()) {
  const form = new FormData()
  form.set('day', '2025-03-10')
  form.set('caption', caption)
  form.set('clientId', clientId)
  form.set('photo', new Blob([bytes], { type: 'application/octet-stream' }), name)
  const response = new Response(form)
  return who.send('POST', '/api/gallery/', Buffer.from(await response.arrayBuffer()), { 'content-type': response.headers.get('content-type') })
}

test('手机入口在脚本加载前提供启动状态，并按客户端能力传输压缩脚本', async t => {
  const { dir, close } = await workspace(t)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const visitor = client(app)
  const page = await visitor.send('GET', '/')
  assert.match(page.payload, /class="startup-screen"/)
  const bundle = page.payload.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1]
  assert.ok(bundle)
  const plain = await visitor.send('GET', bundle)
  const compressed = await visitor.send('GET', bundle, undefined, { 'accept-encoding': 'br, gzip' })
  assert.equal(plain.statusCode, 200)
  assert.equal(compressed.statusCode, 200)
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.match(compressed.headers['content-type'], /javascript/)
  assert.match(compressed.headers.vary, /accept-encoding/i)
  assert.ok(compressed.rawPayload.length < plain.rawPayload.length / 2)
  assert.ok(gunzipSync(compressed.rawPayload).equals(plain.rawPayload), 'gzip variant must match the final browser bundle')
})

test('双人留言、纪念日、HEIC、私密媒体及加密恢复', { timeout: 30_000 }, async t => {
  const { dir: folder, close } = await workspace(t)
  const dataDir = join(folder, 'data')
  const accounts = await seed(dataDir)
  const { app } = await createApp({ dataDir })
  let restoredApp
  close(async () => { await restoredApp?.close(); await app.close() })
  const first = client(app)
  const second = client(app)
  const stranger = client(app)
  const firstSession = await first.login(accounts[0])
  await second.login(accounts[1])
  assert.match(firstSession, /HttpOnly; SameSite=Strict/i)
  assert.equal((await stranger.send('GET', '/api/messages/')).statusCode, 401)
  assert.equal((await stranger.send('GET', '/api/updates')).statusCode, 401)
  assert.equal((await first.send('POST', '/api/messages/', { text: '跨站请求', clientId: randomUUID() }, { origin: 'https://unrelated.invalid' })).statusCode, 403)
  assert.equal((await first.send('POST', '/api/messages/', { text: '无效令牌', clientId: randomUUID() }, { 'x-csrf-token': '' })).statusCode, 403)
  const draft = { text: '今晚见，路上慢一点。', clientId: randomUUID() }
  const messageReceipt = '/api/messages/receipts/' + draft.clientId
  assert.deepEqual((await first.send('GET', messageReceipt)).json(), { item: null })
  const posted = await first.send('POST', '/api/messages/', draft)
  assert.equal(posted.statusCode, 201, posted.payload)
  assert.equal((await first.send('POST', '/api/messages/', draft)).statusCode, 200)
  const id = posted.json().id
  assert.equal((await first.send('GET', messageReceipt)).json().item.id, id)
  assert.equal((await first.send('GET', '/api/messages/')).json().items[0].clientId, draft.clientId)
  assert.deepEqual((await second.send('GET', messageReceipt)).json(), { item: null })
  assert.equal((await stranger.send('GET', messageReceipt)).statusCode, 401)
  const read = await second.send('GET', '/api/messages/')
  assert.equal(read.headers['cache-control'], 'private, no-store')
  assert.equal(read.json().unread, 1)
  assert.equal(read.json().items[0].text, draft.text)
  assert.equal(Object.hasOwn(read.json().items[0], 'clientId'), false)
  const partnerIdentity = (await second.send('GET', '/api/bootstrap')).json().user
  assert.deepEqual((await second.send('GET', '/api/messages/notification-state/v1')).json(), {
    accountId: partnerIdentity.id,
    latestUnreadId: id,
  })
  assert.equal((await second.send('DELETE', `/api/messages/${id}`)).statusCode, 403)
  assert.equal((await first.send('POST', '/api/messages/read', { ids: [id] })).json().unread, 0)
  assert.equal((await first.send('GET', '/api/messages/')).json().items[0].readAt, null)
  assert.equal((await second.send('POST', '/api/messages/read', { ids: [id] })).json().unread, 0)
  assert.deepEqual((await second.send('GET', '/api/messages/notification-state/v1')).json(), {
    accountId: partnerIdentity.id,
    latestUnreadId: null,
  })
  assert.ok((await first.send('GET', '/api/messages/')).json().items[0].readAt)

  const together = await first.send('PATCH', '/api/dashboard/dates', { togetherSince: '2025-03-09' })
  assert.equal(together.statusCode, 200, together.payload)
  assert.equal(together.json().today, calendarDay(new Date(), 'Asia/Shanghai'))
  assert.equal((await second.send('PATCH', '/api/dashboard/dates', { nextVisit: '2027-01-01' })).json().togetherSince, '2025-03-09')
  assert.equal((await first.send('PATCH', '/api/dashboard/dates', { togetherSince: '2025-02-30' })).statusCode, 400)
  assert.equal((await first.send('POST', '/api/dashboard/milestones', { title: '第一次旅行', day: '2024-02-29', yearly: true })).json().milestones[0].title, '第一次旅行')
  assert.equal((await first.send('POST', '/api/interactions/nudge')).statusCode, 200)
  const receivedAt = (await second.send('GET', '/api/interactions/')).json().receivedAt
  assert.ok(receivedAt)
  assert.equal((await stranger.send('GET', '/api/messages/notification-state/v2')).statusCode, 401)
  assert.deepEqual((await second.send('GET', '/api/messages/notification-state/v2')).json(), {
    accountId: partnerIdentity.id, latestUnreadId: null, latestNudgeAt: receivedAt,
  })
  assert.equal((await first.send('GET', '/api/messages/notification-state/v2')).json().latestNudgeAt, null)
  assert.equal((await first.send('POST', '/api/interactions/nudge')).statusCode, 429)

  const jpg = await sharp({ create: { width: 320, height: 200, channels: 3, background: '#bf7584' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
  const heic = await readFile(new URL('./photo-fixture.heic', import.meta.url))
  const clientId = randomUUID()
  const photoReceipt = '/api/gallery/receipts/' + clientId
  assert.deepEqual((await first.send('GET', photoReceipt)).json(), { item: null })
  const firstPhoto = await upload(first, jpg, 'photo.jpg', '傍晚', clientId)
  assert.equal(firstPhoto.statusCode, 201, firstPhoto.payload)
  assert.deepEqual((await first.send('GET', photoReceipt)).json().item, firstPhoto.json())
  assert.deepEqual((await second.send('GET', photoReceipt)).json(), { item: null })
  assert.equal((await stranger.send('GET', photoReceipt)).statusCode, 401)
  assert.equal((await upload(first, jpg, 'photo.jpg', '傍晚', clientId)).json().id, firstPhoto.json().id)
  const applePhoto = await upload(first, heic, 'photo.heic', '窗边')
  assert.equal(applePhoto.statusCode, 201, applePhoto.payload)
  const gallery = (await second.send('GET', '/api/gallery/')).json()
  assert.equal(gallery.items.length, 2)
  const path = `/api/gallery/media/${firstPhoto.json().id}`
  assert.equal((await stranger.send('GET', `${path}/thumb`)).statusCode, 401)
  assert.equal((await second.send('GET', `${path}/original`)).statusCode, 403)
  const preview = await second.send('GET', `${path}/preview`)
  assert.equal(preview.headers['cache-control'], 'private, no-store')
  assert.match(preview.headers['content-type'], /image\/webp/)
  const protectedJpeg = `${path}/thumb-jpeg`
  assert.equal((await stranger.send('GET', protectedJpeg)).statusCode, 401)
  const compatible = await second.send('GET', protectedJpeg)
  assert.equal(compatible.statusCode, 200)
  assert.equal(compatible.headers['cache-control'], 'private, no-store')
  assert.match(compatible.headers['content-type'], /image\/jpeg/)
  assert.equal((await sharp(compatible.rawPayload).metadata()).format, 'jpeg')
  await unlink(join(dataDir, 'thumbs', `${firstPhoto.json().id}.webp`))
  assert.equal((await second.send('GET', `${path}/thumb`)).statusCode, 404)
  assert.equal((await second.send('GET', protectedJpeg)).statusCode, 200)
  assert.equal((await stranger.send('GET', '/api/gallery/memory')).statusCode, 401)
  const recalled = (await second.send('GET', `/api/gallery/memory?exclude=${firstPhoto.json().id}`)).json()
  assert.equal(recalled.photo.id, applePhoto.json().id)
  const metadata = await sharp(preview.rawPayload).metadata()
  assert.deepEqual([metadata.width, metadata.height, metadata.exif], [200, 320, undefined])
  assert.equal((await upload(first, Buffer.from('this is text'), 'fake.jpg', '')).statusCode, 415)
  assert.equal((await second.send('DELETE', `/api/gallery/${applePhoto.json().id}`)).statusCode, 403)

  const identity = join(folder, 'test.agekey')
  const recipient = await createBackupIdentity(identity)
  const output = join(folder, 'hut.age')
  assert.equal(await makeBackup(dataDir, configPath(), output, recipient), 2)
  await assert.rejects(makeBackup(dataDir, configPath(), output, recipient), /已存在/)
  const archive = await readFile(output)
  assert.ok(archive.subarray(0, 30).toString().startsWith('age-encryption.org/v1'))
  assert.equal(archive.includes(draft.text), false)
  const wrongKey = join(folder, 'wrong.agekey')
  await createBackupIdentity(wrongKey)
  const invalidTarget = join(folder, 'invalid')
  await assert.rejects(restoreBackup(output, wrongKey, invalidTarget))
  await assert.rejects(access(invalidTarget), { code: 'ENOENT' })
  const damaged = join(folder, 'damaged.age')
  archive[archive.length - 1] ^= 1
  await writeFile(damaged, archive)
  await assert.rejects(restoreBackup(damaged, identity, invalidTarget))
  await assert.rejects(access(invalidTarget), { code: 'ENOENT' })
  const target = join(folder, 'recovered')
  assert.equal(await restoreBackup(output, identity, target), 2)
  await assert.rejects(restoreBackup(output, identity, target), /已存在/)
  const restored = await createApp({ config: await readConfig(join(target, 'config.yaml')), dataDir: join(target, 'data') })
  restoredApp = restored.app
  const afterRestore = client(restoredApp)
  afterRestore.injectCookie(firstSession)
  assert.equal((await afterRestore.send('GET', '/api/messages/')).statusCode, 401)
  await afterRestore.login(accounts[0])
  assert.equal((await afterRestore.send('GET', '/api/messages/')).json().items[0].text, draft.text)
  assert.equal((await afterRestore.send('GET', `${path}/thumb`)).statusCode, 200)
  assert.equal((await afterRestore.send('POST', '/api/auth/logout-all')).statusCode, 200)
  assert.equal((await afterRestore.send('GET', '/api/messages/')).statusCode, 401)
})

test('两人可以同时传照片，每个账号限一张且重试不重复上传', { timeout: 20_000 }, async t => {
  const { dir: dataDir, close } = await workspace(t)
  const [firstAccount, secondAccount] = await seed(dataDir)
  const { app } = await createApp({ dataDir })
  close(() => app.close())
  const first = client(app)
  const firstOnAnotherDevice = client(app)
  const second = client(app)
  await first.login(firstAccount)
  await firstOnAnotherDevice.login(firstAccount)
  await second.login(secondAccount)

  const bytes = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#b58181' } }).jpeg().toBuffer()
  const firstClientId = randomUUID()
  const otherClientId = randomUUID()
  const [mine, otherSession, partner] = await Promise.all([
    upload(first, bytes, 'photo.jpg', '我的照片', firstClientId),
    upload(firstOnAnotherDevice, bytes, 'photo.jpg', '也是我的照片', otherClientId),
    upload(second, bytes, 'photo.jpg', '对象的照片', firstClientId),
  ])
  assert.deepEqual([mine.statusCode, otherSession.statusCode].sort(), [201, 429])
  assert.equal(partner.statusCode, 201, partner.payload)

  const saved = mine.statusCode === 201 ? mine : otherSession
  const savedClientId = mine.statusCode === 201 ? firstClientId : otherClientId
  const repeated = await upload(first, bytes, 'photo.jpg', saved.json().caption, savedClientId)
  assert.equal(repeated.statusCode, 200, repeated.payload)
  assert.equal(repeated.json().id, saved.json().id)
  const album = (await second.send('GET', '/api/gallery/')).json()
  assert.deepEqual(new Set(album.items.map(photo => photo.id)), new Set([saved.json().id, partner.json().id]))
})

test('HTTPS 会话以及停用、重新开启业务插件', { timeout: 20_000 }, async t => {
  const { dir: folder, close } = await workspace(t)
  const accounts = await seed(folder)
  const config = await readConfig()
  const remoteHost = 'hut.example.test'
  config.server.httpsOrigins = [`https://${remoteHost}`]
  config.server.lan = { address: '192.168.42.17', prefixLength: 24, port: 8443 }
  let running = (await createApp({ config, dataDir: folder })).app
  close(async () => { await running.close() })
  const remote = client(running, remoteHost, `https://${remoteHost}`)
  const secure = await remote.login(accounts[0])
  assert.match(secure, /^__Host-xiaowu_session=/)
  assert.match(secure, /; Secure(?:;|$)/i)
  assert.equal((await running.inject({ url: '/api/bootstrap', headers: { host: 'unexpected.test' } })).statusCode, 421)
  assert.equal((await running.inject({ url: '/api/bootstrap', headers: { host: '192.168.42.17:8443' } })).statusCode, 421)
  const offline = await remote.send('GET', '/offline.html')
  assert.match(offline.payload, /https:\/\/192\.168\.42\.17:8443\//)
  assert.ok(!offline.payload.includes(remoteHost))
  assert.equal((await remote.send('POST', '/api/messages/', { text: '停用后保留', clientId: randomUUID() })).statusCode, 201)
  await running.close()
  config.plugins.messages.enabled = false
  running = (await createApp({ config, dataDir: folder })).app
  const disabled = client(running, remoteHost, `https://${remoteHost}`)
  disabled.injectCookie(secure)
  assert.equal((await disabled.send('GET', '/api/messages/')).statusCode, 404)
  assert.equal((await disabled.send('GET', '/api/dashboard/')).statusCode, 200)
  assert.ok(!(await disabled.send('GET', '/api/bootstrap')).json().plugins.some(plugin => plugin.id === 'messages'))
  await running.close()
  config.plugins.messages.enabled = true
  running = (await createApp({ config, dataDir: folder })).app
  const enabled = client(running, remoteHost, `https://${remoteHost}`)
  enabled.injectCookie(secure)
  assert.equal((await enabled.send('GET', '/api/messages/')).json().items[0].text, '停用后保留')
})

test('双人问答保密揭晓、定时信、共享愿望及旧数据升级', { timeout: 15_000 }, async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const first = client(app)
  const second = client(app)
  await first.login(accounts[0])
  await second.login(accounts[1])
  assert.equal((await client(app).send('GET', '/api/together/')).statusCode, 401)
  const snapshot = async who => {
    const response = await who.send('GET', '/api/together/')
    assert.equal(response.statusCode, 200, response.payload)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    return response.json()
  }
  const firstState = await snapshot(first)
  const { today } = firstState
  assert.equal(firstState.question.prompt, (await snapshot(second)).question.prompt)
  const dateWithOffset = n => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
  const answer1 = '一个人还不能看到我写的这句话。'
  const answer2 = '想跟你去第一次见面的那家店。'
  const firstAnswer = await first.send('PUT', `/api/together/answer/${today}`, { answer: answer1 })
  assert.equal(firstAnswer.statusCode, 200, firstAnswer.payload)
  assert.equal(firstAnswer.json().partnerAnswer, null)
  const before = await snapshot(second)
  assert.equal(before.question.partnerAnswered, true)
  assert.equal(before.question.partnerAnswer, null)
  assert.equal(JSON.stringify(before).includes(answer1), false)
  const secondAnswer = await second.send('PUT', `/api/together/answer/${today}`, { answer: answer2 })
  assert.equal(secondAnswer.statusCode, 200, secondAnswer.payload)
  assert.equal(secondAnswer.json().partnerAnswer, answer1)
  assert.equal((await snapshot(first)).question.partnerAnswer, answer2)
  assert.equal((await first.send('PUT', `/api/together/answer/${today}`, { answer: answer1 })).statusCode, 200)
  assert.equal((await first.send('PUT', `/api/together/answer/${today}`, { answer: '覆盖旧回答' })).statusCode, 409)
  assert.equal((await first.send('PUT', `/api/together/answer/${dateWithOffset(-1)}`, { answer: '过期题目' })).statusCode, 409)

  const db = new DatabaseSync(join(dir, 'hut.sqlite'))
  try {
    const write = db.prepare('INSERT INTO together_answers VALUES (?, ?, ?, ?)')
    write.run(dateWithOffset(-1), 1, '昨天的题目', '第一份旧回答')
    write.run(dateWithOffset(-1), 2, '昨天的题目', '第二份旧回答')
    write.run(dateWithOffset(-2), 2, '单人还没揭晓的题目', '只有自己知道')
  } finally { db.close() }
  const history = (await snapshot(first)).history.items
  assert.equal(history.length, 1)
  assert.equal(history[0].partnerAnswer, '第二份旧回答')
  assert.equal((await snapshot(second)).history.items[1].partnerAnswer, null)

  const sealed = { id: randomUUID(), title: '下一次见面', text: '这句只能到拆封日再读。', openDay: dateWithOffset(1) }
  const posted = await first.send('POST', '/api/together/letters', sealed)
  assert.equal(posted.statusCode, 201, posted.payload)
  assert.equal((await first.send('POST', '/api/together/letters', sealed)).statusCode, 200)
  const letterPath = `/api/together/letters/${sealed.id}`
  const recipientList = await snapshot(second)
  assert.ok(recipientList.letters.items.some(letter => letter.id === sealed.id))
  assert.equal(recipientList.readyLetters, 0)
  assert.equal(JSON.stringify(recipientList).includes(sealed.text), false)
  assert.equal((await second.send('GET', letterPath)).statusCode, 403)
  assert.equal((await second.send('POST', `${letterPath}/open`)).statusCode, 409)
  assert.equal((await first.send('GET', letterPath)).json().text, sealed.text)
  assert.equal((await first.send('POST', `${letterPath}/open`)).statusCode, 403)
  assert.equal((await second.send('DELETE', letterPath)).statusCode, 409)

  const ready = { ...sealed, id: randomUUID(), openDay: today }
  assert.equal((await first.send('POST', '/api/together/letters', ready)).statusCode, 201)
  const readyPath = `/api/together/letters/${ready.id}`
  assert.equal((await snapshot(second)).readyLetters, 1)
  assert.equal((await second.send('GET', readyPath)).statusCode, 403)
  const open = await second.send('POST', `${readyPath}/open`)
  assert.equal(open.statusCode, 200, open.payload)
  assert.equal(open.json().text, ready.text)
  assert.equal((await second.send('POST', `${readyPath}/open`)).json().openedAt, open.json().openedAt)
  assert.equal((await second.send('GET', readyPath)).json().text, ready.text)
  assert.equal((await first.send('DELETE', readyPath)).statusCode, 409)
  assert.equal((await snapshot(second)).readyLetters, 0)
  assert.equal((await first.send('DELETE', letterPath)).statusCode, 200)
  assert.equal((await second.send('GET', letterPath)).statusCode, 404)

  const wish = { id: randomUUID(), title: '一起看海', note: '记得带相机', day: null }
  const wished = await first.send('POST', '/api/together/wishes', wish)
  assert.equal(wished.statusCode, 201, wished.payload)
  assert.equal((await first.send('POST', '/api/together/wishes', wish)).statusCode, 200)
  const wishPath = `/api/together/wishes/${wish.id}`
  assert.equal((await snapshot(second)).wishCount, 1)
  assert.equal((await snapshot(second)).wishes.items[0].day, null)
  assert.equal((await second.send('PUT', wishPath, { title: wish.title, note: '带热饮', day: '2026-02-30' })).statusCode, 400)
  const edited = await second.send('PUT', wishPath, { title: wish.title, note: '带热饮', day: dateWithOffset(7) })
  assert.equal(edited.statusCode, 200, edited.payload)
  assert.equal((await snapshot(first)).wishes.items[0].day, dateWithOffset(7))
  const done = await second.send('PATCH', wishPath, { done: true })
  assert.ok(done.json().completedAt)
  assert.equal((await second.send('PATCH', wishPath, { done: true })).json().completedAt, done.json().completedAt)
  assert.equal((await snapshot(first)).wishCount, 0)
  assert.equal((await first.send('PATCH', wishPath, { done: false })).json().completedAt, null)
  assert.equal((await second.send('DELETE', wishPath)).statusCode, 403)
  assert.equal((await first.send('DELETE', wishPath)).statusCode, 200)
  assert.deepEqual((await snapshot(second)).wishes.items, [])
})

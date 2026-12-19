import { fixtureApp } from './mobile-fixture.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createECDH, createHash, randomBytes, randomUUID } from 'node:crypto'
import { copyFile, mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import petPlugin from '../dist/server/plugins/pet/server.js'
import { buildNightlyReview } from '../dist/server/plugins/wish-wall/nightly.js'
import { createApp } from '../dist/server/src/server/app.js'
import { readConfig } from '../dist/server/src/server/config.js'
import { migrate, openDatabase } from '../dist/server/src/server/storage.js'
import { calendarDay } from '../dist/server/src/shared/protocol.js'
import { seed, workspace } from './support.mjs'

const host = '127.0.0.1:4321'
const origin = 'http://' + host
function session(app) {
  let cookie = ''
  let csrf = ''
  const send = async (method, url, payload, extra = {}) => app.inject({
    method, url, payload,
    headers: { host, ...(method !== 'GET' && method !== 'HEAD' ? { origin, 'x-csrf-token': csrf } : {}), ...(cookie ? { cookie } : {}), ...extra },
  })
  return {
    send,
    async login(account) {
      const response = await send('POST', '/api/auth/login', account)
      assert.equal(response.statusCode, 200, response.payload)
      cookie = response.headers['set-cookie'].split(';')[0]
      csrf = (await send('GET', '/api/bootstrap')).json().csrf
    },
  }
}

test('adopted pets and care history survive installing the wardrobe', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const old = await openDatabase(dir)
  try {
    migrate(old, 'pet', petPlugin.migrations)
    old.exec("INSERT INTO pet_profile VALUES (1, '栗子', 'cat', 100, 200)")
    old.exec("INSERT INTO pet_care VALUES ('2026-01-01', 1, 'treat', 200)")
  } finally { old.close() }

  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const signedIn = session(app)
  await signedIn.login(accounts[1])
  const snapshot = await signedIn.send('GET', '/api/pet')
  assert.equal(snapshot.statusCode, 200)
  assert.deepEqual(snapshot.json().pet, { name: '栗子', species: 'cat', adoptedAt: 100, outfit: 'plain' })
  assert.equal(snapshot.json().growth.points, 1)
  assert.equal(snapshot.json().recentCare[0].action, 'treat')
})

test('shared settings, gentle pet growth, wish approvals and nightly review', { timeout: 20_000 }, async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const assets = await fixtureApp(dir)
  const localConfig=await readConfig()
  localConfig.server.httpsOrigins=['https://demo.example.invalid']
  const { app, config } = await createApp({ dataDir: dir, assets, config:localConfig })
  assert.equal(config.plugins['message-push'].options.proxyUrl, '')
  close(() => app.close())
  const first = session(app)
  const second = session(app)
  const stranger = session(app)
  assert.equal((await stranger.send('GET', '/api/settings')).statusCode, 401)
  assert.equal((await stranger.send('GET', '/api/downloads/android/release')).statusCode, 401)
  await first.login(accounts[0])
  await second.login(accounts[1])
  const unauthorizedApk = await stranger.send('GET', '/api/downloads/android')
  assert.equal(unauthorizedApk.statusCode, 401)
  const authorizedApk = await first.send('GET', '/api/downloads/android')
  assert.equal(authorizedApk.statusCode, 200, authorizedApk.payload)
  assert.match(authorizedApk.headers['content-type'], /application\/vnd\.android\.package-archive/)
  assert.deepEqual(authorizedApk.rawPayload.subarray(0, 4), Buffer.from([0x50, 0x4b, 0x03, 0x04]))
  assert.equal((await first.send('GET', '/api/downloads/android?version=1')).statusCode, 409)

  const bootstrap = (await first.send('GET', '/api/bootstrap')).json()
  assert.equal(bootstrap.moduleCatalog.find(item => item.id === 'pet').serviceEnabled, true)
  assert.ok(bootstrap.plugins.some(item => item.id === 'message-push'))
  assert.equal(bootstrap.moduleCatalog.some(item => item.id === 'settings'), false)
  assert.equal(bootstrap.hiddenModules.includes('gallery'), false)
  const colored = await first.send('PUT', '/api/settings/backgrounds/today', { color: '#F7E8E8' })
  assert.equal(colored.statusCode, 200, colored.payload)
  assert.equal((await second.send('GET', '/api/bootstrap')).json().backgrounds.today, '#F7E8E8')
  assert.equal((await second.send('PUT', '/api/settings/backgrounds/pet', { color: '#332723' })).statusCode, 400)
  assert.equal((await second.send('PUT', '/api/settings/backgrounds/unknown', { color: '#FFFDF8' })).statusCode, 400)

  const hidden = await first.send('PUT', '/api/settings/modules/gallery', { visible: false })
  assert.equal(hidden.statusCode, 200, hidden.payload)
  assert.ok(hidden.json().hiddenModules.includes('gallery'))
  assert.ok(!(await second.send('GET', '/api/bootstrap')).json().plugins.some(item => item.id === 'gallery'))
  assert.equal((await first.send('GET', '/api/gallery/')).statusCode, 404)
  assert.equal((await stranger.send('PUT', '/api/settings/modules/pet', { visible: false })).statusCode, 401)
  assert.equal((await second.send('PUT', '/api/settings/modules/settings', { visible: false })).statusCode, 400)
  assert.equal((await second.send('PUT', '/api/settings/modules/gallery', { visible: true })).statusCode, 200)
  assert.equal((await first.send('GET', '/api/gallery/')).statusCode, 200)
  assert.equal((await first.send('GET', '/api/settings')).json().backgrounds.today, '#F7E8E8')

  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const pushSubscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test-device',
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  }
  assert.equal((await stranger.send('GET', '/api/message-push')).statusCode, 401)
  assert.equal((await first.send('GET', '/api/message-push')).json().enabled, false)
  assert.equal((await first.send('PUT', '/api/message-push', pushSubscription)).statusCode, 200)
  assert.equal((await second.send('GET', '/api/message-push')).json().enabled, false)
  assert.equal((await first.send('GET', '/api/message-push')).json().enabled, true)
  assert.equal((await first.send('DELETE', '/api/message-push')).statusCode, 200)

  assert.equal((await stranger.send('GET', '/api/pet')).statusCode, 401)
  assert.equal((await stranger.send('PUT', '/api/pet/outfit', { outfit: 'bow' })).statusCode, 401)
  const waiting = await first.send('GET', '/api/pet')
  assert.equal(waiting.statusCode, 200, waiting.payload)
  assert.equal(waiting.json().pet, null)
  assert.equal(waiting.json().growth.points, 0)
  assert.equal((await first.send('PUT', '/api/pet/outfit', { outfit: 'bow' })).statusCode, 409)
  const newPet = { name: '月亮', species: 'rabbit' }
  const adopted = await first.send('POST', '/api/pet/adopt', newPet)
  assert.equal(adopted.statusCode, 201, adopted.payload)
  assert.equal(adopted.json().pet.name, '月亮')
  assert.equal(adopted.json().pet.outfit, 'plain')
  assert.equal((await first.send('POST', '/api/pet/adopt', { name: '重复领养', species: 'fox' })).statusCode, 200)
  assert.equal((await second.send('GET', '/api/pet')).json().pet.name, '月亮')
  const cared = await first.send('POST', '/api/pet/care', { action: 'cuddle' })
  assert.equal(cared.statusCode, 201, cared.payload)
  assert.equal(cared.json().growth.points, 1)
  assert.equal((await first.send('POST', '/api/pet/care', { action: 'cuddle' })).statusCode, 409)
  const partnerCare = await second.send('POST', '/api/pet/care', { action: 'cuddle' })
  assert.equal(partnerCare.statusCode, 201, partnerCare.payload)
  assert.equal((await first.send('GET', '/api/pet')).json().todayCare.length, 2)
  assert.equal((await second.send('POST', '/api/pet/care', { action: 'treat' })).statusCode, 201)
  assert.equal((await first.send('PATCH', '/api/pet', { name: '  ', species: 'cat' })).statusCode, 400)
  assert.equal((await first.send('GET', '/api/pet')).json().pet.name, '月亮')
  assert.equal((await first.send('PUT', '/api/pet/outfit', { outfit: 'unknown' })).statusCode, 400)
  const changedOutfit = await first.send('PUT', '/api/pet/outfit', { outfit: 'bow' })
  assert.equal(changedOutfit.statusCode, 200)
  assert.deepEqual(changedOutfit.json().pet, { ...adopted.json().pet, outfit: 'bow' })
  assert.equal(changedOutfit.json().growth.points, 3)
  assert.equal((await second.send('GET', '/api/pet')).json().pet.outfit, 'bow')
  assert.deepEqual((await first.send('PUT', '/api/pet/outfit', { outfit: 'bow' })).json(), changedOutfit.json())
  const renamed = await second.send('PATCH', '/api/pet', { name: '月亮', species: 'fox' })
  assert.equal(renamed.json().pet.outfit, 'bow')

  assert.equal((await stranger.send('GET', '/api/wish-wall')).statusCode, 401)
  const wallIdea = { id: randomUUID(), title: '给小屋加一盏暖灯', detail: '夜里打开小屋时，用柔和一点的光。' }
  const posted = await first.send('POST', '/api/wish-wall', wallIdea)
  assert.equal(posted.statusCode, 201, posted.payload)
  assert.equal((await second.send('GET', '/api/wish-wall')).json().items[0].voteCount, 0)
  const votePath = '/api/wish-wall/' + wallIdea.id + '/vote'
  assert.equal((await first.send('PUT', votePath, { inspired: true })).statusCode, 200)
  assert.equal((await first.send('PUT', votePath, { inspired: true })).statusCode, 200)
  assert.equal((await second.send('GET', '/api/wish-wall')).json().items[0].voteCount, 1)
  assert.equal((await second.send('PUT', votePath, { inspired: true })).statusCode, 200)
  assert.equal((await first.send('GET', '/api/wish-wall')).json().items[0].voteCount, 2)
  assert.equal((await second.send('PUT', votePath, { inspired: false })).statusCode, 200)
  assert.equal((await first.send('GET', '/api/wish-wall')).json().items[0].voteCount, 1)
  assert.equal((await second.send('DELETE', '/api/wish-wall/' + wallIdea.id)).statusCode, 403)
  await second.send('PUT', votePath, { inspired: true })
  const nightDb = new DatabaseSync(join(dir, 'hut.sqlite'))
  try {
    const today = calendarDay(new Date(), config.app.timezone)
    const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
    const reviewAt = Date.parse(tomorrow + 'T00:15:00+08:00')
    assert.equal(buildNightlyReview(nightDb, config.app.timezone, reviewAt - 10 * 60_000), undefined)
    const review = buildNightlyReview(nightDb, config.app.timezone, reviewAt)
    assert.deepEqual(review.review.wishIds, [wallIdea.id])
    assert.equal(review.created, true)
    assert.equal(buildNightlyReview(nightDb, config.app.timezone, reviewAt).created, false)
    assert.deepEqual(buildNightlyReview(nightDb, config.app.timezone, reviewAt + 86_400_000, [wallIdea.id]).review.wishIds, [])
  } finally { nightDb.close() }
  assert.equal((await first.send('GET', '/api/wish-wall')).json().items.find(item => item.id === wallIdea.id).progress, 'queued')

  const disabledConfig = structuredClone(config)
  disabledConfig.plugins.pet.enabled = false
  const disabled = await createApp({ config: disabledConfig, dataDir: dir })
  close(() => disabled.app.close())
  const limited = session(disabled.app)
  await limited.login(accounts[0])
  assert.equal((await limited.send('GET', '/api/pet')).statusCode, 404)
  const petEntry = (await limited.send('GET', '/api/bootstrap')).json().moduleCatalog.find(item => item.id === 'pet')
  assert.equal(petEntry.serviceEnabled, false)
  assert.equal((await limited.send('PUT', '/api/settings/modules/pet', { visible: true })).statusCode, 200)
  assert.equal((await limited.send('GET', '/api/pet')).statusCode, 404)
})

test('message search and quotes respect recall and keep private client identifiers off partner results', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const first = session(app)
  const second = session(app)
  const query = '/api/messages/search?q=' + encodeURIComponent('周末小计划')
  assert.equal((await first.send('GET', query)).statusCode, 401)
  await first.login(accounts[0])
  await second.login(accounts[1])
  const original = (await first.send('POST', '/api/messages/', { text: '周末小计划', clientId: randomUUID() })).json()
  const card = { text: '我们一起定吧', clientId: randomUUID(), replyTo: original.id }
  const response = await second.send('POST', '/api/messages/', card)
  assert.equal(response.statusCode, 201, response.payload)
  assert.equal((await second.send('POST', '/api/messages/', card)).statusCode, 200)
  assert.deepEqual(response.json().replyTo, { id: original.id, senderId: original.senderId, text: original.text })
  const results = (await second.send('GET', query)).json().items
  assert.equal(results.length, 1)
  assert.equal(results[0].clientId, undefined)
  assert.equal((await first.send('DELETE', '/api/messages/' + original.id)).statusCode, 200)
  assert.deepEqual((await second.send('GET', query)).json().items, [])
  const visible = (await second.send('GET', '/api/messages/')).json().items.at(-1)
  assert.equal(visible.replyTo.text, null)
  assert.equal(visible.clientId, card.clientId)
})

test('daily check-ins stay separate and study reminders respect time, user, and completion', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app, config } = await createApp({ dataDir: dir })
  close(() => app.close())
  const first = session(app)
  const second = session(app)
  const stranger = session(app)
  await first.login(accounts[0])
  await second.login(accounts[1])
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-03T20:35:00+08:00') })
  const day = calendarDay(new Date(), config.app.timezone)
  const notice = '/api/messages/notification-state/v3'
  assert.equal((await stranger.send('GET', notice)).statusCode, 401)
  assert.equal((await stranger.send('GET', '/api/together/daily')).statusCode, 401)
  assert.deepEqual((await first.send('PUT', '/api/together/daily/lights', { day, checked: true })).json().lights, { mine: true, partner: false })
  assert.deepEqual((await second.send('PUT', '/api/together/daily/lights', { day, checked: true })).json().lights, { mine: true, partner: true })
  assert.deepEqual((await first.send('GET', '/api/together/daily')).json().lights, { mine: true, partner: true })
  assert.equal((await first.send('PUT', '/api/together/daily/reminder', { time: '24:00' })).statusCode, 400)
  const reminder = await first.send('PUT', '/api/together/daily/reminder', { time: '20:30' })
  assert.equal(reminder.statusCode, 200, reminder.payload)
  assert.equal(reminder.json().reminderTime, '20:30')
  assert.equal((await second.send('GET', '/api/together/daily')).json().reminderTime, null)
  assert.equal((await first.send('GET', notice)).json().studyDay, day)
  assert.equal((await second.send('GET', notice)).json().studyDay, null)
  assert.equal((await first.send('PUT', '/api/settings/modules/together', { visible: false })).statusCode, 200)
  assert.equal((await first.send('GET', notice)).json().studyDay, null)
  assert.equal((await first.send('PUT', '/api/settings/modules/together', { visible: true })).statusCode, 200)
  assert.equal((await first.send('GET', notice)).json().studyDay, day)
  assert.equal((await first.send('PUT', '/api/together/daily/study', { day: '2026-12-02', checked: true })).statusCode, 409)
  assert.equal((await first.send('PUT', '/api/together/daily/study', { day, checked: true })).statusCode, 200)
  assert.equal((await first.send('GET', notice)).json().studyDay, null)
  assert.deepEqual((await second.send('GET', '/api/together/daily')).json().study, { mine: false, partner: true })
  t.mock.timers.setTime(Date.parse('2026-12-04T23:05:00+08:00'))
  assert.deepEqual((await first.send('GET', '/api/together/daily')).json().lights, { mine: false, partner: false })
  assert.equal((await first.send('GET', notice)).json().studyDay, null)
})

test('a shared plan needs both answers, reminders stay personal and a new time invalidates old responses', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const first = session(app)
  const second = session(app)
  const stranger = session(app)
  await first.login(accounts[0])
  await second.login(accounts[1])
  const clock = new Date('2026-12-03T20:35:00+08:00')
  t.mock.timers.enable({ apis: ['Date'], now: clock })
  const notice = '/api/messages/notification-state/v4'
  assert.equal((await stranger.send('GET', notice)).statusCode, 401)
  const day = '2026-12-03'
  const id = randomUUID()
  const draft = { title: '散步', note: '见面后沿河走一会儿', day, time: '21:10' }
  const created = await first.send('POST', '/api/together/wishes', { id, ...draft })
  assert.equal(created.statusCode, 201, created.payload)
  const wish = '/api/together/wishes/' + id
  const respond = (who, response, version = 0) => who.send('PUT', wish + '/response', { day, version, response })
  const remind = (who, reminder, version = 0) => who.send('PUT', wish + '/reminder', { day, version, reminder })
  const due = async who => (await who.send('GET', notice)).json().plans
  assert.equal((await second.send('GET', '/api/together/summary')).json().planToAnswer.id, id)
  assert.equal((await respond(first, 'yes')).statusCode, 200)
  assert.equal((await remind(first, 30)).statusCode, 409)
  assert.equal((await respond(second, 'change')).json().plan.mine, 'change')
  assert.equal((await respond(second, 'yes')).statusCode, 200)
  assert.equal((await second.send('GET', '/api/together/summary')).json().planToAnswer, null)
  assert.equal((await remind(first, 30)).json().plan.reminder, 30)
  assert.equal((await second.send('GET', wish)).json().plan.reminder, null)
  assert.deepEqual(await due(first), { day, keys: [] })
  t.mock.timers.setTime(Date.parse('2026-12-03T20:45:00+08:00'))
  assert.deepEqual(await due(first), { day, keys: [id + ':0:30'] })
  assert.deepEqual(await due(second), { day, keys: [] })
  assert.equal((await first.send('GET', '/api/messages/notification-state/v3')).json().plans, undefined)
  const rescheduled = await second.send('PUT', wish, { ...draft, time: '21:30' })
  assert.deepEqual(rescheduled.json().plan, { version: 1, mine: 'pending', partner: 'pending', reminder: null })
  assert.equal((await respond(first, 'yes')).statusCode, 409)
  assert.deepEqual(await due(first), { day, keys: [] })
  assert.equal((await respond(first, 'yes', 1)).statusCode, 200)
  assert.equal((await respond(second, 'yes', 1)).statusCode, 200)
  assert.equal((await remind(second, 0, 1)).json().plan.reminder, 0)
  t.mock.timers.setTime(Date.parse('2026-12-03T21:32:00+08:00'))
  assert.deepEqual(await due(second), { day, keys: [id + ':1:0'] })
  assert.equal((await first.send('PUT', '/api/settings/modules/together', { visible: false })).statusCode, 200)
  assert.equal(await due(second), null)
  assert.equal((await first.send('PUT', '/api/settings/modules/together', { visible: true })).statusCode, 200)
  assert.equal((await second.send('PATCH', wish, { done: true })).statusCode, 200)
  assert.deepEqual(await due(second), { day, keys: [] })
})

test('moment cards enforce authorship, synchronize replies, and keep reading acknowledgments private', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const first = session(app)
  const second = session(app)
  await first.login(accounts[0])
  await second.login(accounts[1])
  const moments = '/api/together/moments'
  const summary = '/api/together/summary'
  const card = { id: randomUUID(), kind: 'good', text: '我终于做完了那个难题。' }
  const path = moments + '/' + card.id
  assert.equal((await session(app).send('GET', moments)).statusCode, 401)
  assert.equal((await session(app).send('GET', path)).statusCode, 401)
  assert.deepEqual((await first.send('GET', path)).json(), { item: null })
  assert.equal((await first.send('POST', moments, { ...card, kind: 'memory', photoId: randomUUID() })).statusCode, 404)
  assert.equal((await first.send('POST', moments, card)).statusCode, 201)
  assert.equal((await first.send('POST', moments, card)).statusCode, 200)
  assert.equal((await first.send('GET', path)).json().item.text, card.text)
  assert.equal((await second.send('GET', summary)).json().moments.incoming, 1)
  assert.equal((await second.send('GET', moments)).json().items[0].text, card.text)
  assert.equal((await second.send('DELETE', path)).statusCode, 403)
  assert.equal((await first.send('PUT', path + '/reply', { text: '自己回复' })).statusCode, 403)
  const response = { text: '替你开心！最后是哪一步想通了？' }
  assert.equal((await second.send('PUT', path + '/reply', response)).statusCode, 200)
  assert.equal((await second.send('PUT', path + '/reply', response)).statusCode, 200)
  assert.equal((await second.send('GET', path)).json().item.response, response.text)
  assert.equal((await first.send('DELETE', path)).statusCode, 409)
  assert.equal((await first.send('GET', summary)).json().moments.newReplies, 1)
  assert.equal((await first.send('GET', moments)).json().items[0].response, response.text)
  assert.equal((await second.send('PUT', path + '/seen')).statusCode, 403)
  assert.equal((await first.send('PUT', path + '/seen')).statusCode, 200)
  assert.equal((await first.send('GET', summary)).json().moments.newReplies, 0)
  assert.equal((await second.send('GET', moments)).json().items[0].seenAt, null)
  assert.equal((await second.send('GET', path)).json().item.seenAt, null)
  const withdrawable = { id: randomUUID(), kind: 'listen', text: '今天有点累。' }
  assert.equal((await first.send('POST', moments, withdrawable)).statusCode, 201)
  assert.equal((await first.send('DELETE', moments + '/' + withdrawable.id)).statusCode, 200)
  assert.deepEqual((await first.send('GET', moments + '/' + withdrawable.id)).json(), { item: null })
  assert.equal((await second.send('GET', summary)).json().moments.incoming, 0)
})

test('home activity keeps recent exchanges in view even behind more than a page of older unanswered cards', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const a = session(app)
  const b = session(app)
  await a.login(accounts[0])
  await b.login(accounts[1])
  const path = '/api/together/moments'
  const recent = path + '?order=activity&limit=12'
  assert.equal((await session(app).send('GET', recent)).statusCode, 401)
  assert.equal((await a.send('POST', path, { id: randomUUID(), kind: 'good', text: '   ' })).statusCode, 400)
  const cards = Array.from({ length: 14 }, (_, n) => ({ id: randomUUID(), kind: 'good', text: '散步 ' + n }))
  for (const card of cards) assert.equal((await a.send('POST', path, card)).statusCode, 201)
  await new Promise(resolve => setTimeout(resolve, 10))
  const latest = { id: randomUUID(), kind: 'listen', text: '到了' }
  assert.equal((await b.send('POST', path, latest)).statusCode, 201)
  assert.ok(!(await b.send('GET', path)).json().items.some(card => card.id === latest.id))
  const page = (await b.send('GET', recent)).json()
  assert.equal(page.more, true)
  assert.equal(page.items.length, 12)
  assert.equal(page.items[0].id, latest.id)
  const old = path + '/' + cards[0].id
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal((await b.send('PUT', old + '/reply', { text: '明天一起去' })).statusCode, 200)
  assert.equal((await a.send('GET', recent)).json().items[0].id, cards[0].id)
  assert.equal((await a.send('PUT', old + '/seen')).statusCode, 200)
  assert.equal((await b.send('GET', recent)).json().items[0].seenAt, null)
})

test('Android release metadata and versioned downloads use the same private package', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const assets = join(dir, 'client')
  const packages = join(dir, 'android')
  await mkdir(assets)
  await mkdir(packages)
  await copyFile(new URL('../dist/client/index.html', import.meta.url), join(assets, 'index.html'))
  const { app } = await createApp({ dataDir: dir, assets })
  close(() => app.close())
  const device = session(app)
  await device.login(accounts[0])
  const releasePath = '/api/downloads/android/release'
  assert.deepEqual((await device.send('GET', releasePath)).json(), { release: null })
  const release = { versionName: '1.0.3', versionCode: 4, minSdk: 26, notes: '修复相册选图' }
  const apk = Buffer.from('APK download fixture')
  const sha256 = createHash('sha256').update(apk).digest('hex')
  const apkPath = join(packages, sha256 + '.apk')
  await writeFile(join(packages, 'release.json'), JSON.stringify({ ...release, sha256, size: apk.length }))
  assert.equal((await device.send('GET', releasePath)).statusCode, 404)
  await writeFile(apkPath, apk)
  const metadata = await device.send('GET', releasePath)
  assert.deepEqual(metadata.json(), { release })
  assert.equal(metadata.headers['cache-control'], 'private, no-store')
  const download = await device.send('GET', '/api/downloads/android?version=4')
  assert.equal(download.statusCode, 200)
  assert.equal(download.headers['content-disposition'], 'attachment; filename="xiaowu-1.0.3.apk"')
  assert.deepEqual(download.rawPayload, apk)
  assert.equal((await device.send('GET', '/api/downloads/android?version=3')).statusCode, 409)
  await unlink(apkPath)
  assert.equal((await device.send('GET', releasePath)).statusCode, 404)
})

test('wish wall and private journal start independently when the together plugin is disabled', { timeout: 20_000 }, async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const config = await readConfig()
  config.plugins.together.enabled = false
  config.plugins.journal.enabled = true

  const { app } = await createApp({ config, dataDir: dir })
  close(() => app.close())
  const user = session(app)
  await user.login(accounts[0])

  assert.equal((await user.send('GET', '/api/together')).statusCode, 404)
  assert.equal((await user.send('GET', '/api/wish-wall')).statusCode, 200)
  assert.equal((await user.send('GET', '/api/journal/notes')).statusCode, 200)
  const wish = { id: randomUUID(), title: '一起看海', detail: '找一个天气好的周末去海边散步。' }
  assert.equal((await user.send('POST', '/api/wish-wall', wish)).statusCode, 201)
  assert.equal((await user.send('GET', '/api/wish-wall')).json().items[0].title, wish.title)
})

test('shared notes sync between partners while diary reads, exports and deletes stay private', { timeout: 20_000 }, async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const config = await readConfig()
  config.plugins.journal.enabled = true
  const { app } = await createApp({ config, dataDir: dir })
  close(() => app.close())

  const first = session(app)
  const second = session(app)
  const stranger = session(app)
  assert.equal((await stranger.send('GET', '/api/journal/notes')).statusCode, 401)
  await first.login(accounts[0])
  await second.login(accounts[1])

  const noteId = randomUUID()
  const firstNote = { id: noteId, title: '周末采购', content: '带上野餐垫，再买一点水果。' }
  assert.equal((await first.send('POST', '/api/journal/notes', firstNote)).statusCode, 201)
  assert.equal((await second.send('GET', '/api/journal/notes?q=采购')).json().items[0].content, firstNote.content)
  const note = (await first.send('GET', '/api/journal/notes/' + noteId)).json()
  const edited = { title: '周末野餐', content: '带上野餐垫、水果和水。', updatedAt: note.updatedAt }
  assert.equal((await second.send('PUT', '/api/journal/notes/' + noteId, edited)).statusCode, 200)
  assert.equal((await first.send('PUT', '/api/journal/notes/' + noteId, { ...firstNote, updatedAt: note.updatedAt })).statusCode, 409)
  assert.equal((await first.send('PATCH', '/api/journal/notes/' + noteId + '/pin', { pinned: true })).statusCode, 200)
  assert.equal((await second.send('GET', '/api/journal/notes')).json().items[0].pinned, true)

  const today = calendarDay(new Date(), config.app.timezone)
  const firstDiary = { title: '安静的一天', content: '晚饭后散步时，风很舒服。', mood: 'calm' }
  const createdEntry = await first.send('PUT', '/api/journal/diary/' + today, { ...firstDiary, expectedUpdatedAt: null })
  assert.equal(createdEntry.statusCode, 201)
  assert.equal((await first.send('PUT', '/api/journal/diary/' + today, { ...firstDiary, content: '晚饭后一起散步，风很舒服。' })).statusCode, 200)
  const staleEdit = await first.send('PUT', '/api/journal/diary/' + today, { ...firstDiary, expectedUpdatedAt: createdEntry.json().updatedAt })
  assert.equal(staleEdit.statusCode, 409)
  assert.equal((await first.send('GET', '/api/journal/diary/' + today)).json().entry.content, '晚饭后一起散步，风很舒服。')
  assert.equal((await second.send('GET', '/api/journal/diary')).json().items.length, 0)
  assert.equal((await second.send('GET', '/api/journal/diary/' + today)).json().entry, null)
  assert.equal((await second.send('DELETE', '/api/journal/diary/' + today)).statusCode, 404)
  assert.equal((await first.send('PUT', '/api/journal/diary/2026-02-31', firstDiary)).statusCode, 400)
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
  assert.equal((await first.send('PUT', '/api/journal/diary/' + tomorrow, firstDiary)).statusCode, 400)

  const secondDiary = { title: '今天的记事', content: '给小屋浇了花。', mood: 'warm' }
  assert.equal((await second.send('PUT', '/api/journal/diary/' + today, secondDiary)).statusCode, 201)
  const firstExport = await first.send('GET', '/api/journal/diary/export')
  assert.equal(firstExport.headers['content-type'], 'text/markdown; charset=utf-8')
  assert.match(firstExport.payload, /安静的一天/)
  assert.doesNotMatch(firstExport.payload, /给小屋浇了花/)
  assert.doesNotMatch((await first.send('GET', '/api/journal/diary')).payload, /给小屋浇了花/)
  assert.doesNotMatch((await second.send('GET', '/api/journal/diary')).payload, /晚饭后一起散步/)

  const hidden = await first.send('PUT', '/api/settings/modules/journal', { visible: false })
  assert.equal(hidden.statusCode, 200, hidden.payload)
  assert.equal((await first.send('GET', '/api/journal/notes')).statusCode, 404)
  assert.equal((await second.send('PUT', '/api/settings/modules/journal', { visible: true })).statusCode, 200)
  assert.equal((await first.send('GET', '/api/journal/notes')).statusCode, 200)
})
async function upload(who, bytes, name, caption, clientId = randomUUID()) {
  const form = new FormData()
  form.set('day', '2025-03-10')
  form.set('caption', caption)
  form.set('clientId', clientId)
  form.set('photo', new Blob([bytes], { type: 'application/octet-stream' }), name)
  const response = new Response(form)
  return who.send('POST', '/api/gallery/', Buffer.from(await response.arrayBuffer()), { 'content-type': response.headers.get('content-type') })
}

async function twoResidents(t) {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const first = session(app), second = session(app)
  await first.login(accounts[0])
  await second.login(accounts[1])
  return { first, second, stranger: session(app) }
}

test('meal picks remain private until both choose and reset after withdrawal or midnight', async t => {
  const { first, second, stranger } = await twoResidents(t)
  const day = '2026-12-18'
  t.mock.timers.enable({ apis: ['Date'], now: new Date(day + 'T23:57:00+08:00') })
  const choose = (user, choice) => user.send('PUT', '/api/together/daily/meal', { day, choice })
  const read = async user => (await user.send('GET', '/api/together/daily')).json().meal
  assert.equal((await choose(stranger, '面')).statusCode, 401)
  assert.equal((await choose(first, '  ')).statusCode, 400)
  assert.equal((await choose(first, '  番茄饭  ')).json().meal.mine, '番茄饭')
  assert.deepEqual(await read(second), { day, mine: null, partner: null, partnerReady: true, pick: null })
  assert.doesNotMatch((await second.send('GET', '/api/together/summary')).payload, /番茄饭/)
  assert.doesNotMatch((await second.send('GET', '/api/together/')).payload, /番茄饭/)
  const right = (await choose(second, '饺子')).json().meal
  const left = await read(first)
  assert.equal(left.partner, '饺子')
  assert.equal(right.partner, '番茄饭')
  assert.equal(right.pick, left.pick)
  assert.ok(['番茄饭', '饺子'].includes(left.pick))
  assert.equal((await choose(first, '饺子')).json().meal.pick, '饺子')
  assert.equal((await choose(first, null)).statusCode, 200)
  assert.deepEqual(await read(second), { day, mine: '饺子', partner: null, partnerReady: false, pick: null })
  assert.equal((await read(first)).partner, null)
  t.mock.timers.setTime(Date.parse('2026-12-19T00:01:00+08:00'))
  assert.equal((await choose(second, '旧选项')).statusCode, 409)
  assert.deepEqual(await read(second), { day: '2026-12-19', mine: null, partner: null, partnerReady: false, pick: null })
})

test('confirmed date check-ins are idempotent and follow recalls, edits, rescheduling, visibility and day change', async t => {
  const { first, second } = await twoResidents(t)
  const day = '2026-12-18', id = randomUUID()
  t.mock.timers.enable({ apis: ['Date'], now: new Date(day + 'T11:30:00+08:00') })
  const draft = { title: '河畔看夕阳', note: '', day, time: '18:00' }
  const wish = '/api/together/wishes/' + id
  const summary = async user => (await user.send('GET', '/api/together/summary')).json()
  const agree = async (user, version = 0) => assert.equal((await user.send('PUT', wish + '/response', { response: 'yes', day, version })).statusCode, 200)
  const later = (version = 0) => ({ text: '平安到了。', clientId: randomUUID(), journey: { step: 'arrived', id, version, day } })
  const post = (data, user = first) => user.send('POST', '/api/messages/', data)
  assert.equal((await first.send('POST', '/api/together/wishes', { ...draft, id })).statusCode, 201)
  await agree(first)
  assert.equal((await post(later())).statusCode, 409)
  await agree(second)
  assert.equal((await post({ ...later(), text: '与报平安无关' })).statusCode, 400)
  assert.equal((await second.send('POST', '/api/together/wishes', { ...draft, id: randomUUID(), title: '还没确认', time: '12:00' })).statusCode, 201)
  assert.equal((await summary(first)).nextPlan.id, id)
  const entry = later()
  const sent = await post(entry)
  assert.equal(sent.statusCode, 201, sent.payload)
  const message = sent.json()
  assert.equal(message.journey.title, draft.title)
  assert.equal((await post(entry)).statusCode, 200)
  assert.equal((await first.send('GET', '/api/messages/receipts/' + entry.clientId)).json().item.id, message.id)
  assert.equal((await second.send('GET', '/api/messages/receipts/' + entry.clientId)).json().item, null)
  assert.equal((await second.send('GET', '/api/messages/')).json().items.length, 1)
  assert.equal((await summary(second)).nextPlan.journey.partner.messageId, message.id)
  assert.equal((await summary(first)).nextPlan.journey.mine.step, 'arrived')
  assert.equal((await first.send('DELETE', '/api/messages/' + message.id)).statusCode, 200)
  assert.equal((await summary(second)).nextPlan.journey.partner, null)
  const next = (await post(later(), second)).json()
  assert.equal((await second.send('PUT', '/api/messages/' + next.id, { text: '先去门口' })).statusCode, 200)
  assert.equal((await summary(first)).nextPlan.journey.partner, null)
  const previous = later()
  assert.equal((await post(previous)).statusCode, 201)
  assert.equal((await second.send('PUT', wish, { ...draft, time: '18:30' })).statusCode, 200)
  assert.equal((await post(later())).statusCode, 409)
  assert.equal((await post(previous)).statusCode, 200)
  await agree(first, 1)
  await agree(second, 1)
  assert.equal((await summary(first)).nextPlan.journey.mine, null)
  const module = (name, visible) => first.send('PUT', '/api/settings/modules/' + name, { visible })
  assert.equal((await module('messages', false)).statusCode, 200)
  assert.equal((await summary(first)).nextPlan.journey, undefined)
  assert.equal((await post(later(1))).statusCode, 404)
  await module('messages', true)
  assert.equal((await module('together', false)).statusCode, 200)
  assert.equal((await post(later(1))).statusCode, 409)
  await module('together', true)
  assert.equal((await post(later(1))).statusCode, 201)
  t.mock.timers.setTime(Date.parse('2026-12-19T00:01:00+08:00'))
  assert.equal((await post(later(1))).statusCode, 409)
})

test('shared covers follow gallery visibility, reset and deletion, and stale diary deletes are rejected', async t => {
  const { first, second, stranger } = await twoResidents(t)
  const cover = (who, photoId) => who.send('PUT', '/api/dashboard/cover', { photoId })
  const read = async () => (await second.send('GET', '/api/dashboard/')).json().coverId
  assert.equal((await cover(stranger, null)).statusCode, 401)
  assert.equal((await cover(first, randomUUID())).statusCode, 404)
  const image = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#ba7563' } }).jpeg().toBuffer()
  const photo = await upload(first, image, 'cover.jpg', '封面测试')
  assert.equal(photo.statusCode, 201, photo.payload)
  const id = photo.json().id
  assert.equal((await cover(second, id)).statusCode, 200)
  assert.equal(await read(), id)
  await first.send('PUT', '/api/settings/modules/gallery', { visible: false })
  assert.equal(await read(), null)
  assert.equal((await cover(first, id)).statusCode, 404)
  await first.send('PUT', '/api/settings/modules/gallery', { visible: true })
  assert.equal((await cover(first, null)).json().coverId, null)
  assert.equal(await read(), null)
  await cover(first, id)
  assert.equal((await first.send('DELETE', '/api/gallery/' + id)).statusCode, 200)
  assert.equal(await read(), null)
  assert.equal((await cover(second, id)).statusCode, 404)
  const path = '/api/journal/diary/2025-01-02'
  const write = (content, expectedUpdatedAt) => first.send('PUT', path, { title: '', content, mood: null, expectedUpdatedAt })
  const firstVersion = (await write('第一版', null)).json().updatedAt
  const latest = (await write('另一台设备的修改', firstVersion)).json().updatedAt
  assert.equal((await first.send('DELETE', path + '?version=' + firstVersion)).statusCode, 409)
  assert.equal((await first.send('GET', path)).json().entry.content, '另一台设备的修改')
  assert.equal((await first.send('DELETE', path + '?version=' + latest)).statusCode, 200)
})
test('shared drawings keep both strokes, reject wrong authors, enforce bounds and survive lost acknowledgements', async t => {
  const { dir, close } = await workspace(t)
  const accounts = await seed(dir)
  const { app } = await createApp({ dataDir: dir })
  close(() => app.close())
  const a = session(app), b = session(app)
  await a.login(accounts[0])
  await b.login(accounts[1])
  const path = '/api/together/moments'
  const post = { kind: 'good', id: randomUUID(), text: '星光画', drawing: '120098122110.234212' }
  const item = path + '/' + post.id
  const reply = { text: '一起画完', drawing: '200100331200' }
  assert.equal((await session(app).send('GET', item)).statusCode, 401)
  for (const drawing of ['A', '500120', '152261', '302155.', '120088'.repeat(417), Array(13).fill('000000').join('.')]) {
    assert.equal((await a.send('POST', path, { ...post, drawing })).statusCode, 400)
  }
  assert.equal((await a.send('POST', path, post)).statusCode, 201)
  assert.equal((await a.send('POST', path, post)).statusCode, 200)
  assert.equal((await a.send('POST', path, { ...post, drawing: '200200' })).statusCode, 409)
  assert.equal((await a.send('PUT', item + '/reply', reply)).statusCode, 403)
  assert.equal((await b.send('PUT', item + '/reply', { ...reply, drawing: '999999' })).statusCode, 400)
  assert.equal((await b.send('PUT', item + '/reply', reply)).statusCode, 200)
  assert.equal((await b.send('PUT', item + '/reply', reply)).statusCode, 200)
  assert.equal((await b.send('PUT', item + '/reply', { ...reply, drawing: '082016' })).statusCode, 409)
  const pair = (await a.send('GET', path + '?order=activity')).json().items
  assert.equal(pair.length, 1)
  assert.equal(pair[0].drawing, post.drawing)
  assert.equal(pair[0].replyDrawing, reply.drawing)
  assert.equal((await a.send('DELETE', item)).statusCode, 409)
  const id = randomUUID()
  assert.equal((await a.send('POST', path, { ...post, id })).statusCode, 201)
  assert.equal((await a.send('DELETE', path + '/' + id)).statusCode, 200)
  assert.equal((await b.send('GET', path + '/' + id)).json().item, null)
  const plain = { id: randomUUID(), kind: 'good', text:'晚安' }
  assert.equal((await a.send('POST', path, plain)).statusCode, 201)
  assert.equal((await b.send('PUT', path + '/' + plain.id + '/reply', reply)).statusCode, 400)
  assert.equal((await b.send('PUT', path + '/' + plain.id + '/reply', {text:'好梦'})).statusCode, 200)
})


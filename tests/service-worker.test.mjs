import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')

function createWorker(fetch) {
  const listeners = new Map()
  const entries = new Map()
  const effects = []
  const cacheKey = request => typeof request === 'string' ? request : request.href ?? request.url
  const cache = {
    async match(request) { return entries.get(cacheKey(request))?.clone() },
    async put(request, response) { entries.set(cacheKey(request), response.clone()) },
    async delete(request) { return entries.delete(cacheKey(request)) },
    async keys() { return Array.from(entries.keys(), url => new Request(url)) },
  }
  const self = {
    location: { origin: 'https://hut.example' },
    clients: { claim: async () => {} },
    addEventListener(type, listener) { listeners.set(type, listener) },
    skipWaiting: async () => {},
  }
  const caches = { open: async () => cache, keys: async () => [] }
  vm.runInNewContext(source, { self, caches, fetch, Request, Response, URL, setTimeout, clearTimeout })
  return {
    entries,
    async settled() { await Promise.all(effects.splice(0)) },
    async forget(id, accountId) {
      let job
      listeners.get('message')({ data: { type: 'forget-photo', id, accountId }, waitUntil(promise) { job = promise } })
      await job
    },
    async checkForUpdate() {
      const messages = []
      let work
      listeners.get('message')({
        data: { type: 'check-app-shell' },
        source: { postMessage: message => messages.push(message) },
        waitUntil(promise) { work = promise },
      })
      await work
      return messages
    },
    async request(url, mode = 'same-origin') {
      let result
      listeners.get('fetch')({
        request: { url, mode, method: 'GET' },
        respondWith(response) { result = response },
        waitUntil(promise) { effects.push(promise) },
      })
      return result
    },
  }
}

test('a saved private thumbnail is returned without waiting for the network', async () => {
  let requests = 0
  const worker = createWorker(async () => {
    requests++
    throw new Error('The mobile connection is slow')
  })
  const url = 'https://hut.example/api/gallery/media/123/thumb?cacheUser=7'
  worker.entries.set(url, new Response('saved thumbnail', { headers: { 'Content-Type': 'image/webp' } }))

  const response = await worker.request(url)

  assert.equal(await response.text(), 'saved thumbnail')
  assert.equal(requests, 0)
})

const home = 'https://hut.example/'
const shellKey = '/__xiaowu_app_shell__'
const page = body => new Response(body, { headers: { 'Content-Type': 'text/html' } })

test('a slow navigation renders the saved startup page before the network completes', async () => {
  const network = Promise.withResolvers()
  const worker = createWorker(() => network.promise)
  worker.entries.set(shellKey, page('saved home'))
  const response = await worker.request(home, 'navigate')
  assert.equal(await response.text(), 'saved home')
  network.resolve(new Response('still offline', { status: 503 }))
})

test('a release with a missing startup script cannot replace the working startup page', async () => {
  const markup = '<script type="module" src="/assets/index-new.js"></script>'
  const worker = createWorker(async request => request.url === home ? page(markup) : new Response(null, { status: 404 }))
  worker.entries.set(shellKey, page('saved home'))
  assert.equal(await (await worker.request(home, 'navigate')).text(), 'saved home')
  assert.equal(await worker.entries.get(shellKey).clone().text(), 'saved home')
})

test('a healthy release caches the startup script before switching the startup page', async () => {
  const scriptUrl = new URL('/assets/index-new.js', home).href
  const markup = '<script type="module" src="/assets/index-new.js"></script>'
  const worker = createWorker(async request => request.url === home ? page(markup) :
    new Response('new script', { headers: { 'Content-Type': 'application/javascript' } }))
  worker.entries.set(shellKey, page('saved home'))
  assert.equal(await (await worker.request(home, 'navigate')).text(), markup)
  assert.equal(await worker.entries.get(scriptUrl).clone().text(), 'new script')
  assert.equal(await worker.entries.get(shellKey).clone().text(), markup)
})

test('a slow release keeps the current page usable and reports an update after the new entry is cached', async () => {
  const scriptUrl = new URL('/assets/index-new.js', home).href
  const markup = '<script type="module" src="/assets/index-new.js"></script>'
  const script = Promise.withResolvers()
  const worker = createWorker(async request => request.url === home ? page(markup) : script.promise)
  worker.entries.set(shellKey, page('saved home'))
  assert.equal(await (await worker.request(home, 'navigate')).text(), 'saved home')
  const update = worker.checkForUpdate()
  assert.equal(await worker.entries.get(shellKey).clone().text(), 'saved home')
  script.resolve(new Response('new script', { headers: { 'Content-Type': 'application/javascript' } }))
  assert.equal(JSON.stringify(await update), JSON.stringify([{ type: 'app-shell-ready', entry: '/assets/index-new.js' }]))
  assert.equal(await worker.entries.get(scriptUrl).clone().text(), 'new script')
  assert.equal(await worker.entries.get(shellKey).clone().text(), markup)
})

test('a thumbnail that is not cached is downloaded and saved for the next visit', async () => {
  let requests = 0
  const worker = createWorker(async () => {
    requests++
    return new Response('new thumbnail', { headers: { 'Content-Type': 'image/webp' } })
  })
  const url = 'https://hut.example/api/gallery/media/456/thumb?cacheUser=7'

  const response = await worker.request(url)

  assert.equal(await response.text(), 'new thumbnail')
  assert.equal(requests, 1)
  assert.equal(await (await worker.entries.get(url).clone()).text(), 'new thumbnail')
})

test('a native launch immediately displays the verified UI and checks the canonical release separately', async () => {
  const request = Promise.withResolvers()
  const paths = []
  const worker = createWorker(input => {
    paths.push(new URL(input.url ?? input.href).pathname)
    return request.promise
  })
  worker.entries.set(shellKey, page('verified web release'))
  const response = await worker.request(home + 'messages?__hut_open=10','navigate')
  assert.equal(await response.text(), 'verified web release')
  request.resolve(new Response(null, {status:503}))
  await worker.settled()
  assert.deepEqual(paths, ['/'])
  assert.equal(await worker.entries.get(shellKey).clone().text(), 'verified web release')
})

test('an APK fallback never pins the packaged release ahead of a future web update', async () => {
  const worker = createWorker(async input => input.url === home ? new Response(null,{status:502}) : page('apk'))
  assert.equal(await (await worker.request(home+'?__hut_open=10','navigate')).text(),'apk')
  await worker.settled()
  assert.equal(worker.entries.has(shellKey), false)
})

test('invalid cached CSS and an HTML error page cannot activate an incomplete update', async () => {
  const markup = '<script src="/assets/index-new.js"></script><link href="/assets/style-bad.css">'
  const worker = createWorker(async request => request.url === home ? page(markup) :
    request.href?.endsWith('.js') ? new Response('ok',{headers:{'Content-Type':'application/javascript'}}) : page('bad'))
  worker.entries.set(shellKey, page('saved home'))
  worker.entries.set(home+'assets/style-bad.css', page('bad'))
  await worker.checkForUpdate()
  assert.equal(await worker.entries.get(shellKey).clone().text(),'saved home')
})

test('repeat viewing uses bounded account-specific memory, removal evicts it and originals stay out', async () => {
  let count = 0
  const worker = createWorker(async () => {
    count++
    return new Response('image',{headers:{'Content-Type':'image/webp','Content-Length':'5'}})
  })
  const photo = 'c71bad29-790f-49a9-a52c-e3523470552a'
  const base = home + 'api/gallery/media/' + photo
  const media = base + '/preview?cacheUser=4'
  for(const url of [media,media,media.replace('=4','=5')]) {
    assert.equal(await (await worker.request(url)).text(),'image')
    await worker.settled()
  }
  assert.equal(count,2)
  assert.equal(worker.entries.size,0)
  await worker.forget(photo,4)
  await worker.request(media)
  await worker.settled()
  assert.equal(count,3)
  assert.equal(await worker.request(base+'/original?cacheUser=4'),undefined)
  assert.equal(await worker.request(base+'/preview'),undefined)
  assert.equal(await worker.request('https://elsewhere.example/assets/index-12345678.js'),undefined)
  assert.equal(await worker.request(home+'api/messages/'),undefined)
})

test('offline full-screen photo can fall back to a cached thumbnail for the same account', async () => {
  const worker = createWorker(async () => { throw new Error('connection lost') })
  const base = home+'api/gallery/media/123'
  worker.entries.set(base+'/thumb?cacheUser=3',new Response('mine'))
  assert.equal(await (await worker.request(base+'/preview?cacheUser=3')).text(),'mine')
  assert.equal((await worker.request(base+'/preview?cacheUser=4')).type,'error')
})

test('a new APK opens over an older home without losing a later staged release', async () => {
  const local = home + 'api/app-shell/messages?__hut_start=12'
  const worker = createWorker(async request => request.url === local ? page('packaged v12') : new Response(null, {status:503}))
  for (const old of ['legacy', '<meta name="xiaowu-android" content="11">']) {
    worker.entries.set(shellKey, page(old))
    assert.equal(await (await worker.request(local,'navigate')).text(), 'packaged v12')
    await worker.settled()
    assert.equal(await worker.entries.get(shellKey).clone().text(), old)
  }
  for (const code of [12, 13]) {
    const staged = '<meta name="xiaowu-android" content="' + code + '">verified web update'
    worker.entries.set(shellKey, page(staged))
    assert.equal(await (await worker.request(local,'navigate')).text(), staged)
    await worker.settled()
  }
})

test('a damaged bundle on a disconnected phone still has the previous complete home', async () => {
  const worker = createWorker(async () => { throw Error('offline') })
  worker.entries.set(shellKey, page('last complete home'))
  const result = await worker.request(home + 'api/app-shell/?__hut_start=12', 'navigate')
  assert.equal(await result.text(), 'last complete home')
  await worker.settled()
})

test('ordinary API calls and unknown deep links cannot be intercepted as app screens', async () => {
  const worker = createWorker(async () => { throw Error('unexpected fetch') })
  for (const target of ['api/messages/?__hut_start=12', 'api/app-shell/unknown?__hut_start=12', 'api/app-shell/messages']) {
    assert.equal(await worker.request(home + target, 'navigate'), undefined)
  }
  assert.equal(await worker.request(home + 'api/app-shell/messages?__hut_start=12'), undefined)
})

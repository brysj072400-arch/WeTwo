import { createApp } from './app.js'
import { startLan } from './lan.js'

const { app, config, stopLiveUpdates } = await createApp({ logger: true })
let closeLan: (() => Promise<void>) | undefined
let closing = false
function stop() {
  if (closing) return
  closing = true
  void (async () => {
    stopLiveUpdates?.()
    await closeLan?.()
    await app.close()
  })().catch(error => { console.error(error); process.exitCode = 1 })
}
process.once('disconnect', stop)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop)
try {
  const address = await app.listen({ host: '127.0.0.1', port: config.server.port })
  console.log(`小屋已启动 ${address}`)
  if (config.server.lan && !closing) closeLan = startLan(app, config.server.lan)
} catch (error) {
  await app.close()
  throw error
}

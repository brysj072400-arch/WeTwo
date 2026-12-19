import { readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:https'
import { BlockList } from 'node:net'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { lanCertificateDir, lanOrigin, type LanConfig } from './config.js'

export function startLan(app: FastifyInstance, lan: LanConfig) {
  const allowed = new BlockList()
  if (lan.allowedClients) {
    allowed.addAddress(lan.address) // Local health check over the same HTTPS endpoint.
    for (const address of lan.allowedClients) allowed.addAddress(address)
  } else {
    allowed.addSubnet(lan.address, lan.prefixLength)
  }
  let server: Server | undefined
  let starting = false
  let stopped = false

  async function listen() {
    if (server || starting || stopped) return
    starting = true
    try {
      const [pfx, passphrase] = await Promise.all([
        readFile(join(lanCertificateDir, `${lan.address}.pfx`)),
        readFile(join(lanCertificateDir, `${lan.address}.password`), 'utf8'),
      ])
      if (stopped) return
      const listener = createServer({ pfx, passphrase, minVersion: 'TLSv1.2', requestTimeout: 90_000 }, (request, response) => {
        const address = request.socket.remoteAddress
        if (!address || !allowed.check(address)) {
          response.writeHead(403, { Connection: 'close' }).end()
          return
        }
        app.routing(request, response)
      })
      listener.on('error', error => {
        app.log.warn({ err: error }, '局域网入口暂时无法监听，将自动重试')
        server = undefined
      })
      listener.listen(lan.port, lan.address, () => app.log.info(`局域网入口已启动 ${lanOrigin(lan)}`))
      server = listener
    } catch (error) {
      app.log.warn({ err: error }, '局域网入口暂不可用，将自动重试')
    } finally {
      starting = false
    }
  }

  // The Wi-Fi address may arrive after the Windows startup task has already run.
  const timer = setInterval(() => void listen(), 30_000).unref()
  void listen()
  return async () => {
    stopped = true
    clearInterval(timer)
    const listener = server
    if (listener) await new Promise<void>(resolve => listener.close(() => resolve()))
  }
}

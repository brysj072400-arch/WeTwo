import type { FastifyInstance, FastifyBaseLogger, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import type { AnySchema } from 'ajv'
import type { Identity } from '../shared/protocol.js'

export interface PluginManifest {
  id: string
  name: string
  version: string
  apiVersion: number
  client: boolean
}

export interface Event<T = unknown> {
  name: string
  data: T
  occurredAt: number
}

type Listener = (event: Event) => void | Promise<void>

export class EventBus {
  private listeners = new Map<string, Set<Listener>>()

  constructor(private logger: FastifyBaseLogger) {}

  subscribe<T>(name: string, receive: (event: Event<T>) => void | Promise<void>): () => void {
    const listeners = this.listeners.get(name) ?? new Set()
    const listener: Listener = event => receive(event as Event<T>)
    listeners.add(listener)
    this.listeners.set(name, listeners)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) this.listeners.delete(name)
    }
  }

  publish<T>(name: string, data: T): void {
    const event = Object.freeze({ name, data, occurredAt: Date.now() })
    for (const receive of this.listeners.get(name) ?? []) {
      Promise.resolve().then(() => receive(event)).catch(error => {
        this.logger.error({ event: name, err: error }, '插件事件处理失败')
      })
    }
  }
}

export class Capabilities {
  private providers = new Map<string, unknown>()

  provide<T>(name: string, implementation: T): () => void {
    if (this.providers.has(name)) throw new Error(`能力已注册 ${name}`)
    this.providers.set(name, implementation)
    return () => { this.providers.delete(name) }
  }

  get<T>(name: string): T | undefined {
    return this.providers.get(name) as T | undefined
  }
}

export interface PluginContext<T extends object> {
  readonly id: string
  readonly options: Readonly<T>
  readonly routes: FastifyInstance
  readonly storage: { db: DatabaseSync; table: (name: string) => string }
  readonly dataDir: string
  readonly timezone: string
  readonly publicOrigin?: string
  readonly events: EventBus
  readonly capabilities: Capabilities
  readonly logger: FastifyBaseLogger
  actor(request: FastifyRequest): Identity
  partner(request: FastifyRequest): Identity
}

interface PluginDefinition<T extends object> {
  schema: AnySchema
  defaults: T
  migrations?: readonly string[]
  publicOptions?: (options: T) => Record<string, unknown>
  mount(context: PluginContext<T>): void | Promise<void>
}

export function definePlugin<T extends object>(definition: PluginDefinition<T>): PluginDefinition<object> {
  return {
    ...definition,
    publicOptions: definition.publicOptions ? options => definition.publicOptions?.(options as T) ?? {} : undefined,
    mount: context => definition.mount(context as PluginContext<T>),
  }
}

export class HttpError extends Error {
  constructor(readonly statusCode: number, message: string) { super(message) }
}

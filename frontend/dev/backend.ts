import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { get, type IncomingMessage } from 'node:http'
import { join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { normalizePath, type Plugin, type ViteDevServer } from 'vite'

const sources = [
  'backend/crates',
  'backend/migrations',
  'backend/Cargo.toml',
  'backend/Cargo.lock',
  'proto',
  'buf.yaml',
  'buf.gen.yaml',
]

async function generateClient(cwd: string, signal: AbortSignal) {
  const buf = spawn(
    'buf',
    ['generate'],
    { cwd, signal, stdio: 'inherit' },
  )
  const [code] = await once(buf, 'close')

  if (code !== 0) throw new Error('Protobuf generation failed')
}

async function build(cwd: string, signal: AbortSignal) {
  const cargo = spawn(
    'cargo',
    ['build', '-p', 'mind-server', '--message-format=json-render-diagnostics'],
    { cwd, signal, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  let executable: string | undefined

  // Cargo reports the actual binary location even with a custom target directory.
  createInterface({ input: cargo.stdout }).on('line', (line) => {
    const artifact = JSON.parse(line)

    if (artifact.target?.name === 'mind-server' && artifact.executable) {
      executable = artifact.executable
    }
  })

  const [code] = await once(cargo, 'close')

  if (code !== 0 || !executable) throw new Error('Backend build failed')

  return executable
}

function healthy(bind: string, host: string) {
  return new Promise<boolean>((done) => {
    const request = get(
      'http://' + bind + '/health',
      { headers: { host }, timeout: 1000 },
      (response) => {
        response.resume()
        done(response.statusCode === 200)
      },
    )
    request.on('timeout', () => request.destroy())
    request.on('error', () => done(false))
  })
}

// A local tunnel can present a different loopback host and port to the browser.
// Validate the browser-facing pair before translating it for the Rust server.
export function forwardLoopback(request: IncomingMessage, target: string) {
  const { host, origin } = request.headers

  if (
    request.socket.remoteAddress !== '127.0.0.1' ||
    !host ||
    host === target ||
    !/^(?:localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/.test(host)
  ) {
    return
  }

  if (origin === 'http://' + host) {
    request.headers.origin = 'http://' + target
  } else if (
    origin !== undefined ||
    request.method !== 'GET' ||
    request.headers.upgrade
  ) {
    return
  }

  request.headers.host = target
}

export function createBackend(bind: string) {
  const controller = new AbortController()
  const { signal } = controller
  let vite: ViteDevServer
  let host: string | undefined
  let child: ChildProcess | undefined
  let timer: NodeJS.Timeout | undefined
  let switching: Promise<void> | undefined

  async function stop() {
    const previous = child
    child = undefined

    if (!previous?.kill()) return

    const force = setTimeout(() => previous.kill('SIGKILL'), 2000)
    await once(previous, 'exit')
    clearTimeout(force)
  }

  function onExit() {
    child?.kill()
  }

  const plugin: Plugin = {
    name: 'mind-backend',
    apply: (_, env) => env.command === 'serve' && env.mode === 'fullstack',
    configureServer(server) {
      vite = server
    },
    // On config reload Vite constructs the next server before closing the old
    // one. Wait until buildStart to take ownership of the backend port.
    async buildStart() {
      const { config, watcher } = vite
      const root = resolve(config.root, '..')
      const cwd = join(root, 'backend')
      const localHost = '127.0.0.1:' + config.server.port
      host = localHost
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        MIND_BIND: bind,
        MIND_ORIGIN: 'http://' + localHost,
      }

      if (config.server.host !== '127.0.0.1') {
        throw new Error('Local development requires a loopback host')
      }

      // Only a fresh development setup should opt into local accounts by default.
      if (
        !existsSync(join(cwd, '.env')) &&
        !existsSync(join(root, '.env')) &&
        !env.GOOGLE_CLIENT_ID &&
        !env.DATABASE_URL
      ) {
        env.MIND_LOCAL_AUTH ??= 'true'
      }

      async function replace(executable: string) {
        await stop()
        signal.throwIfAborted()

        const options = { cwd, env, stdio: 'inherit' } as const
        const server = spawn(executable, options)
        child = server
        await once(server, 'spawn')

        for (let attempt = 0; attempt < 100; attempt++) {
          signal.throwIfAborted()

          if (server.exitCode !== null || server.signalCode !== null) break
          if (await healthy(bind, localHost)) return

          await delay(100)
        }

        await stop()

        throw new Error('MIND failed to start on ' + bind)
      }

      async function restart(generate: boolean) {
        signal.throwIfAborted()

        if (generate) await generateClient(root, signal)

        const executable = await build(cwd, signal)
        switching = replace(executable)

        try {
          await switching
        } finally {
          switching = undefined
        }
      }

      if (await healthy(bind, localHost)) {
        throw new Error('Another server is already listening on ' + bind)
      }

      process.once('exit', onExit)

      let pending = restart(false)
      let generate = false

      watcher.add(sources.map((source) => join(root, source)))
      watcher.on('all', (event, path) => {
        if (event !== 'add' && event !== 'change' && event !== 'unlink') return

        const file = normalizePath(relative(root, path))
        const schema = file.startsWith('proto/') || file.startsWith('buf.')

        if (!schema && !file.startsWith('backend/')) return

        generate ||= schema
        clearTimeout(timer)
        timer = setTimeout(() => {
          pending = pending
            .then(() => {
              const refresh = generate
              generate = false

              return restart(refresh)
            })
            .catch((error) => {
              if (!signal.aborted) config.logger.error(String(error))
            })
        }, 200)
      })

      await pending
    },
    async closeServer() {
      clearTimeout(timer)
      controller.abort()
      process.off('exit', onExit)
      await stop()
    },
  }

  // Keep serving during compilation. Hold HTTP and WebSocket requests only
  // while the previous binary exits and the replacement becomes healthy.
  const proxy = {
    target: 'http://' + bind,
    bypass(request: IncomingMessage) {
      if (host) forwardLoopback(request, host)

      return switching
    },
  }

  return { plugin, proxy }
}

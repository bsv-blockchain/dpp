// Record lifecycle of disposable fixture servers. Only their own TCP listeners are eligible.
import { Server, Socket } from 'node:net'
import { appendFileSync } from 'node:fs'
import { threadId } from 'node:worker_threads'
const live = new Set()
const expectRefusal = Symbol.for('dpp.shutdown.expectRefusal')
const closedForProbe = new Set()
const emit = Server.prototype.emit, connect = Socket.prototype.connect
const trace = event => appendFileSync(process.env.TRACE, JSON.stringify({ pid: process.pid, threadId, ...event }) + '\n')
const fail = () => {
  trace({ event:'refused' })
  throw new Error('Only the running test server can be reached')
}
Server.prototype.emit = function (event, ...rest) {
  if (event === 'listening') {
    const addr = this.address()
    if (addr && typeof addr === 'object') {
      if (process.env.SCOPE !== 'collect' || addr.address !== '127.0.0.1') fail()
      const port = addr.port
      if (live.has(port) || closedForProbe.has(port)) fail()
      live.add(port)
      trace({ event:'open', port })
      this.once('close', () => {
        live.delete(port)
        if (this[expectRefusal] === true) {
          closedForProbe.add(port)
          trace({ event:'closingForProbe', port })
        }
        trace({ event:'close', port })
      })
    }
  }
  return emit.call(this, event, ...rest)
}
Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0]
  const host = typeof target === 'object' ? target.host : args[1]
  const port = Number(typeof target === 'object' ? target.port : target)
  if (process.env.SCOPE !== 'collect' || host !== '127.0.0.1') fail()
  if (closedForProbe.delete(port)) {
    trace({ event:'probe', port })
    this.prependOnceListener('connect', () => { this.destroy(); fail() })
    this.once('error', error => {
      if (error.code !== 'ECONNREFUSED' || error.syscall !== 'connect' || error.address !== host || error.port !== port) fail()
      trace({ event:'refusal', port })
    })
    return connect.apply(this, args)
  }
  if (!live.has(port)) fail()
  trace({ event:'connect', port })
  return connect.apply(this, args)
}
trace({ event:'start', mode:process.env.SCOPE })

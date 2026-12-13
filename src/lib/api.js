import { io } from 'socket.io-client'

// In production the game server also serves this site, so everything is same-origin.
// VITE_SERVER_URL is only needed if you host the frontend somewhere else.
export const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '')

export async function api(path, body) {
  let res
  try {
    res = await fetch(`${SERVER_URL}/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw Object.assign(new Error('Can’t reach the game server. Check your internet connection.'), { code: 'OFFLINE' })
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { code: data.code, status: res.status })
  return data
}

export function connectSocket(namespace) {
  return io(`${SERVER_URL}${namespace}`, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
  })
}

/** emit with acknowledgement and a timeout, resolved with the server's reply. */
export function request(socket, event, payload = {}, timeoutMs = 10000) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: 'Not connected to the game server yet. Try again in a second.', code: 'OFFLINE' })
    socket.timeout(timeoutMs).emit(event, payload, (err, res) => {
      resolve(err ? { error: 'The server didn’t respond. Check your connection.', code: 'TIMEOUT' } : res || {})
    })
  })
}

let configPromise = null
export function getPublicConfig() {
  if (!configPromise) {
    configPromise = api('/config').catch((err) => {
      configPromise = null
      throw err
    })
  }
  return configPromise
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older browsers / non-HTTPS: fall back to a hidden textarea.
    try {
      const el = document.createElement('textarea')
      el.value = text
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      const ok = document.execCommand('copy')
      el.remove()
      return ok
    } catch {
      return false
    }
  }
}

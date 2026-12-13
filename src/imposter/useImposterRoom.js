import { useCallback, useEffect, useRef, useState } from 'react'
import { connectSocket, request } from '../lib/api'

const SESSION_KEY = 'imposter_online_session'

function readSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')
  } catch {
    return null
  }
}
function writeSession(value) {
  try {
    if (value) localStorage.setItem(SESSION_KEY, JSON.stringify(value))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    // ignore
  }
}

export const hasSavedImposterSession = () => Boolean(readSession())

/**
 * Online Imposter room connection. The server holds the game; this hook mirrors the view
 * the server sends to *this* player and exposes the actions.
 */
export function useImposterRoom({ enabled }) {
  const socketRef = useRef(null)
  const [connected, setConnected] = useState(false)
  const [room, setRoom] = useState(null)
  const [notice, setNotice] = useState('')
  const [restoring, setRestoring] = useState(() => Boolean(readSession()))

  useEffect(() => {
    if (!enabled) return undefined
    const socket = connectSocket('/imposter')
    socketRef.current = socket

    socket.on('connect', async () => {
      setConnected(true)
      const saved = readSession()
      if (!saved) {
        setRestoring(false)
        return
      }
      const res = await request(socket, 'room:reconnect', saved)
      if (!res.success) {
        writeSession(null)
        setRoom(null)
        if (res.code !== 'OFFLINE' && res.code !== 'TIMEOUT') setNotice(res.error || 'That room has ended.')
      }
      setRestoring(false)
    })
    socket.on('disconnect', () => setConnected(false))
    socket.on('imposter:state', (state) => setRoom(state))
    socket.on('room:closed', () => {
      writeSession(null)
      setRoom(null)
      setNotice('The room was closed.')
    })
    socket.on('session:replaced', () => {
      setRoom(null)
      setNotice('You opened this game in another tab or device, so this one was disconnected.')
    })
    socket.on('server:restarting', () => setNotice('The game server is restarting. You will reconnect in a moment.'))

    return () => {
      socket.removeAllListeners()
      socket.disconnect()
      socketRef.current = null
    }
  }, [enabled])

  const send = useCallback((event, payload) => request(socketRef.current, event, payload), [])

  const enterRoom = useCallback(async (event, payload) => {
    const res = await send(event, payload)
    if (res.success) writeSession({ roomCode: res.roomCode, sessionToken: res.sessionToken })
    return res
  }, [send])

  const leave = useCallback(async () => {
    writeSession(null)
    setRoom(null)
    await send('room:leave', {})
  }, [send])

  return {
    connected,
    room,
    restoring,
    notice,
    clearNotice: () => setNotice(''),
    createRoom: (payload) => enterRoom('room:create', payload),
    joinRoom: (roomCode, playerName) => enterRoom('room:join', { roomCode, playerName }),
    leave,
    setWord: (word, category) => send('host:setWord', { word, category }),
    startRound: (passToken) => send('host:startRound', { passToken }),
    startDiscussion: () => send('host:startDiscussion'),
    startVoting: () => send('host:startVoting'),
    forceTally: () => send('host:forceTally'),
    finalizeTieBreaker: () => send('host:finalizeTieBreaker'),
    nextRound: () => send('host:nextRound'),
    vote: (targets) => send('player:vote', { targets }),
    tieVote: (target) => send('player:tieVote', { target }),
  }
}

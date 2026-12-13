import { useState, useEffect, useRef, useCallback } from 'react'
import { connectSocket } from '../../lib/api'

const KEYS = ['mafia_room_code', 'mafia_player_id', 'mafia_session_token']
const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v)
    } catch {
      // ignore
    }
  },
  clear: () => KEYS.forEach((k) => {
    try {
      localStorage.removeItem(k)
    } catch {
      // ignore
    }
  }),
}

/** Socket connection to the "/mafia" namespace of the game server (same origin in production). */
export function useGameSocket() {
  const [socket, setSocket] = useState(null)
  const [isConnected, setIsConnected] = useState(false)
  const [roomState, setRoomState] = useState(null)
  const [playerId, setPlayerId] = useState(() => store.get('mafia_player_id'))
  const [roomCode, setRoomCode] = useState(() => store.get('mafia_room_code'))
  const [livekitAuth, setLivekitAuth] = useState(null)
  const [error, setError] = useState(null)
  // Server clock minus phone clock, so countdowns are right even when a phone's clock is off.
  const [clockOffset, setClockOffset] = useState(0)

  const socketRef = useRef(null)
  const roomStateRef = useRef(null)

  const resetSession = useCallback((message) => {
    store.clear()
    setRoomCode(null)
    setPlayerId(null)
    setRoomState(null)
    roomStateRef.current = null
    setLivekitAuth(null)
    if (message) setError(message)
  }, [])

  const acceptSession = useCallback((res) => {
    setRoomCode(res.roomCode)
    setPlayerId(res.playerId)
    setLivekitAuth(res.livekitAuth || null)
    store.set('mafia_room_code', res.roomCode)
    store.set('mafia_player_id', res.playerId)
    store.set('mafia_session_token', res.sessionToken)
  }, [])

  useEffect(() => {
    const s = connectSocket('/mafia')
    socketRef.current = s
    setSocket(s)

    s.on('connect', () => {
      setIsConnected(true)
      setError(null)
      const savedCode = store.get('mafia_room_code')
      const savedToken = store.get('mafia_session_token')
      if (savedCode && savedToken) {
        s.emit('room:reconnect', { roomCode: savedCode, sessionToken: savedToken }, (res) => {
          if (res?.success) {
            // Keep the same LiveKit token object if nothing changed, to avoid a needless video reconnect.
            acceptSession(res)
          } else {
            resetSession(res?.code === 'ROOM_GONE' ? 'That room has closed.' : null)
          }
        })
      }
    })

    s.on('disconnect', () => setIsConnected(false))
    s.on('connect_error', () => setError('Can’t reach the game server. Retrying…'))

    s.on('state:sync', (state) => {
      if (typeof state?.serverNow === 'number') setClockOffset(state.serverNow - Date.now())
      roomStateRef.current = state
      setRoomState(state)
    })
    s.on('room:kicked', () => resetSession('The host removed you from the room.'))
    s.on('room:closed', () => resetSession('The room was closed.'))
    s.on('session:replaced', () => {
      setRoomState(null)
      setError('You opened this game in another tab or device, so this one was disconnected.')
    })
    s.on('server:restarting', () => setError('The server is restarting. You will reconnect in a moment.'))

    const handleVisibilityChange = () => {
      if (store.get('mafia_room_code') && s.connected) s.emit('player:visibility', { isAway: document.hidden })
    }
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      s.removeAllListeners()
      s.disconnect()
    }
  }, [acceptSession, resetSession])

  const call = useCallback((event, payload = {}) => {
    return new Promise((resolve) => {
      const s = socketRef.current
      if (!s?.connected) return resolve({ error: 'Not connected to the game server yet.', code: 'OFFLINE' })
      s.timeout(10000).emit(event, payload, (err, res) => {
        resolve(err ? { error: 'The server didn’t respond. Check your connection.', code: 'TIMEOUT' } : res || {})
      })
    })
  }, [])

  /** Resolves with the server reply; rejects with an Error carrying `.code` on failure. */
  const callOrThrow = useCallback(
    async (event, payload) => {
      const res = await call(event, payload)
      if (res?.success) return res
      const err = new Error(res?.error || 'Something went wrong.')
      err.code = res?.code
      throw err
    },
    [call]
  )

  const createRoom = useCallback(
    async (playerName, initialSettings = {}, passToken) => {
      try {
        const res = await callOrThrow('room:create', { playerName, initialSettings, passToken })
        acceptSession(res)
        return res
      } catch (err) {
        if (err.code !== 'PASS_REQUIRED') setError(err.message)
        throw err
      }
    },
    [callOrThrow, acceptSession]
  )

  const joinRoom = useCallback(
    async (code, playerName) => {
      try {
        const res = await callOrThrow('room:join', { roomCode: code.toUpperCase(), playerName })
        acceptSession(res)
        return res
      } catch (err) {
        setError(err.message)
        throw err
      }
    },
    [callOrThrow, acceptSession]
  )

  // Bug fix: leaving used to only clear this phone, leaving a "ghost" in the lobby that blocked Start.
  const leaveRoom = useCallback(() => {
    call('room:leave')
    resetSession(null)
  }, [call, resetSession])

  const phaseId = () => roomStateRef.current?.phaseId

  return {
    socket,
    isConnected,
    roomState,
    playerId,
    roomCode,
    livekitAuth,
    clockOffset,
    error,
    setError,
    createRoom,
    joinRoom,
    leaveRoom,
    toggleReady: () => call('lobby:toggleReady'),
    updateSettings: (settings) => call('lobby:updateSettings', { settings }),
    kickPlayer: (targetId) => call('lobby:kick', { playerId: targetId }),
    startGame: (passToken) => callOrThrow('game:start', { passToken }),
    targetMafia: (targetId) => call('night:mafiaTarget', { phaseId: phaseId(), targetId }),
    saveDoctor: (targetId) => call('night:doctorSave', { phaseId: phaseId(), targetId }),
    noteVillager: (targetId) => call('night:villagerNote', { phaseId: phaseId(), targetId }),
    readyToVote: () => call('day:readyToVote', { phaseId: phaseId() }),
    castVote: (targetId) => call('day:castVote', { phaseId: phaseId(), targetId }),
    playAgain: () => callOrThrow('game:playAgain'),
  }
}

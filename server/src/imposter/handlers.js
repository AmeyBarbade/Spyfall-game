import { createSafeOn } from '../util/safeSocket.js'
import { cleanPlayerName, cleanRoomCode, cleanText, cleanToken, pickInt } from '../util/validate.js'
import { ImposterRoomManager, IMPOSTER_MAX_PLAYERS } from './room.js'

const RATE_LIMITED = { error: 'Too many attempts. Please wait a minute.', code: 'RATE_LIMITED' }

/** Socket.io namespace "/imposter": online Imposter rooms (the role cards never leave the server unfiltered). */
export function registerImposterNamespace({ io, config, passService, logger, limiters, ipOf }) {
  const nsp = io.of('/imposter')
  const rooms = new ImposterRoomManager({ nsp, logger, maxRooms: config.limits.maxRoomsPerGame })
  const requirePass = config.payments.requirePass

  nsp.on('connection', (socket) => {
    const ip = ipOf(socket)
    const on = createSafeOn(socket, { limiter: limiters.events, logger, namespace: 'imposter' })
    let bound = null // { code, playerId }

    function me() {
      if (!bound) return null
      const room = rooms.getRoom(bound.code)
      const player = room?.players.get(bound.playerId)
      return player && player.socketId === socket.id ? { room, player } : null
    }

    function attach(room, player) {
      bound = { code: room.code, playerId: player.id }
      const replaced = room.bindSocket(player.id, socket.id)
      if (replaced) nsp.to(replaced).emit('session:replaced', { roomCode: room.code })
    }

    function leaveCurrent() {
      const ctx = me()
      if (ctx) {
        ctx.room.removePlayer(ctx.player.id)
        ctx.room.broadcast()
      }
      bound = null
    }

    const sessionReply = (room, player) => ({ success: true, roomCode: room.code, playerId: player.id, sessionToken: player.sessionToken })

    /** Runs a host-only room action and broadcasts the result. */
    function hostAction(reply, action) {
      const ctx = me()
      if (!ctx) return reply({ error: 'You are not in a room.' })
      if (ctx.room.hostId !== ctx.player.id) return reply({ error: 'Only the host can do that.' })
      const error = action(ctx.room)
      if (error) return reply(typeof error === 'string' ? { error } : error)
      ctx.room.broadcast()
      reply({ success: true })
    }

    on('room:create', (payload, reply) => {
      if (!limiters.create.take(`imposter:${ip}`)) return reply(RATE_LIMITED)
      const hostName = cleanPlayerName(payload.playerName)
      if (!hostName) return reply({ error: 'Please enter your name (up to 16 characters).', code: 'BAD_NAME' })
      const totalPlayers = pickInt(payload.totalPlayers, { min: 3, max: IMPOSTER_MAX_PLAYERS, fallback: 4 })
      const numImposters = pickInt(payload.numImposters, { min: 1, max: totalPlayers - 1, fallback: 1 })
      const gameName = cleanText(payload.gameName, { max: 40 }) || 'Imposter Game'
      let passExpiresAt = null
      if (requirePass) {
        const token = cleanToken(payload.passToken)
        const pass = token ? passService.check(token) : null
        if (!pass) return reply({ error: 'Hosting an online game needs a Party Pass.', code: 'PASS_REQUIRED' })
        passExpiresAt = pass.exp
      }
      leaveCurrent()
      const room = rooms.createRoom({ hostName, gameName, totalPlayers, numImposters, passExpiresAt })
      const host = room.players.get(room.hostId)
      attach(room, host)
      reply(sessionReply(room, host))
      room.broadcast()
    })

    on('room:join', (payload, reply) => {
      if (!limiters.join.take(`imposter:${ip}`)) return reply(RATE_LIMITED)
      const code = cleanRoomCode(payload.roomCode)
      if (!code) return reply({ error: 'Room codes are 4 characters, like K7QM.', code: 'BAD_CODE' })
      const name = cleanPlayerName(payload.playerName)
      if (!name) return reply({ error: 'Please enter your name (up to 16 characters).', code: 'BAD_NAME' })
      const room = rooms.getRoom(code)
      if (!room) return reply({ error: 'Room not found. Check the code with your host.', code: 'NOT_FOUND' })
      if (room.phase !== 'LOBBY') return reply({ error: 'A round is in progress. Try again when the host is back in the lobby.', code: 'IN_PROGRESS' })
      if (room.players.size >= IMPOSTER_MAX_PLAYERS) return reply({ error: 'This room is full.', code: 'FULL' })
      if (room.nameTaken(name)) return reply({ error: 'Someone in this room already uses that name.', code: 'NAME_TAKEN' })
      leaveCurrent()
      const player = room.addPlayer(name)
      attach(room, player)
      reply(sessionReply(room, player))
      room.broadcast()
    })

    on('room:reconnect', (payload, reply) => {
      const room = rooms.getRoom(cleanRoomCode(payload.roomCode))
      if (!room) return reply({ error: 'That room has closed.', code: 'ROOM_GONE' })
      const token = cleanToken(payload.sessionToken, 200)
      const player = token ? room.getPlayerBySession(token) : null
      if (!player) return reply({ error: 'Your seat in that room has expired.', code: 'SESSION_INVALID' })
      if (bound && bound.playerId !== player.id) leaveCurrent()
      attach(room, player)
      reply(sessionReply(room, player))
      room.broadcast()
    })

    on('room:leave', (payload, reply) => {
      leaveCurrent()
      reply({ success: true })
    })

    on('host:setWord', (payload, reply) => {
      const word = cleanText(payload.word, { max: 60 })
      const category = cleanText(payload.category, { max: 60 }) || 'General'
      if (!word) return reply({ error: 'No word selected.' })
      hostAction(reply, (room) => {
        if (room.phase !== 'LOBBY') return 'Wait for the current round to end.'
        room.setWord(word, category)
      })
    })

    on('host:startRound', (payload, reply) => {
      hostAction(reply, (room) => {
        if (requirePass && !room.hasValidPass()) {
          const token = cleanToken(payload.passToken)
          const pass = token ? passService.check(token) : null
          if (!pass) return { error: 'Your Party Pass has expired. Renew it to keep playing.', code: 'PASS_REQUIRED' }
          room.passExpiresAt = pass.exp
        }
        return room.startRound()
      })
    })

    on('host:startDiscussion', (payload, reply) => hostAction(reply, (room) => room.startDiscussion()))
    on('host:startVoting', (payload, reply) => hostAction(reply, (room) => room.startVoting()))
    on('host:forceTally', (payload, reply) => hostAction(reply, (room) => room.forceTally()))
    on('host:finalizeTieBreaker', (payload, reply) => hostAction(reply, (room) => room.finalizeTieBreaker()))
    on('host:nextRound', (payload, reply) => hostAction(reply, (room) => room.nextRound()))

    on('player:vote', (payload, reply) => {
      const ctx = me()
      if (!ctx) return reply({ error: 'You are not in a room.' })
      const raw = Array.isArray(payload.targets) ? payload.targets : [payload.targets]
      const targets = raw.slice(0, 5).map((t) => cleanPlayerName(t)).filter(Boolean)
      const error = ctx.room.castVote(ctx.player.name, targets)
      if (error) return reply({ error })
      ctx.room.broadcast()
      reply({ success: true })
    })

    on('player:tieVote', (payload, reply) => {
      const ctx = me()
      if (!ctx) return reply({ error: 'You are not in a room.' })
      const error = ctx.room.castTieVote(ctx.player.name, cleanPlayerName(payload.target))
      if (error) return reply({ error })
      ctx.room.broadcast()
      reply({ success: true })
    })

    socket.on('disconnect', () => {
      if (bound) rooms.getRoom(bound.code)?.handleSocketDisconnect(bound.playerId, socket.id)
    })
  })

  return { nsp, rooms }
}

import { createSafeOn } from '../util/safeSocket.js'
import { cleanId, cleanPlayerName, cleanRoomCode, cleanToken } from '../util/validate.js'
import { RoomManager } from './roomManager.js'
import { MAFIA_MAX_PLAYERS, minPlayersFor, sanitizeMafiaSettings } from './settings.js'

const RATE_LIMITED = { error: 'Too many attempts. Please wait a minute.', code: 'RATE_LIMITED' }

/** Socket.io namespace "/mafia": the authoritative control plane for video Mafia rooms. */
export function registerMafiaNamespace({ io, config, passService, logger, limiters, ipOf }) {
  const nsp = io.of('/mafia')
  const rooms = new RoomManager({ nsp, logger, maxRooms: config.limits.maxRoomsPerGame })
  const requirePass = config.payments.requirePass

  nsp.on('connection', (socket) => {
    const ip = ipOf(socket)
    const on = createSafeOn(socket, { limiter: limiters.events, logger, namespace: 'mafia' })
    let bound = null // { code, playerId } of the seat this socket controls

    /** The room/player this socket currently controls, or null if it never joined, was kicked or was replaced. */
    function me() {
      if (!bound) return null
      const room = rooms.getRoom(bound.code)
      if (!room || room.playerSockets.get(bound.playerId) !== socket.id) return null
      const player = room.players.get(bound.playerId)
      return player && !player.left ? { room, player } : null
    }

    function attach(room, player) {
      bound = { code: room.code, playerId: player.id }
      const replaced = room.bindSocket(player.id, socket.id)
      socket.join(room.code)
      if (replaced) {
        nsp.to(replaced).emit('session:replaced', { roomCode: room.code })
        nsp.in(replaced).socketsLeave(room.code)
      }
    }

    /** Creating or joining another room means giving up the current seat. */
    function abandonCurrentSeat() {
      const ctx = me()
      if (ctx) {
        ctx.room.unbindSocket(ctx.player.id, socket.id)
        socket.leave(ctx.room.code)
        ctx.room.fsm.handlePlayerLeft(ctx.player.id, 'LEFT')
      }
      bound = null
    }

    const checkPass = (payload) => {
      const token = cleanToken(payload.passToken)
      return token ? passService.check(token) : null
    }

    on('room:create', async (payload, reply) => {
      if (!limiters.create.take(`mafia:${ip}`)) return reply(RATE_LIMITED)
      const name = cleanPlayerName(payload.playerName)
      if (!name) return reply({ error: 'Please enter your name (up to 16 characters).', code: 'BAD_NAME' })
      let passExpiresAt = null
      if (requirePass) {
        const pass = checkPass(payload)
        if (!pass) return reply({ error: 'Hosting a Mafia room needs a Party Pass.', code: 'PASS_REQUIRED' })
        passExpiresAt = pass.exp
      }
      abandonCurrentSeat()
      const { room, hostPlayer } = rooms.createRoom({ hostName: name, settings: payload.initialSettings, passExpiresAt })
      attach(room, hostPlayer)
      const livekitAuth = await room.getLiveKitTokenForPlayer(hostPlayer.id)
      reply({ success: true, roomCode: room.code, playerId: hostPlayer.id, sessionToken: hostPlayer.sessionToken, livekitAuth })
      room.broadcastSanitizedState()
    })

    on('room:join', async (payload, reply) => {
      if (!limiters.join.take(`mafia:${ip}`)) return reply(RATE_LIMITED)
      const code = cleanRoomCode(payload.roomCode)
      if (!code) return reply({ error: 'Room codes are 4 characters, like K7QM.', code: 'BAD_CODE' })
      const name = cleanPlayerName(payload.playerName)
      if (!name) return reply({ error: 'Please enter your name (up to 16 characters).', code: 'BAD_NAME' })
      const room = rooms.getRoom(code)
      if (!room) return reply({ error: 'Room not found. Check the code with your host.', code: 'NOT_FOUND' })
      if (room.phase !== 'LOBBY') {
        return reply({ error: 'This game has already started. You can join when the host returns to the lobby.', code: 'IN_PROGRESS' })
      }
      if (room.activePlayers.length >= MAFIA_MAX_PLAYERS) return reply({ error: `This room is full (${MAFIA_MAX_PLAYERS} players max).`, code: 'FULL' })
      if (room.nameTaken(name)) return reply({ error: 'Someone in this room already uses that name.', code: 'NAME_TAKEN' })

      abandonCurrentSeat()
      const player = room.addPlayer(name)
      attach(room, player)
      const livekitAuth = await room.getLiveKitTokenForPlayer(player.id)
      reply({ success: true, roomCode: room.code, playerId: player.id, sessionToken: player.sessionToken, livekitAuth })
      room.broadcastSanitizedState()
    })

    on('room:reconnect', async (payload, reply) => {
      const code = cleanRoomCode(payload.roomCode)
      const token = cleanToken(payload.sessionToken, 200)
      const room = code ? rooms.getRoom(code) : null
      if (!room) return reply({ error: 'That room has closed.', code: 'ROOM_GONE' })
      const player = token ? room.getPlayerBySession(token) : null
      if (!player) return reply({ error: 'Your seat in that room has expired.', code: 'SESSION_INVALID' })
      if (bound && (bound.code !== room.code || bound.playerId !== player.id)) abandonCurrentSeat()
      attach(room, player)
      const livekitAuth = await room.getLiveKitTokenForPlayer(player.id)
      reply({ success: true, roomCode: room.code, playerId: player.id, sessionToken: player.sessionToken, livekitAuth })
      room.broadcastSanitizedState()
    })

    on('room:leave', (payload, reply) => {
      abandonCurrentSeat()
      reply({ success: true })
    })

    on('lobby:kick', (payload, reply) => {
      const ctx = me()
      if (!ctx || ctx.room.hostId !== ctx.player.id) return reply({ error: 'Only the host can remove players.' })
      if (ctx.room.phase !== 'LOBBY') return reply({ error: 'Players can only be removed in the lobby.' })
      const targetId = cleanId(payload.playerId)
      if (!targetId || targetId === ctx.player.id || !ctx.room.players.has(targetId)) return reply({ error: 'Player not found.' })
      const targetSocket = ctx.room.playerSockets.get(targetId)
      ctx.room.removePlayer(targetId)
      if (targetSocket) {
        nsp.to(targetSocket).emit('room:kicked', { roomCode: ctx.room.code })
        nsp.in(targetSocket).socketsLeave(ctx.room.code)
      }
      ctx.room.broadcastSanitizedState()
      reply({ success: true })
    })

    on('lobby:updateSettings', (payload, reply) => {
      const ctx = me()
      if (!ctx || ctx.room.phase !== 'LOBBY' || ctx.room.hostId !== ctx.player.id) {
        return reply({ error: 'Only the host can change settings, in the lobby.' })
      }
      ctx.room.settings = sanitizeMafiaSettings(payload.settings, ctx.room.settings)
      ctx.room.broadcastSanitizedState()
      reply({ success: true, settings: ctx.room.settings })
    })

    on('lobby:toggleReady', (payload, reply) => {
      const ctx = me()
      if (!ctx || ctx.room.phase !== 'LOBBY') return reply({ error: 'Not in a lobby.' })
      ctx.player.isReady = !ctx.player.isReady
      ctx.room.broadcastSanitizedState()
      reply({ success: true, isReady: ctx.player.isReady })
    })

    on('game:start', (payload, reply) => {
      const ctx = me()
      if (!ctx || ctx.room.phase !== 'LOBBY') return reply({ error: 'Not in a lobby.' })
      const { room, player } = ctx
      if (room.hostId !== player.id) return reply({ error: 'Only the host can start the game.' })
      const players = room.activePlayers
      const min = minPlayersFor(room.settings)
      if (players.length < min) return reply({ error: `You need at least ${min} players to start.`, code: 'NOT_ENOUGH_PLAYERS' })
      if (players.some((p) => p.isDisconnected)) {
        return reply({ error: 'A player is reconnecting. Wait a few seconds or remove them.', code: 'PLAYER_RECONNECTING' })
      }
      if (!players.every((p) => p.isReady || p.id === room.hostId)) {
        return reply({ error: 'Everyone needs to tap Ready first.', code: 'NOT_READY' })
      }
      if (requirePass && !room.hasValidPass()) {
        const pass = checkPass(payload)
        if (!pass) return reply({ error: 'Your Party Pass has expired. Renew it to start another game.', code: 'PASS_REQUIRED' })
        room.passExpiresAt = pass.exp
      }
      reply({ success: true })
      room.fsm.transitionTo('ROLE_REVEAL')
    })

    on('night:mafiaTarget', (payload, reply) => {
      const ctx = me()
      reply({ success: !!ctx && ctx.room.fsm.handleMafiaTarget(ctx.player.id, cleanId(payload.targetId), payload.phaseId) })
    })

    on('night:doctorSave', (payload, reply) => {
      const ctx = me()
      reply({ success: !!ctx && ctx.room.fsm.handleDoctorSave(ctx.player.id, cleanId(payload.targetId), payload.phaseId) })
    })

    on('night:villagerNote', (payload, reply) => {
      const ctx = me()
      reply({ success: !!ctx && ctx.room.fsm.handleVillagerNote(ctx.player.id, cleanId(payload.targetId), payload.phaseId) })
    })

    on('day:readyToVote', (payload, reply) => {
      const ctx = me()
      reply({ success: !!ctx && ctx.room.fsm.handleReadyToVote(ctx.player.id, payload.phaseId) })
    })

    on('day:castVote', (payload, reply) => {
      const ctx = me()
      const target = payload.targetId === 'SKIP' ? 'SKIP' : cleanId(payload.targetId)
      reply({ success: !!ctx && ctx.room.fsm.handleCastVote(ctx.player.id, target, payload.phaseId) })
    })

    on('game:playAgain', (payload, reply) => {
      const ctx = me()
      if (!ctx || ctx.room.phase !== 'GAME_OVER') return reply({ error: 'The game is not over yet.' })
      if (ctx.room.hostId !== ctx.player.id) return reply({ error: 'Only the host can start a rematch.' })
      reply({ success: true })
      ctx.room.fsm.transitionTo('LOBBY')
    })

    on('player:visibility', (payload) => {
      const ctx = me()
      if (!ctx) return
      const away = !!payload.isAway
      if (ctx.player.isAway !== away) {
        ctx.player.isAway = away
        ctx.room.broadcastSanitizedState()
      }
    })

    socket.on('disconnect', () => {
      if (!bound) return
      rooms.getRoom(bound.code)?.handleSocketDisconnect(bound.playerId, socket.id)
    })
  })

  return { nsp, rooms }
}

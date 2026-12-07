import { AccessToken, RoomServiceClient, TrackSource, TrackType } from 'livekit-server-sdk'

/**
 * LiveKit media plane for Mafia.
 * Without credentials the game runs in Mock Video Mode (avatars instead of video).
 *
 * Night-time silence is enforced with publish permissions (canPublishSources = camera only),
 * not just a remote mute: a remote mute can be undone by the player's own client, and LiveKit
 * does not allow the server to unmute people again in the morning unless remote unmute is enabled.
 */
let settings = { url: '', apiKey: '', apiSecret: '', enabled: false }
let roomService = null
let log = { debug() {}, info() {}, warn() {}, error() {} }

export function configureLiveKit(livekitConfig, logger) {
  settings = { ...livekitConfig }
  if (logger) log = logger
  roomService = null
  if (settings.enabled) {
    try {
      const httpUrl = settings.url.replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://')
      roomService = new RoomServiceClient(httpUrl, settings.apiKey, settings.apiSecret)
      log.info(`[LiveKit] Live video enabled (${httpUrl})`)
    } catch (err) {
      log.error('[LiveKit] Could not initialise RoomServiceClient:', err.message)
      roomService = null
    }
  } else {
    log.info('[LiveKit] No credentials set. Mafia runs in Mock Video Mode (avatars instead of video).')
  }
}

export function isLiveKitConfigured() {
  return Boolean(settings.enabled && roomService)
}

/**
 * media: { canPublish: boolean, mic: boolean }
 *  - canPublish=false: eliminated player, may only watch
 *  - mic=false: camera allowed, microphone blocked (role reveal and night phases)
 */
function permissionFor({ canPublish, mic }) {
  return {
    canSubscribe: true,
    canPublish: Boolean(canPublish),
    canPublishData: false,
    canPublishSources: canPublish ? (mic ? [TrackSource.CAMERA, TrackSource.MICROPHONE] : [TrackSource.CAMERA]) : [],
  }
}

export async function createParticipantToken({ roomName, identity, name, media }) {
  if (!isLiveKitConfigured()) {
    return { livekitEnabled: false, url: null, token: null, roomName }
  }
  try {
    const at = new AccessToken(settings.apiKey, settings.apiSecret, { identity, name, ttl: '6h' })
    const perm = permissionFor(media)
    at.addGrant({
      roomJoin: true,
      room: roomName,
      canSubscribe: true,
      canPublish: perm.canPublish,
      canPublishData: false,
      canPublishSources: perm.canPublishSources,
    })
    return { livekitEnabled: true, url: settings.url, token: await at.toJwt(), roomName }
  } catch (err) {
    log.error('[LiveKit] Token error:', err.message)
    return { livekitEnabled: false, url: null, token: null, roomName }
  }
}

export async function setParticipantMedia(roomName, identity, media) {
  if (!isLiveKitConfigured()) {
    log.debug(`[Mock LiveKit] ${roomName}/${identity} canPublish=${media.canPublish} mic=${media.mic}`)
    return
  }
  try {
    await roomService.updateParticipant(roomName, identity, { permission: permissionFor(media) })
  } catch (err) {
    // Usually "participant not found": they haven't joined video (yet). The token they get on join carries the same rules.
    log.debug(`[LiveKit] updateParticipant ${identity}: ${err.message}`)
    return
  }
  if (!media.canPublish || !media.mic) {
    // Belt and braces: also mute any microphone track still published.
    try {
      const participant = await roomService.getParticipant(roomName, identity)
      for (const track of participant?.tracks || []) {
        const isAudio = track.type === TrackType.AUDIO || track.source === TrackSource.MICROPHONE
        if (isAudio && !track.muted) await roomService.mutePublishedTrack(roomName, identity, track.sid, true)
      }
    } catch (err) {
      log.debug(`[LiveKit] mute ${identity}: ${err.message}`)
    }
  }
}

export async function removeParticipant(roomName, identity) {
  if (!isLiveKitConfigured()) return
  try {
    await roomService.removeParticipant(roomName, identity)
  } catch (err) {
    log.debug(`[LiveKit] removeParticipant ${identity}: ${err.message}`)
  }
}

/** Closing the LiveKit room on cleanup stops billing for anyone who left a tab open. */
export async function deleteLiveKitRoom(roomName) {
  if (!isLiveKitConfigured()) return
  try {
    await roomService.deleteRoom(roomName)
  } catch (err) {
    log.debug(`[LiveKit] deleteRoom ${roomName}: ${err.message}`)
  }
}

import { useState, useEffect, useRef, useCallback } from 'react'
import { Room, RoomEvent, VideoPresets, Track } from 'livekit-client'

// Same list as the server: no talking during role reveal and the night.
const MIC_BLOCKED_PHASES = new Set(['ROLE_REVEAL', 'NIGHT', 'DAWN_COOLDOWN', 'MORNING_REVEAL'])

export function micAllowedIn(phase, isAlive) {
  if (!phase || phase === 'LOBBY' || phase === 'GAME_OVER') return true
  return Boolean(isAlive) && !MIC_BLOCKED_PHASES.has(phase)
}

/**
 * LiveKit media for Mafia. `game` = { phase, isAlive } so the mic follows the game rules on this phone too
 * (the server also enforces them with publish permissions).
 */
export function useLiveKitRoom(livekitAuth, localPlayerId, game = {}) {
  const [isLiveKitActive, setIsLiveKitActive] = useState(false)
  const [activeSpeakers, setActiveSpeakers] = useState([])
  const [simulatedSpeakers, setSimulatedSpeakers] = useState(new Set())
  const [isMicMuted, setIsMicMuted] = useState(false) // what the player chose
  const [isCamMuted, setIsCamMuted] = useState(false)
  const [participantsMap, setParticipantsMap] = useState({})
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [error, setError] = useState(null)

  const roomRef = useRef(null)
  const tokenRef = useRef(null)
  const mediaRequestedRef = useRef(null)
  const wantMicRef = useRef(true)
  const micAllowedRef = useRef(true)
  const audioElementsRef = useRef(new Map())
  const isMock = !livekitAuth?.livekitEnabled || !livekitAuth?.token

  // A reconnect to the game server hands us a fresh token object; only reconnect video when the
  // room or identity actually changed (before, every socket reconnect tore down the video call).
  useEffect(() => {
    tokenRef.current = livekitAuth
  }, [livekitAuth])
  const connectionKey = isMock ? null : `${livekitAuth.url}|${livekitAuth.roomName}|${localPlayerId}`

  const micAllowed = micAllowedIn(game.phase, game.isAlive)

  const refreshParticipants = useCallback(() => {
    const room = roomRef.current
    if (!room) return
    const map = {}
    if (room.localParticipant) map[room.localParticipant.identity] = room.localParticipant
    for (const p of room.remoteParticipants.values()) map[p.identity] = p
    setParticipantsMap(map)
  }, [])

  const applyMic = useCallback(async () => {
    const local = roomRef.current?.localParticipant
    if (!local) return
    const shouldBeOn = wantMicRef.current && micAllowedRef.current
    try {
      if (local.isMicrophoneEnabled !== shouldBeOn) await local.setMicrophoneEnabled(shouldBeOn)
    } catch (err) {
      // Permission not granted yet / revoked by the server for this phase: try again next phase.
      console.warn('[LiveKit] mic:', err.message)
    }
    refreshParticipants()
  }, [refreshParticipants])

  useEffect(() => {
    micAllowedRef.current = micAllowed
    applyMic()
  }, [micAllowed, applyMic])

  useEffect(() => {
    if (!connectionKey) {
      setIsLiveKitActive(false)
      return undefined
    }
    const auth = tokenRef.current
    const audioEls = audioElementsRef.current
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      audioCaptureDefaults: { autoGainControl: true, echoCancellation: true, noiseSuppression: true },
      videoCaptureDefaults: { resolution: VideoPresets.h360.resolution },
    })
    roomRef.current = room

    room.on(RoomEvent.Connected, () => {
      setIsLiveKitActive(true)
      refreshParticipants()
    })
    room.on(RoomEvent.Disconnected, () => setIsLiveKitActive(false))
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => setActiveSpeakers(speakers.map((s) => s.identity)))
    room.on(RoomEvent.ParticipantConnected, refreshParticipants)
    room.on(RoomEvent.ParticipantDisconnected, refreshParticipants)
    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Audio) {
        // Bug fix: audio elements were created but never put on the page, which some phones won't play.
        const el = track.attach()
        el.style.display = 'none'
        document.body.appendChild(el)
        audioEls.set(track.sid, el)
      }
      refreshParticipants()
    })
    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      if (track.kind === Track.Kind.Audio) {
        track.detach().forEach((el) => el.remove())
        audioEls.delete(track.sid)
      }
      refreshParticipants()
    })
    room.on(RoomEvent.LocalTrackPublished, refreshParticipants)
    room.on(RoomEvent.LocalTrackUnpublished, refreshParticipants)
    room.on(RoomEvent.TrackMuted, refreshParticipants)
    room.on(RoomEvent.TrackUnmuted, refreshParticipants)
    room.on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioBlocked(!room.canPlaybackAudio))
    // When the server gives the mic back in the morning, republish it if the player wants it on.
    room.on(RoomEvent.ParticipantPermissionsChanged, () => applyMic())

    room
      .connect(auth.url, auth.token)
      .then(async () => {
        refreshParticipants()
        setAudioBlocked(!room.canPlaybackAudio)
        if (mediaRequestedRef.current) {
          try {
            if (mediaRequestedRef.current.cam) await room.localParticipant.setCameraEnabled(true)
          } catch (e) {
            console.warn('[LiveKit] camera:', e.message)
          }
          await applyMic()
        }
      })
      .catch((err) => {
        console.error('[LiveKit] Connection error:', err)
        setError(err.message)
      })

    return () => {
      room.disconnect()
      audioEls.forEach((el) => el.remove())
      audioEls.clear()
      roomRef.current = null
    }
  }, [connectionKey, refreshParticipants, applyMic])

  // Autoplay was blocked (common on iPhone): the next tap anywhere turns sound on.
  useEffect(() => {
    if (!audioBlocked) return undefined
    const unlock = () => roomRef.current?.startAudio().catch(() => {})
    document.addEventListener('pointerdown', unlock, { once: true })
    return () => document.removeEventListener('pointerdown', unlock)
  }, [audioBlocked])

  const enableLocalMedia = useCallback(
    async ({ mic = true, cam = true } = {}) => {
      mediaRequestedRef.current = { mic, cam }
      wantMicRef.current = mic
      // Bug fix: the buttons used to show "on" even when the player turned mic/cam off in the green room.
      setIsMicMuted(!mic)
      setIsCamMuted(!cam)
      const local = roomRef.current?.localParticipant
      if (!local) return
      try {
        await local.setCameraEnabled(cam)
      } catch (err) {
        console.warn('[LiveKit] camera:', err.message)
      }
      await applyMic()
    },
    [applyMic]
  )

  const unlockAudio = useCallback(async () => {
    try {
      await roomRef.current?.startAudio()
    } catch (err) {
      console.warn('[LiveKit] audio unlock:', err)
    }
  }, [])

  const toggleMic = useCallback(async () => {
    const next = !wantMicRef.current
    wantMicRef.current = next
    setIsMicMuted(!next)
    if (!isMock) await applyMic()
  }, [isMock, applyMic])

  const toggleCam = useCallback(async () => {
    const nextMuted = !isCamMuted
    setIsCamMuted(nextMuted)
    const local = roomRef.current?.localParticipant
    if (isMock || !local) return
    try {
      await local.setCameraEnabled(!nextMuted)
    } catch (err) {
      console.warn('[LiveKit] toggleCam:', err.message)
    }
    refreshParticipants()
  }, [isMock, isCamMuted, refreshParticipants])

  const toggleSimulateSpeaking = useCallback((id) => {
    setSimulatedSpeakers((prev) => {
      const copy = new Set(prev)
      if (copy.has(id)) copy.delete(id)
      else copy.add(id)
      return copy
    })
  }, [])

  const isSpeaking = useCallback(
    (id) => (isMock ? simulatedSpeakers.has(id) : activeSpeakers.includes(id)),
    [isMock, simulatedSpeakers, activeSpeakers]
  )

  return {
    isMock,
    isLiveKitActive,
    participantsMap,
    isMicMuted,
    isCamMuted,
    micAllowed,
    audioBlocked,
    isSpeaking,
    toggleMic,
    toggleCam,
    unlockAudio,
    enableLocalMedia,
    toggleSimulateSpeaking,
    error,
  }
}

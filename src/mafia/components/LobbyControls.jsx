import { useState } from 'react'
import { copyText } from '../../lib/api'
import {
  Copy,
  Check,
  Play,
  Settings,
  Clock,
  Moon,
  Shield,
  LogOut,
  Sparkles,
} from 'lucide-react'

export function LobbyControls({
  roomState,
  localPlayerId,
  onToggleReady,
  onUpdateSettings,
  onStartGame,
  onLeaveRoom,
  onKickPlayer,
}) {
  const [copied, setCopied] = useState(false)
  const [startError, setStartError] = useState('')
  const [starting, setStarting] = useState(false)
  const [showSettingsModal, setShowSettingsModal] = useState(false)

  if (!roomState) return null

  const localPlayer = roomState.players.find((p) => p.id === localPlayerId)
  const isHost = localPlayer?.isHost
  const players = roomState.players || []
  const settings = roomState.settings || {}

  const minPlayers = settings.allowDevMode ? 3 : 5
  const canStart =
    isHost &&
    players.length >= minPlayers &&
    players.every((p) => p.isReady || p.isHost) &&
    !players.some((p) => p.isDisconnected) &&
    !starting

  const readyCount = players.filter((p) => p.isReady || p.isHost).length

  const handleCopyLink = async () => {
    const url = `${window.location.origin}${window.location.pathname}?game=mafia&room=${roomState.code}`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Join my Mafia game', text: `Room code ${roomState.code}`, url })
        return
      } catch {
        // cancelled: fall back to copy
      }
    }
    if (await copyText(url)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleStart = async () => {
    if (!canStart) return
    setStartError('')
    setStarting(true)
    try {
      await onStartGame()
    } catch (err) {
      setStartError(err.message)
    } finally {
      setStarting(false)
    }
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-4 py-4 flex flex-col gap-4">
      {/* Top Banner: Room Code & Quick Actions */}
      <div className="bg-white dark:bg-[#1E242B] border border-stone-200 dark:border-stone-800 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex flex-col">
            <span className="text-xs uppercase tracking-wider text-stone-400 font-semibold">
              Room Code
            </span>
            <div className="flex items-center gap-2">
              <span className="text-2xl font-black font-mono tracking-widest text-purple-600 dark:text-purple-400">
                {roomState.code}
              </span>
              <button
                onClick={handleCopyLink}
                className="p-1.5 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-500 transition-colors"
                title="Copy share link"
              >
                {copied ? (
                  <Check className="w-4 h-4 text-emerald-500" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Player Counter */}
        <div className="flex items-center gap-2">
          <div className="px-3 py-1.5 rounded-full bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 text-xs font-semibold">
            👥 {players.length} / 12 Players
          </div>
          <div className="px-3 py-1.5 rounded-full bg-purple-500/10 text-purple-600 dark:text-purple-400 text-xs font-bold">
            {readyCount} / {players.length} Ready
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2">
          {isHost && (
            <button
              onClick={() => setShowSettingsModal(true)}
              className="p-2 rounded-xl bg-stone-100 hover:bg-stone-200 dark:bg-stone-800 dark:hover:bg-stone-700 text-stone-700 dark:text-stone-200 transition-colors"
              title="Host Game Settings"
            >
              <Settings className="w-5 h-5" />
            </button>
          )}

          {!isHost && (
            <button
              onClick={onToggleReady}
              className={`px-4 py-2 rounded-xl font-bold text-sm transition-all ${
                localPlayer?.isReady
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-md shadow-emerald-900/30'
                  : 'bg-purple-600 hover:bg-purple-700 text-white shadow-md shadow-purple-900/30'
              }`}
            >
              {localPlayer?.isReady ? '✓ Ready' : 'Ready Up'}
            </button>
          )}

          {isHost && (
            <button
              onClick={handleStart}
              disabled={!canStart}
              className={`px-5 py-2 rounded-xl font-bold text-sm flex items-center gap-2 transition-all ${
                canStart
                  ? 'bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white shadow-lg shadow-purple-900/30 cursor-pointer active:scale-95'
                  : 'bg-stone-200 dark:bg-stone-800 text-stone-400 dark:text-stone-600 cursor-not-allowed'
              }`}
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Start Game</span>
            </button>
          )}

          <button
            onClick={onLeaveRoom}
            className="p-2 rounded-xl hover:bg-red-500/10 text-stone-400 hover:text-red-500 transition-colors"
            title="Leave Room"
          >
            <LogOut className="w-5 h-5" />
          </button>
        </div>
      </div>

      {startError && (
        <div className="px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">⚠️ {startError}</div>
      )}

      {isHost && onKickPlayer && players.length > 1 && (
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="text-stone-400 font-semibold self-center">Remove:</span>
          {players
            .filter((p) => p.id !== localPlayerId)
            .map((p) => (
              <button
                key={p.id}
                onClick={() => window.confirm(`Remove ${p.name} from the room?`) && onKickPlayer(p.id)}
                className="px-2.5 py-1 rounded-lg border border-stone-200 dark:border-stone-700 text-stone-500 hover:text-red-500 hover:border-red-400"
              >
                {p.name} ✕
              </button>
            ))}
        </div>
      )}

      {/* Minimum players notice */}
      {players.length < minPlayers && (
        <div className="text-center text-xs text-stone-500 dark:text-stone-400">
          Need at least {minPlayers} players to begin.{' '}
          {isHost && !settings.allowDevMode && (
            <span
              onClick={() => onUpdateSettings({ allowDevMode: true })}
              className="text-purple-500 underline cursor-pointer hover:text-purple-400 ml-1"
            >
              (Only 3–4 of you? Tap to allow small-group games)
            </span>
          )}
        </div>
      )}

      {/* Big Prominent Bottom Ready / Start Game Bar */}
      <div className="fixed bottom-0 left-0 right-0 p-4 bg-gradient-to-t from-black/95 via-black/85 to-transparent backdrop-blur-md z-30 flex justify-center">
        <div className="w-full max-w-md flex flex-col gap-1.5 items-center">
          {!isHost ? (
            <button
              onClick={onToggleReady}
              className={`w-full py-4 px-6 rounded-2xl font-black text-lg shadow-2xl transition-all active:scale-[0.98] flex items-center justify-center gap-2 ${
                localPlayer?.isReady
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-900/50'
                  : 'bg-gradient-to-r from-purple-600 via-indigo-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white shadow-purple-900/50 animate-pulse'
              }`}
            >
              <Check className="w-6 h-6 stroke-[3]" />
              <span>{localPlayer?.isReady ? '✓ You Are Ready (Tap to Unready)' : 'READY UP'}</span>
            </button>
          ) : (
            <button
              onClick={handleStart}
              disabled={!canStart}
              className={`w-full py-4 px-6 rounded-2xl font-black text-lg shadow-2xl transition-all flex items-center justify-center gap-2 ${
                canStart
                  ? 'bg-gradient-to-r from-red-600 via-rose-600 to-purple-600 hover:from-red-500 hover:to-purple-500 text-white shadow-red-900/50 cursor-pointer active:scale-[0.98] animate-pulse'
                  : 'bg-stone-800 text-stone-500 border border-stone-700 cursor-not-allowed'
              }`}
            >
              <Play className="w-5 h-5 fill-current" />
              <span>
                {canStart
                  ? 'START GAME'
                  : players.length < minPlayers
                  ? `Need ${minPlayers - players.length} More Player${minPlayers - players.length > 1 ? 's' : ''}`
                  : `Waiting for Players to Ready (${readyCount}/${players.length})`}
              </span>
            </button>
          )}
          <span className="text-[11px] text-stone-400 font-semibold">
            {readyCount} of {players.length} players ready
          </span>
        </div>
      </div>

      {/* Host Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white dark:bg-[#1E242B] border border-stone-200 dark:border-stone-800 rounded-2xl w-full max-w-md p-6 shadow-2xl flex flex-col gap-4">
            <div className="flex items-center justify-between pb-2 border-b border-stone-200 dark:border-stone-800">
              <h3 className="text-lg font-black text-stone-900 dark:text-white flex items-center gap-2">
                <Settings className="w-5 h-5 text-purple-600" />
                Game Rules & Timers
              </h3>
              <button
                onClick={() => setShowSettingsModal(false)}
                className="text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <div className="flex flex-col gap-4 text-sm">
              {/* Mafia Count */}
              <div>
                <label className="font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 mb-1.5">
                  <span className="text-red-500 font-black">🎭</span> Number of Mafia
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {['auto', 1, 2, 3].map((val) => (
                    <button
                      key={val}
                      onClick={() => onUpdateSettings({ mafiaCount: val })}
                      className={`py-1.5 rounded-lg font-medium text-xs border transition-all ${
                        (settings.mafiaCount || 'auto') === val
                          ? 'border-red-600 bg-red-500/15 text-red-600 dark:text-red-400 font-bold'
                          : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {val === 'auto' ? 'Auto (Scale)' : `${val} Mafia`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Doctor Count */}
              <div>
                <label className="font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 mb-1.5">
                  <span className="text-emerald-500 font-black">🛡️</span> Number of Doctors
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {['auto', 0, 1, 2].map((val) => (
                    <button
                      key={val}
                      onClick={() => onUpdateSettings({ doctorCount: val })}
                      className={`py-1.5 rounded-lg font-medium text-xs border transition-all ${
                        (settings.doctorCount || 'auto') === val
                          ? 'border-emerald-600 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold'
                          : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {val === 'auto' ? 'Auto' : `${val} Doctor`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Day Discussion Timer */}
              <div>
                <label className="font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 mb-1.5">
                  <Clock className="w-4 h-4 text-purple-500" /> Day Discussion Time
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[60, 90, 120, 180].map((t) => (
                    <button
                      key={t}
                      onClick={() => onUpdateSettings({ discussionTimer: t })}
                      className={`py-1.5 rounded-lg font-medium text-xs border transition-all ${
                        settings.discussionTimer === t
                          ? 'border-purple-600 bg-purple-500/15 text-purple-600 dark:text-purple-400 font-bold'
                          : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {t}s
                    </button>
                  ))}
                </div>
              </div>

              {/* Night Timer */}
              <div>
                <label className="font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 mb-1.5">
                  <Moon className="w-4 h-4 text-indigo-500" /> Night Action Time
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[20, 30, 45].map((t) => (
                    <button
                      key={t}
                      onClick={() => onUpdateSettings({ nightTimer: t })}
                      className={`py-1.5 rounded-lg font-medium text-xs border transition-all ${
                        settings.nightTimer === t
                          ? 'border-indigo-600 bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-bold'
                          : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {t}s
                    </button>
                  ))}
                </div>
              </div>

              {/* Doctor Self Save Rule */}
              <div>
                <label className="font-semibold text-stone-800 dark:text-stone-200 flex items-center gap-1.5 mb-1.5">
                  <Shield className="w-4 h-4 text-emerald-500" /> Doctor Self-Save
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'once', label: 'Once / Game' },
                    { id: 'never', label: 'Never' },
                    { id: 'unlimited', label: 'Unlimited' },
                  ].map((rule) => (
                    <button
                      key={rule.id}
                      onClick={() => onUpdateSettings({ doctorSelfSaveRule: rule.id })}
                      className={`py-1.5 rounded-lg font-medium text-xs border transition-all ${
                        settings.doctorSelfSaveRule === rule.id
                          ? 'border-emerald-600 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-bold'
                          : 'border-stone-200 dark:border-stone-700 text-stone-600 dark:text-stone-300'
                      }`}
                    >
                      {rule.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Doctor Consecutive Save */}
              <div className="flex items-center justify-between py-1">
                <span className="font-semibold text-stone-800 dark:text-stone-200 text-xs">
                  Allow Consecutive Doctor Saves
                </span>
                <button
                  onClick={() =>
                    onUpdateSettings({
                      doctorConsecutiveSave: !settings.doctorConsecutiveSave,
                    })
                  }
                  className={`w-11 h-6 flex items-center rounded-full p-1 cursor-pointer transition-colors ${
                    settings.doctorConsecutiveSave ? 'bg-purple-600' : 'bg-stone-300 dark:bg-stone-700'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                      settings.doctorConsecutiveSave ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Dev Mode Toggle */}
              <div className="flex items-center justify-between py-1 border-t border-stone-200 dark:border-stone-800 pt-3">
                <div className="flex flex-col">
                  <span className="font-semibold text-stone-800 dark:text-stone-200 text-xs flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" /> Small Group (3–4 players)
                  </span>
                  <span className="text-[10px] text-stone-400">
                    Allows testing full 9 phases with 3 players
                  </span>
                </div>
                <button
                  onClick={() =>
                    onUpdateSettings({
                      allowDevMode: !settings.allowDevMode,
                    })
                  }
                  className={`w-11 h-6 flex items-center rounded-full p-1 cursor-pointer transition-colors ${
                    settings.allowDevMode ? 'bg-purple-600' : 'bg-stone-300 dark:bg-stone-700'
                  }`}
                >
                  <div
                    className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                      settings.allowDevMode ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            <button
              onClick={() => setShowSettingsModal(false)}
              className="mt-2 w-full py-2.5 rounded-xl bg-purple-600 text-white font-bold text-sm shadow-md"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

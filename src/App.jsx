import { useState, useCallback, useEffect, useRef } from 'react'
import DashboardScreen from './components/DashboardScreen'
import SetupScreen from './components/SetupScreen'
import PlayerEntryScreen from './components/PlayerEntryScreen'
import CategoryScreen from './components/CategoryScreen'
import LobbyScreen from './components/LobbyScreen'
import JoinScreen from './components/JoinScreen'
import OnlineRevealScreen from './components/OnlineRevealScreen'
import RevealScreen from './components/RevealScreen'
import SpeakerScreen from './components/SpeakerScreen'
import VotingScreen from './components/VotingScreen'
import OnlineVotingScreen from './components/OnlineVotingScreen'
import TieBreakerScreen from './components/TieBreakerScreen'
import ResultScreen from './components/ResultScreen'
import {
  selectFairImposters,
  selectStartingSpeaker,
} from './services/randomEngine'
import { useImposterRoom, hasSavedImposterSession } from './imposter/useImposterRoom'
import { usePass } from './lib/pass'
import { PassBadge } from './components/PassProvider'

// ─── localStorage helpers ───────────────────────────────────────────
const STORAGE_KEY = 'imposter_games'

function loadGames() {
  try {
    const data = localStorage.getItem(STORAGE_KEY)
    const list = data ? JSON.parse(data) : []
    return Array.isArray(list) ? list.filter((g) => g && !g.isOnline) : []
  } catch {
    return []
  }
}

function persistGames(games) {
  try {
    // Only pass-and-play games can be continued later; online rooms live on the server.
    localStorage.setItem(STORAGE_KEY, JSON.stringify(games.filter((g) => !g.isOnline)))
  } catch {
    // storage full / private mode
  }
}

// ─── App ────────────────────────────────────────────────────────────
export default function App({ onSessionChange }) {
  const [screen, setScreen] = useState(() => (hasSavedImposterSession() ? 'online' : 'dashboard'))
  const [games, setGames] = useState(() => loadGames())

  // Active game (full object) — null when on dashboard/setup
  const [activeGame, setActiveGame] = useState(null)

  // Temporary state used only during setup flow
  const [pendingSetup, setPendingSetup] = useState(null)
  const [isOnlineMode, setIsOnlineMode] = useState(() => hasSavedImposterSession())

  // Client joining state (when friend opens invite link with ?room=CODE)
  const [initialJoinCode, setInitialJoinCode] = useState('')
  const [joinError, setJoinError] = useState('')
  const [onlineError, setOnlineError] = useState('')
  const [busy, setBusy] = useState(false)

  // Per-round transient state (pass-and-play)
  const [players, setPlayers] = useState([]) // players with roles
  const activePlayersRef = useRef([])
  const [secretWord, setSecretWord] = useState('')
  const [startingPlayer, setStartingPlayer] = useState(null)
  const [votedPlayer, setVotedPlayer] = useState(null)
  const [voteDetails, setVoteDetails] = useState(null)
  const [recentImposterHistory, setRecentImposterHistory] = useState([])

  // Online games: the server holds the room; this mirrors what it shows this player.
  const online = useImposterRoom({ enabled: isOnlineMode || screen === 'join' })
  const room = online.room
  const { requirePass, passRejected } = usePass()

  useEffect(() => {
    onSessionChange?.(screen !== 'dashboard')
  }, [screen, onSessionChange])

  // Detect URL parameter ?room=CODE or ?join=CODE on mount
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const code = params.get('room') || params.get('join')
      if (code && !hasSavedImposterSession()) {
        setInitialJoinCode(code.trim().toUpperCase())
        setIsOnlineMode(true)
        setScreen('join')
      }
    } catch {
      // ignore
    }
  }, [])

  // Persist games to localStorage whenever they change
  useEffect(() => {
    persistGames(games)
  }, [games])

  // If the room ends or our seat is gone, go back to the dashboard with the reason.
  useEffect(() => {
    // (A successful join saves the session before the first room update arrives, so it doesn't bounce.)
    if (screen === 'online' && !online.restoring && !room && online.connected && !hasSavedImposterSession()) {
      setScreen('dashboard')
      setIsOnlineMode(false)
    }
  }, [screen, room, online.restoring, online.connected])

  // ─── Dashboard handlers ─────────────────────────────────────────
  const handleCreateNew = useCallback(() => {
    setIsOnlineMode(false)
    setPendingSetup(null)
    setScreen('setup')
  }, [])

  const handleCreateOnlineGame = useCallback(async () => {
    // Hosting online needs a Party Pass (friends join free).
    const token = await requirePass('Host an online Imposter game')
    if (token === false) return
    setIsOnlineMode(true)
    setPendingSetup(null)
    setScreen('setup')
  }, [requirePass])

  const handleJoinOnlineGame = useCallback(
    async (code, name) => {
      setIsOnlineMode(true)
      setJoinError('')
      setBusy(true)
      // The socket may still be connecting right after the mode switch: retry briefly.
      let res
      for (let attempt = 0; attempt < 8; attempt++) {
        res = await online.joinRoom(code, name)
        if (res.code !== 'OFFLINE') break
        await new Promise((r) => setTimeout(r, 500))
      }
      setBusy(false)
      if (res.success) {
        setActiveGame({ isOnline: true, players: [name], usedWords: [] })
        setScreen('online')
      } else {
        setInitialJoinCode(code)
        setJoinError(res.error || 'Could not join that room.')
        setScreen('join')
      }
    },
    [online]
  )

  const handleContinueGame = useCallback((game) => {
    setActiveGame(game)
    setIsOnlineMode(false)
    setScreen('category')
  }, [])

  const handleDeleteGame = useCallback((gameId) => {
    setGames((prev) => prev.filter((g) => g.id !== gameId))
  }, [])

  // ─── Setup: game name + player/imposter count + room code ─────────
  const handleSetupComplete = useCallback(
    (gameName, total, imposters, roomCode, isOnline) => {
      setPendingSetup({
        gameName,
        totalPlayers: total,
        numImposters: imposters,
        roomCode: roomCode || '',
        isOnline: !!isOnline,
      })
      setIsOnlineMode(!!isOnline)
      setScreen('playerEntry')
    },
    []
  )

  const handleBackToDashboardFromSetup = useCallback(() => {
    setPendingSetup(null)
    setIsOnlineMode(false)
    setScreen('dashboard')
  }, [])

  // ─── Player names entered → create new or update active game ──
  const handlePlayerNamesComplete = useCallback(
    (names) => {
      if (pendingSetup) {
        // Creating a new game
        const numImp = Math.min(
          pendingSetup.numImposters,
          Math.max(1, (pendingSetup.isOnline ? pendingSetup.totalPlayers : names.length) - 1)
        )
        const newGame = {
          id: globalThis.crypto?.randomUUID?.() || `g_${Date.now()}_${Math.random().toString(16).slice(2)}`,
          gameName: pendingSetup.gameName,
          players: names,
          totalPlayers: pendingSetup.totalPlayers,
          numImposters: numImp,
          roomCode: pendingSetup.roomCode || '',
          isOnline: !!pendingSetup.isOnline,
          usedWords: [],
          createdAt: new Date().toISOString(),
        }
        if (!newGame.isOnline) setGames((prev) => [...prev, newGame])
        setActiveGame(newGame)
        setPendingSetup(null)
        setScreen('category')
      } else if (activeGame) {
        const numImp = Math.min(
          activeGame.numImposters,
          Math.max(1, names.length - 1)
        )
        const updatedGame = {
          ...activeGame,
          players: names,
          numImposters: numImp,
        }
        setActiveGame(updatedGame)
        setGames((prev) =>
          prev.map((g) => (g.id === updatedGame.id ? updatedGame : g))
        )
        setScreen('category')
      }
    },
    [pendingSetup, activeGame]
  )

  const handleEditPlayers = useCallback(() => {
    setScreen('playerEntry')
  }, [])

  const handleBackFromPlayerEntry = useCallback(() => {
    if (pendingSetup) {
      setScreen('setup')
    } else if (activeGame) {
      setScreen('category')
    } else {
      setScreen('dashboard')
    }
  }, [pendingSetup, activeGame])

  // ─── Category: start game or create lobby ─────────────────────
  const handleStartGame = useCallback(
    async (word, selectedCats, wordCategory) => {
      setSecretWord(word)

      const updatedGame = {
        ...activeGame,
        usedWords: [...(activeGame?.usedWords || []), word],
        lastSelectedCategories: selectedCats,
        selectedCategories: selectedCats,
        secretWord: word,
      }
      setActiveGame(updatedGame)
      setGames((prev) =>
        prev.map((g) => (g.id === updatedGame.id ? updatedGame : g))
      )

      if (activeGame?.isOnline || isOnlineMode) {
        setOnlineError('')
        setBusy(true)
        if (!room) {
          const passToken = await requirePass('Host an online Imposter game')
          if (passToken === false) {
            setBusy(false)
            return
          }
          let res
          for (let attempt = 0; attempt < 8; attempt++) {
            res = await online.createRoom({
              playerName: activeGame.players[0],
              gameName: activeGame.gameName,
              totalPlayers: activeGame.totalPlayers,
              numImposters: activeGame.numImposters,
              passToken: passToken || undefined,
            })
            if (res.code !== 'OFFLINE') break
            await new Promise((r) => setTimeout(r, 500))
          }
          if (res.code === 'PASS_REQUIRED') passRejected('Your Party Pass has expired.')
          if (!res.success) {
            setBusy(false)
            setOnlineError(res.error || 'Could not create the room.')
            return
          }
        }
        const set = await online.setWord(word, wordCategory || selectedCats[0])
        setBusy(false)
        if (set.error) setOnlineError(set.error)
        setScreen('online')
        return
      }

      // Offline mode: assign imposter roles using Cryptographic Anti-Streak Engine
      const names = activeGame.players
      const numImp = activeGame.numImposters
      const gamePlayers = selectFairImposters(names, numImp, recentImposterHistory)

      // Record imposters to anti-streak history
      const chosenImposters = gamePlayers.filter((p) => p.isImposter).map((p) => p.name)
      if (chosenImposters.length > 0) {
        setRecentImposterHistory((prev) => [...prev, chosenImposters].slice(-5))
      }

      activePlayersRef.current = gamePlayers
      setPlayers(gamePlayers)
      setScreen('reveal')
    },
    [activeGame, isOnlineMode, recentImposterHistory, room, online, requirePass, passRejected]
  )

  // ─── Pass-and-play: all cards seen → pick the first speaker ───
  const handleStartDiscussion = useCallback(() => {
    const activeList = activePlayersRef.current.length > 0 ? activePlayersRef.current : players
    setStartingPlayer(selectStartingSpeaker(activeList))
    setScreen('speaker')
  }, [players])

  const handleProceedToVoting = useCallback(() => {
    setScreen('voting')
  }, [])

  // ─── Online host actions ───────────────────────────────────────
  const runOnline = useCallback(async (action) => {
    setOnlineError('')
    const res = await action()
    if (res?.error) setOnlineError(res.error)
    return res
  }, [])

  const handleOnlineStartRound = useCallback(async () => {
    setBusy(true)
    const res = await runOnline(() => online.startRound())
    if (res?.code === 'PASS_REQUIRED') {
      const token = await passRejected('Your Party Pass has expired. Renew it to keep hosting.')
      if (token) await runOnline(() => online.startRound(token))
    }
    setBusy(false)
  }, [online, runOnline, passRejected])

  const handleOnlineNextRound = useCallback(async () => {
    const res = await runOnline(() => online.nextRound())
    if (res?.error) return
    // After a page refresh the host's local game object is gone; rebuild it from the room.
    setActiveGame(
      (g) =>
        g || { isOnline: true, players: [room?.me?.name || 'Host'], usedWords: [], numImposters: room?.numImposters, totalPlayers: room?.totalPlayers }
    )
    setScreen('category') // host picks the next word, as before
  }, [online, runOnline, room])

  // Offline vote handler (supports single player or array of 2 players)
  const handleVoteOffline = useCallback((playerOrPlayers) => {
    setVotedPlayer(playerOrPlayers)
    setVoteDetails(null)
    setScreen('result')
  }, [])

  // ─── Next Round (pass-and-play) ───────────────────────────────
  const handleNextRound = useCallback(() => {
    setSecretWord('')
    setPlayers([])
    activePlayersRef.current = []
    setStartingPlayer(null)
    setVotedPlayer(null)
    setVoteDetails(null)
    setScreen('category')
  }, [])

  // ─── Back to Dashboard ─────────────────────────────────────────
  const handleBackToDashboard = useCallback(() => {
    if (window.location.search) {
      const url = new URL(window.location.href)
      url.searchParams.delete('room')
      url.searchParams.delete('join')
      window.history.replaceState({}, document.title, url.pathname + url.search)
    }
    if (room) online.leave()
    setActiveGame(null)
    setPendingSetup(null)
    setIsOnlineMode(false)
    setJoinError('')
    setOnlineError('')
    setSecretWord('')
    setPlayers([])
    activePlayersRef.current = []
    setStartingPlayer(null)
    setVotedPlayer(null)
    setVoteDetails(null)
    setScreen('dashboard')
  }, [room, online])

  const imposters = players.filter((p) => p.isImposter)
  const hostPlayerName = activeGame?.players?.[0] || 'Host'

  // ─── Online screens are chosen by the server's phase ─────────────
  const renderOnline = () => {
    if (!room) {
      return (
        <div className="min-h-dvh flex flex-col items-center justify-center gap-4 px-6 text-center">
          <div className="w-10 h-10 border-4 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
          <p className="text-text-secondary text-sm">{online.connected ? 'Rejoining your room…' : 'Connecting to the game server…'}</p>
          <button onClick={handleBackToDashboard} className="text-xs text-text-muted underline">Back to home</button>
        </div>
      )
    }
    const r = room.round
    const isHost = !!room.me?.isHost
    const myName = room.me?.name || ''
    switch (room.phase) {
      case 'LOBBY':
        return (
          <LobbyScreen
            room={room}
            selectedCategories={activeGame?.selectedCategories || []}
            starting={busy}
            startError={onlineError}
            onStartGame={handleOnlineStartRound}
            onChangeCategories={() => {
              setActiveGame((g) => g || { isOnline: true, players: [myName], usedWords: [], numImposters: room.numImposters, totalPlayers: room.totalPlayers })
              setScreen('category')
            }}
            onBackToDashboard={handleBackToDashboard}
          />
        )
      case 'REVEAL':
        if (!r.myRole) return <WaitingForRound onExit={handleBackToDashboard} />
        return (
          <OnlineRevealScreen
            roomCode={room.code}
            playerName={myName}
            isHost={isHost}
            hostName={room.hostName}
            role={r.myRole}
            onStartDiscussion={() => runOnline(online.startDiscussion)}
            onExit={handleBackToDashboard}
          />
        )
      case 'SPEAKER':
        return (
          <SpeakerScreen
            startingPlayer={r.startingPlayer}
            isOnline
            isHost={isHost}
            hostName={room.hostName}
            onProceed={() => runOnline(online.startVoting)}
          />
        )
      case 'VOTING':
        return (
          <OnlineVotingScreen
            key={`vote-${room.code}`}
            players={r.players}
            myPlayerName={myName}
            numImposters={room.numImposters}
            isHost={isHost}
            roomCode={room.code}
            votesMap={r.votesMap}
            onCastVote={(selection) => runOnline(() => online.vote(Array.isArray(selection) ? selection : [selection]))}
            onTallyVotes={() => runOnline(online.forceTally)}
          />
        )
      case 'TIE_BREAKER':
        return (
          <TieBreakerScreen
            tiedCandidates={r.tie.candidates}
            allPlayers={r.players}
            myPlayerName={myName}
            roomCode={room.code}
            tieVotesMap={r.tie.votes}
            isHost={isHost}
            roundNumber={r.tie.round}
            onCastTieVote={(name) => runOnline(() => online.tieVote(name))}
            onResolveTieBreaker={() => runOnline(online.finalizeTieBreaker)}
            onResetTieBreaker={() => runOnline(online.finalizeTieBreaker)}
          />
        )
      case 'RESULT': {
        const res = r.result
        const voted = res.votedPlayer.length === 1 ? res.votedPlayer[0] : res.votedPlayer
        return (
          <ResultScreen
            votedPlayer={voted}
            secretWord={res.secretWord}
            imposters={res.imposters}
            voteDetails={res.voteDetails}
            isOnline
            isHost={isHost}
            onNextRound={handleOnlineNextRound}
            onBackToDashboard={handleBackToDashboard}
          />
        )
      }
      default:
        return null
    }
  }

  const notice = online.notice || (screen === 'online' ? onlineError : '')

  return (
    <div className="min-h-dvh bg-bg-primary bg-grid">
      {notice && screen !== 'dashboard' && room?.phase !== 'LOBBY' && (
        <Toast message={notice} onClose={() => { online.clearNotice(); setOnlineError('') }} />
      )}

      {screen === 'dashboard' && (
        <>
          {online.notice && <Toast message={online.notice} onClose={online.clearNotice} />}
          <div className="flex justify-center pt-4 -mb-2 relative z-20">
            <PassBadge />
          </div>
          <DashboardScreen
            games={games}
            onCreateNew={handleCreateNew}
            onCreateOnlineGame={handleCreateOnlineGame}
            onJoinOnlineGame={handleJoinOnlineGame}
            onContinueGame={handleContinueGame}
            onDeleteGame={handleDeleteGame}
            initialJoinCode={initialJoinCode}
          />
        </>
      )}

      {screen === 'setup' && (
        <SetupScreen onNext={handleSetupComplete} onBack={handleBackToDashboardFromSetup} isOnline={isOnlineMode} />
      )}

      {screen === 'playerEntry' && (pendingSetup || activeGame) && (
        <PlayerEntryScreen
          totalPlayers={pendingSetup ? pendingSetup.totalPlayers : activeGame.totalPlayers || activeGame.players.length}
          initialNames={!pendingSetup && activeGame ? activeGame.players : []}
          isEditing={!pendingSetup && !!activeGame}
          isOnline={pendingSetup ? pendingSetup.isOnline : !!activeGame?.isOnline}
          onNext={handlePlayerNamesComplete}
          onBack={handleBackFromPlayerEntry}
        />
      )}

      {screen === 'category' && activeGame && (
        <>
          {busy && <BusyOverlay label={room ? 'Saving the word…' : 'Creating your room…'} />}
          {onlineError && <Toast message={onlineError} onClose={() => setOnlineError('')} />}
          <CategoryScreen
            usedWords={activeGame.usedWords}
            initialSelection={activeGame.lastSelectedCategories || []}
            playerCount={room ? room.players.length : activeGame.totalPlayers || activeGame.players.length}
            isOnline={!!activeGame.isOnline}
            onStartGame={handleStartGame}
            onBackToDashboard={room ? () => setScreen('online') : handleBackToDashboard}
            onEditPlayers={handleEditPlayers}
          />
        </>
      )}

      {screen === 'join' && (
        <JoinScreen
          roomCode={initialJoinCode}
          error={joinError}
          busy={busy}
          onJoin={handleJoinOnlineGame}
          onBack={handleBackToDashboard}
        />
      )}

      {screen === 'online' && renderOnline()}

      {/* Local Pass-and-Play Reveal Screen (offline mode only) */}
      {screen === 'reveal' && (
        <RevealScreen players={players} secretWord={secretWord} onAllRevealed={handleStartDiscussion} />
      )}

      {screen === 'speaker' && startingPlayer && (
        <SpeakerScreen startingPlayer={startingPlayer} isOnline={false} isHost hostName={hostPlayerName} onProceed={handleProceedToVoting} />
      )}

      {screen === 'voting' && (
        <VotingScreen players={players} numImposters={activeGame?.numImposters || 1} onVote={handleVoteOffline} />
      )}

      {screen === 'result' && (
        <ResultScreen
          votedPlayer={votedPlayer}
          secretWord={secretWord}
          imposters={imposters}
          voteDetails={voteDetails}
          isOnline={false}
          isHost
          onNextRound={handleNextRound}
          onBackToDashboard={handleBackToDashboard}
        />
      )}
    </div>
  )
}

function Toast({ message, onClose }) {
  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] w-[92%] max-w-md">
      <div className="flex items-start gap-3 p-3 rounded-xl bg-red-950/90 border border-red-500/40 text-red-100 text-xs shadow-xl backdrop-blur">
        <span className="flex-1">⚠️ {message}</span>
        <button onClick={onClose} className="text-red-300 hover:text-white">✕</button>
      </div>
    </div>
  )
}

function BusyOverlay({ label }) {
  return (
    <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="flex flex-col items-center gap-3 text-sm text-text-secondary">
        <div className="w-10 h-10 border-4 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
        {label}
      </div>
    </div>
  )
}

function WaitingForRound({ onExit }) {
  return (
    <div className="min-h-dvh flex flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="text-4xl">⏳</span>
      <h2 className="text-xl font-bold">Round in progress</h2>
      <p className="text-text-secondary text-sm">You’ll get a card in the next round.</p>
      <button onClick={onExit} className="text-xs text-text-muted underline">Leave room</button>
    </div>
  )
}

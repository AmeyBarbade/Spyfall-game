import { useState, useEffect, lazy, Suspense } from 'react'
import App from './App.jsx'
import { ErrorBoundary } from './mafia/components/ErrorBoundary.jsx'
import { PassProvider } from './components/PassProvider.jsx'

// Mafia pulls in the LiveKit video SDK (~1 MB); only download it when someone opens Mafia.
const MafiaApp = lazy(() => import('./mafia/MafiaApp.jsx').then((m) => ({ default: m.MafiaApp })))

export default function RootApp() {
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const gameParam = new URLSearchParams(window.location.search).get('game')
      if (gameParam === 'mafia' || gameParam === 'imposter') return gameParam
      return localStorage.getItem('active_party_game') === 'mafia' ? 'mafia' : 'imposter'
    } catch {
      return 'imposter'
    }
  })
  // While someone is inside a game the switcher is hidden: switching used to unmount the game
  // and silently drop you out of your room.
  const [inSession, setInSession] = useState(false)

  useEffect(() => {
    try {
      localStorage.setItem('active_party_game', activeTab)
      const url = new URL(window.location.href)
      url.searchParams.set('game', activeTab)
      window.history.replaceState({}, '', url.toString())
    } catch {
      // ignore
    }
  }, [activeTab])

  const switchTo = (tab) => {
    if (tab === activeTab) return
    setInSession(false)
    setActiveTab(tab)
  }

  return (
    <PassProvider>
      <div className="relative min-h-screen flex flex-col">
        {!inSession && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
            <div className="bg-stone-900/80 backdrop-blur-md border border-white/15 p-1 rounded-full shadow-2xl flex items-center gap-1">
              <button
                onClick={() => switchTo('imposter')}
                className={`px-4 py-1.5 rounded-full text-xs font-black transition-all flex items-center gap-1.5 ${
                  activeTab === 'imposter'
                    ? 'bg-gradient-to-r from-violet-600 to-purple-700 text-white shadow-lg shadow-purple-900/50'
                    : 'text-stone-400 hover:text-white'
                }`}
              >
                <span>🕵️</span>
                <span>Imposter</span>
              </button>
              <button
                onClick={() => switchTo('mafia')}
                className={`px-4 py-1.5 rounded-full text-xs font-black transition-all flex items-center gap-1.5 ${
                  activeTab === 'mafia'
                    ? 'bg-gradient-to-r from-red-600 via-rose-600 to-purple-600 text-white shadow-lg shadow-red-900/50'
                    : 'text-stone-400 hover:text-white'
                }`}
              >
                <span>🎭</span>
                <span>Mafia</span>
                <span className="px-1.5 py-0.5 rounded-full bg-red-500/30 text-[9px] uppercase font-bold text-red-200 ml-0.5">New</span>
              </button>
            </div>
          </div>
        )}

        <div className={`flex-1 ${inSession ? 'pt-0' : 'pt-12'}`}>
          {activeTab === 'imposter' ? (
            <ErrorBoundary label="Imposter">
              <App onSessionChange={setInSession} />
            </ErrorBoundary>
          ) : (
            <ErrorBoundary label="Mafia">
              <Suspense fallback={<div className="min-h-[60vh] flex items-center justify-center text-stone-400 text-sm">Loading Mafia…</div>}>
                <MafiaApp onSessionChange={setInSession} />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>

        {!inSession && (
          <footer className="py-5 px-4 text-center text-[11px] text-slate-500 bg-[#0a0a12] border-t border-white/5">
            <nav className="flex flex-wrap justify-center gap-x-4 gap-y-1">
              <a href="/terms" className="hover:text-slate-300">Terms</a>
              <a href="/privacy" className="hover:text-slate-300">Privacy</a>
              <a href="/refunds" className="hover:text-slate-300">Refunds</a>
              <a href="/delivery" className="hover:text-slate-300">Delivery</a>
              <a href="/contact" className="hover:text-slate-300">Contact</a>
            </nav>
          </footer>
        )}
      </div>
    </PassProvider>
  )
}

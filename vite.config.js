import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const GAME_SERVER = process.env.GAME_SERVER_URL || 'http://localhost:3001'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The Mafia chunk (LiveKit video SDK) is ~620 kB but only loads when someone opens Mafia.
  build: { chunkSizeWarningLimit: 700 },
  server: {
    host: true, // lets phones on your Wi-Fi open http://<laptop-ip>:5173
    // In development the Vite server forwards API and socket traffic to the game server,
    // so the browser always talks to one origin, exactly like in production.
    proxy: {
      '/api': GAME_SERVER,
      '/socket.io': { target: GAME_SERVER, ws: true },
      '/terms': GAME_SERVER,
      '/privacy': GAME_SERVER,
      '/refunds': GAME_SERVER,
      '/delivery': GAME_SERVER,
      '/contact': GAME_SERVER,
    },
  },
})

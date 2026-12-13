import { createContext, useContext } from 'react'

const PASS_KEY = 'party_pass'
const PENDING_KEY = 'party_pass_pending_order'

export const PassContext = createContext(null)
export const usePass = () => useContext(PassContext)

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}
function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // private mode / storage full: the pass still works for this session
  }
}

export function loadPass() {
  const pass = read(PASS_KEY)
  if (!pass?.token || !pass.expiresAt || pass.expiresAt <= Date.now()) {
    if (pass) write(PASS_KEY, null)
    return null
  }
  return pass
}
export const savePass = (pass) => write(PASS_KEY, { token: pass.token, expiresAt: pass.expiresAt })
export const clearPass = () => write(PASS_KEY, null)
export const loadPendingOrder = () => read(PENDING_KEY)
export const savePendingOrder = (orderId) => write(PENDING_KEY, orderId ? { orderId, at: Date.now() } : null)

export function formatTimeLeft(expiresAt) {
  const ms = expiresAt - Date.now()
  if (ms <= 0) return 'expired'
  const h = Math.floor(ms / 3600e3)
  const m = Math.floor((ms % 3600e3) / 60e3)
  if (h >= 48) return `${Math.floor(h / 24)} days left`
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`
}

let razorpayScript = null
export function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay)
  if (!razorpayScript) {
    razorpayScript = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'https://checkout.razorpay.com/v1/checkout.js'
      s.async = true
      s.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error('Razorpay failed to load')))
      s.onerror = () => {
        razorpayScript = null
        reject(new Error('Couldn’t load the payment window. Check your connection or disable ad blockers.'))
      }
      document.head.appendChild(s)
    })
  }
  return razorpayScript
}

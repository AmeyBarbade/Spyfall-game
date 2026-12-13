import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, getPublicConfig } from '../lib/api'
import {
  PassContext,
  usePass,
  clearPass,
  formatTimeLeft,
  loadPass,
  loadPendingOrder,
  loadRazorpayCheckout,
  savePass,
  savePendingOrder,
} from '../lib/pass'

/**
 * Party Pass state for the whole app.
 * `requirePass(reason)` resolves to a pass token when hosting is allowed (or null in free mode),
 * opening the purchase sheet if needed; it resolves to false if the user closes the sheet.
 */
export function PassProvider({ children }) {
  const [config, setConfig] = useState(null)
  const [pass, setPass] = useState(() => loadPass())
  const [modal, setModal] = useState(null) // { reason }
  const resolverRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    getPublicConfig()
      .then((c) => !cancelled && setConfig(c))
      .catch(() => {})

    // Finish a purchase that was interrupted (tab closed / reloaded during UPI or 3-D Secure).
    const pending = loadPendingOrder()
    if (pending?.orderId) {
      api('/pass/claim', { orderId: pending.orderId })
        .then((res) => {
          if (res.token) {
            savePass(res)
            if (!cancelled) setPass(res)
            savePendingOrder(null)
          } else if (Date.now() - pending.at > 24 * 3600e3) {
            savePendingOrder(null)
          }
        })
        .catch((err) => {
          if (err.status && err.status < 500) savePendingOrder(null)
        })
    }

    // A pass signed with an old server secret is useless; drop it so the UI doesn't lie.
    const stored = loadPass()
    if (stored) {
      api('/pass/status', { token: stored.token })
        .then((res) => {
          if (!res.valid) {
            clearPass()
            if (!cancelled) setPass(null)
          }
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [])

  const finish = useCallback((value) => {
    const resolve = resolverRef.current
    resolverRef.current = null
    setModal(null)
    resolve?.(value)
  }, [])

  const activate = useCallback(
    (result) => {
      savePass(result)
      setPass({ token: result.token, expiresAt: result.expiresAt })
      finish(result.token)
    },
    [finish]
  )

  const requirePass = useCallback(
    async (reason = '') => {
      const cfg = config || (await getPublicConfig().catch(() => null))
      if (cfg && !cfg.pass.requirePass) return null
      const current = loadPass()
      if (current) return current.token
      return new Promise((resolve) => {
        resolverRef.current?.(false)
        resolverRef.current = resolve
        setModal({ reason })
      })
    },
    [config]
  )

  /** The server said our pass is no longer good (expired mid-session): forget it and ask again. */
  const passRejected = useCallback(
    (reason) => {
      clearPass()
      setPass(null)
      return requirePass(reason || 'Your Party Pass has expired.')
    },
    [requirePass]
  )

  const value = useMemo(() => ({ config, pass, requirePass, passRejected }), [config, pass, requirePass, passRejected])

  return (
    <PassContext.Provider value={value}>
      {children}
      {modal && <PassSheet config={config} reason={modal.reason} onClose={() => finish(false)} onActivated={activate} />}
    </PassContext.Provider>
  )
}

export function PassBadge({ className = '' }) {
  const ctx = usePass()
  if (!ctx?.config?.pass?.requirePass) return null
  const { pass } = ctx
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${
        pass
          ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
          : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
      } ${className}`}
    >
      {pass ? `🎟️ Party Pass · ${formatTimeLeft(pass.expiresAt)}` : `🎟️ Hosting online needs a Party Pass`}
    </span>
  )
}

function PassSheet({ config, reason, onClose, onActivated }) {
  const [view, setView] = useState('buy') // buy | restore | code
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [paymentId, setPaymentId] = useState('')
  const [contact, setContact] = useState('')
  const [code, setCode] = useState('')
  const info = config?.pass

  const price = info ? `₹${info.priceInr}` : '…'
  const hours = info?.hours || 24

  async function handleBuy() {
    setError('')
    setBusy(true)
    try {
      const [order, Razorpay] = await Promise.all([api('/pass/order', {}), loadRazorpayCheckout()])
      savePendingOrder(order.orderId)
      const checkout = new Razorpay({
        key: order.keyId,
        amount: order.amount,
        currency: order.currency,
        order_id: order.orderId,
        name: config?.brandName || 'Party Games',
        description: order.name,
        theme: { color: '#7c3aed' },
        handler: async (response) => {
          setBusy(true)
          try {
            const result = await api('/pass/verify', {
              orderId: order.orderId,
              paymentId: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            })
            savePendingOrder(null)
            onActivated(result)
          } catch (err) {
            setError(`${err.message} Your payment ID is ${response.razorpay_payment_id}; keep it to restore the pass.`)
            setBusy(false)
          }
        },
        modal: { ondismiss: () => setBusy(false) },
      })
      checkout.on('payment.failed', (res) => {
        setError(res?.error?.description || 'Payment failed. No money was taken; please try again.')
      })
      checkout.open()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  async function handleRestore(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      onActivated(await api('/pass/restore', { paymentId: paymentId.trim(), contact: contact.trim() }))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  async function handleCode(e) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      onActivated(await api('/pass/redeem', { code: code.trim() }))
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const input =
    'w-full px-4 py-3 rounded-xl bg-white/5 border border-white/10 focus:border-violet-500 outline-none text-white placeholder:text-slate-500 text-sm'

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-3 animate-fade-in">
      <div className="w-full max-w-md rounded-3xl border border-violet-500/30 bg-[#12121e] p-6 shadow-2xl shadow-violet-950/60 text-slate-100 animate-scale-in max-h-[92dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <p className="text-[11px] uppercase tracking-widest font-bold text-violet-300">{reason || 'Host online games'}</p>
            <h2 className="text-2xl font-black mt-1">🎟️ {info?.name || 'Party Pass'}</h2>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-white/10 text-slate-300 hover:text-white shrink-0" aria-label="Close">
            ✕
          </button>
        </div>

        {view === 'buy' && (
          <>
            <ul className="space-y-2 text-sm text-slate-300 mb-5">
              <li>✅ Host unlimited <strong className="text-white">Imposter online</strong> and <strong className="text-white">Mafia video</strong> rooms for {hours} hours</li>
              <li>✅ Friends join free with your code or link</li>
              <li>✅ One-time payment, no subscription</li>
            </ul>
            {info && !info.purchasable && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 mb-3">
                Online payments aren’t switched on yet. Use a pass code if you have one.
              </p>
            )}
            <button
              onClick={handleBuy}
              disabled={busy || !info?.purchasable}
              className="w-full py-4 rounded-2xl font-black text-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition"
            >
              {busy ? 'Opening payment…' : `Pay ${price} · UPI / Card`}
            </button>
            <div className="flex justify-between mt-4 text-xs">
              <button onClick={() => { setView('restore'); setError('') }} className="text-violet-300 hover:text-white underline">
                Already paid? Restore
              </button>
              {info?.redeemable && (
                <button onClick={() => { setView('code'); setError('') }} className="text-violet-300 hover:text-white underline">
                  Have a code?
                </button>
              )}
            </div>
          </>
        )}

        {view === 'restore' && (
          <form onSubmit={handleRestore} className="space-y-3">
            <p className="text-xs text-slate-400">Use the payment ID from your Razorpay receipt (it starts with pay_) and the email or phone number you paid with.</p>
            <input className={input} placeholder="pay_XXXXXXXXXXXXXX" value={paymentId} onChange={(e) => setPaymentId(e.target.value)} autoFocus />
            <input className={input} placeholder="Email or phone used to pay" value={contact} onChange={(e) => setContact(e.target.value)} />
            <button disabled={busy || !paymentId.trim() || !contact.trim()} className="w-full py-3 rounded-xl font-bold bg-violet-600 disabled:opacity-40">
              {busy ? 'Checking…' : 'Restore my pass'}
            </button>
            <button type="button" onClick={() => setView('buy')} className="w-full text-xs text-slate-400 hover:text-white">← Back</button>
          </form>
        )}

        {view === 'code' && (
          <form onSubmit={handleCode} className="space-y-3">
            <input className={`${input} uppercase tracking-widest font-mono`} placeholder="PASS CODE" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
            <button disabled={busy || !code.trim()} className="w-full py-3 rounded-xl font-bold bg-violet-600 disabled:opacity-40">
              {busy ? 'Checking…' : 'Use code'}
            </button>
            <button type="button" onClick={() => setView('buy')} className="w-full text-xs text-slate-400 hover:text-white">← Back</button>
          </form>
        )}

        {error && <p className="mt-4 text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl p-3">⚠️ {error}</p>}

        <p className="mt-5 text-[11px] text-slate-500 text-center">
          Secure payment by Razorpay · <a href="/terms" target="_blank" className="underline">Terms</a> ·{' '}
          <a href="/refunds" target="_blank" className="underline">Refunds</a>
        </p>
      </div>
    </div>
  )
}

import crypto from 'crypto'

/**
 * Minimal Razorpay REST client (no SDK needed). `fetchImpl` is injectable so tests can fake Razorpay.
 * Docs: https://razorpay.com/docs/api/
 */
export function createRazorpayClient({ keyId, keySecret, fetchImpl = globalThis.fetch, baseUrl = 'https://api.razorpay.com/v1' }) {
  const authHeader = 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64')

  async function call(method, path, body) {
    let res
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: { Authorization: authHeader, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      })
    } catch (cause) {
      const err = new Error('Could not reach Razorpay. Please try again in a moment.')
      err.code = 'GATEWAY_UNREACHABLE'
      err.cause = cause
      throw err
    }
    let data = {}
    try {
      data = await res.json()
    } catch {
      // non-JSON error page
    }
    if (!res.ok) {
      const err = new Error(data?.error?.description || `Razorpay request failed (${res.status})`)
      err.status = res.status
      err.code = data?.error?.code || 'GATEWAY_ERROR'
      throw err
    }
    return data
  }

  const id = (value) => encodeURIComponent(String(value))

  return {
    createOrder: ({ amount, currency, receipt, notes }) => call('POST', '/orders', { amount, currency, receipt, notes }),
    fetchOrder: (orderId) => call('GET', `/orders/${id(orderId)}`),
    fetchOrderPayments: (orderId) => call('GET', `/orders/${id(orderId)}/payments`),
    fetchPayment: (paymentId) => call('GET', `/payments/${id(paymentId)}`),
    capturePayment: (paymentId, amount, currency) => call('POST', `/payments/${id(paymentId)}/capture`, { amount, currency }),

    /** Checkout success signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret), hex. */
    verifyCheckoutSignature(orderId, paymentId, signature) {
      if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false
      const expected = crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex')
      return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature.toLowerCase(), 'hex'))
    },
  }
}

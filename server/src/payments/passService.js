import crypto from 'crypto'

export class PassError extends Error {
  constructor(message, code = 'PASS_ERROR', status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

const PRODUCT = 'party_pass'
const HOUR = 3600 * 1000

/**
 * Party Pass business logic. Razorpay is the source of truth: a pass is valid for `hours`
 * from the moment the payment was made, so re-verifying or restoring the same payment
 * always yields the same expiry and can never extend it.
 */
export function createPassService({ config, razorpay, tokens }) {
  const p = config.payments

  const issue = (pid, exp) => ({ token: tokens.sign({ pid, exp }), expiresAt: exp })

  function requireGateway() {
    if (!razorpay) throw new PassError('Online payments are not set up on this server yet.', 'PAYMENTS_DISABLED', 503)
  }

  function assertPassOrder(order) {
    if (!order || order.notes?.product !== PRODUCT) {
      throw new PassError('This payment is not for a Party Pass.', 'WRONG_PRODUCT', 400)
    }
  }

  function assertPaidInFull(payment, order) {
    if (payment.order_id !== order.id || payment.amount !== order.amount || payment.currency !== order.currency) {
      throw new PassError('This payment does not match the Party Pass order.', 'PAYMENT_MISMATCH', 400)
    }
  }

  async function ensureCaptured(payment) {
    if (payment.status === 'captured') return payment
    if (payment.status === 'authorized') {
      // Normally Razorpay auto-captures order payments; capture here in case that setting is off.
      try {
        return await razorpay.capturePayment(payment.id, payment.amount, payment.currency)
      } catch (err) {
        const fresh = await razorpay.fetchPayment(payment.id)
        if (fresh.status === 'captured') return fresh
        throw err
      }
    }
    if (payment.status === 'refunded') throw new PassError('This payment was refunded.', 'PAYMENT_REFUNDED', 402)
    throw new PassError('This payment has not gone through yet.', 'PAYMENT_INCOMPLETE', 402)
  }

  function passFromPayment(payment, order) {
    const hours = Math.min(24 * 366, Math.max(1, Number.parseInt(order.notes?.hours, 10) || p.hours))
    const paidAt = Number(payment.created_at) * 1000
    if (!Number.isFinite(paidAt) || paidAt <= 0) throw new PassError('Unexpected payment data.', 'PAYMENT_MISMATCH', 502)
    const exp = paidAt + hours * HOUR
    if (exp <= Date.now()) throw new PassError('This pass was bought more than its validity ago and has expired.', 'PASS_EXPIRED', 410)
    return issue(payment.id, exp)
  }

  function contactMatches(payment, contact) {
    const given = String(contact || '').trim().toLowerCase()
    if (!given) return false
    if (given.includes('@')) return Boolean(payment.email) && String(payment.email).trim().toLowerCase() === given
    const digits = given.replace(/\D/g, '')
    const paid = String(payment.contact || '').replace(/\D/g, '')
    return digits.length >= 10 && paid.length >= 10 && digits.slice(-10) === paid.slice(-10)
  }

  return {
    publicInfo() {
      return {
        requirePass: p.requirePass,
        purchasable: Boolean(razorpay),
        redeemable: p.freeCodes.length > 0,
        keyId: razorpay ? p.razorpayKeyId : null,
        currency: p.currency,
        amountPaise: p.amountPaise,
        priceInr: p.priceInr,
        hours: p.hours,
        name: p.passName,
      }
    },

    async createOrder() {
      requireGateway()
      const receipt = `pass_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`
      const order = await razorpay.createOrder({
        amount: p.amountPaise,
        currency: p.currency,
        receipt,
        notes: { product: PRODUCT, hours: String(p.hours), app: 'imposter-mafia' },
      })
      return {
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        keyId: p.razorpayKeyId,
        name: p.passName,
        hours: p.hours,
      }
    },

    /** Called by the browser right after Razorpay Checkout reports success. */
    async verifyCheckout({ orderId, paymentId, signature }) {
      requireGateway()
      if (!razorpay.verifyCheckoutSignature(orderId, paymentId, signature)) {
        throw new PassError('We could not verify this payment. If money was deducted, use "Restore purchase".', 'BAD_SIGNATURE', 400)
      }
      const [payment, order] = await Promise.all([razorpay.fetchPayment(paymentId), razorpay.fetchOrder(orderId)])
      assertPassOrder(order)
      assertPaidInFull(payment, order)
      return passFromPayment(await ensureCaptured(payment), order)
    },

    /** Recovers a purchase when the tab was closed or reloaded before verification finished. */
    async claimOrder({ orderId }) {
      requireGateway()
      const order = await razorpay.fetchOrder(orderId)
      assertPassOrder(order)
      const { items = [] } = await razorpay.fetchOrderPayments(orderId)
      const matching = items.filter((x) => x.amount === order.amount && x.currency === order.currency)
      const paid = matching.find((x) => x.status === 'captured') || matching.find((x) => x.status === 'authorized')
      if (!paid) return { pending: true, orderStatus: order.status }
      return passFromPayment(await ensureCaptured(paid), order)
    },

    /** Restore on a new device with the payment ID from the receipt + the email or phone used to pay. */
    async restore({ paymentId, contact }) {
      requireGateway()
      let payment
      try {
        payment = await razorpay.fetchPayment(paymentId)
      } catch (err) {
        if (err.status === 400 || err.status === 404) throw new PassError('No payment found with that ID.', 'NOT_FOUND', 404)
        throw err
      }
      if (!payment.order_id) throw new PassError('This payment is not for a Party Pass.', 'WRONG_PRODUCT', 400)
      if (!contactMatches(payment, contact)) {
        throw new PassError('That email or phone number does not match this payment.', 'CONTACT_MISMATCH', 403)
      }
      const order = await razorpay.fetchOrder(payment.order_id)
      assertPassOrder(order)
      assertPaidInFull(payment, order)
      return passFromPayment(await ensureCaptured(payment), order)
    },

    redeem({ code }) {
      const wanted = String(code || '').trim().toUpperCase()
      const match = p.freeCodes.find((c) => c.code === wanted)
      if (!match) throw new PassError('That code is not valid.', 'INVALID_CODE', 404)
      if (match.expiresAt && match.expiresAt < Date.now()) throw new PassError('That code has expired.', 'CODE_EXPIRED', 410)
      return issue(`code:${match.code}`, Date.now() + p.hours * HOUR)
    },

    /** Returns the decoded pass if the token is genuine and unexpired, else null. */
    check(token) {
      return tokens.verify(token)
    },
  }
}

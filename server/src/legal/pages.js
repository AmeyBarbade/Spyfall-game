// Policy pages that Razorpay (and Indian payment rules) expect on any website that takes payments:
// Terms, Privacy, Refunds/Cancellation, Shipping/Delivery and Contact. Details come from .env.
// Review the wording with your own situation in mind before going live.

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const missing = (name) => `<span class="missing">[set ${name} in server/.env]</span>`

function layout({ title, brand, body, updated }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} · ${esc(brand)}</title>
<meta name="robots" content="index,follow" />
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: Inter, 'Segoe UI', system-ui, -apple-system, sans-serif; background: #0a0a12; color: #e2e8f0; line-height: 1.65; }
  main { max-width: 760px; margin: 0 auto; padding: 32px 20px 64px; }
  a { color: #a78bfa; }
  h1 { font-size: 28px; margin: 8px 0 4px; color: #fff; }
  h2 { font-size: 18px; margin: 28px 0 8px; color: #fff; }
  p, li { color: #cbd5e1; font-size: 15px; }
  .muted { color: #94a3b8; font-size: 13px; }
  nav { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; margin-bottom: 24px; }
  .card { background: #12121e; border: 1px solid #2a2a40; border-radius: 14px; padding: 16px 18px; }
  .missing { background: #7f1d1d; color: #fecaca; padding: 1px 6px; border-radius: 6px; font-size: 13px; }
</style>
</head>
<body>
<main>
  <nav><a href="/">← Back to the games</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refunds">Refunds</a><a href="/delivery">Delivery</a><a href="/contact">Contact</a></nav>
  <h1>${esc(title)}</h1>
  <p class="muted">${esc(brand)} · Last updated ${esc(updated)}</p>
  ${body}
</main>
</body>
</html>`
}

export function createLegalPages(config) {
  const b = config.business
  const p = config.payments
  const brand = b.brandName
  const owner = esc(b.legalName)
  const email = b.email ? `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : missing('SUPPORT_EMAIL')
  const phone = b.phone ? esc(b.phone) : missing('SUPPORT_PHONE')
  const address = b.address ? esc(b.address) : missing('BUSINESS_ADDRESS')
  const site = config.publicUrl ? esc(config.publicUrl) : 'this website'
  const price = `₹${p.priceInr}`
  const pass = esc(p.passName)
  const hours = p.hours
  const updated = '7 December 2026'

  const pages = {
    terms: {
      title: 'Terms & Conditions',
      body: `
<p>These terms apply to ${site} ("the Service"), operated by ${owner} ("we", "us"). By using the Service you agree to them.</p>
<h2>1. The Service</h2>
<p>The Service offers browser-based party games: Imposter (pass-and-play on one phone, and online rooms) and Mafia (online rooms with live video). Pass-and-play Imposter is free. Creating online rooms requires a ${pass}.</p>
<h2>2. ${pass}</h2>
<ul>
  <li>Price: ${price} (inclusive of applicable taxes), paid once through Razorpay. It does not renew automatically.</li>
  <li>Validity: ${hours} hours from the moment of payment. During that time the buyer can create unlimited Imposter and Mafia rooms.</li>
  <li>Friends who join a room with its code or invite link play free; only the person creating rooms needs a pass.</li>
  <li>The pass is stored in the browser where it was bought. It can be restored on another device with the payment ID from the Razorpay receipt and the email or phone number used to pay.</li>
</ul>
<h2>3. Acceptable use</h2>
<p>Do not use the Service to harass, threaten or exploit anyone; to share sexual, violent or illegal content over video; to impersonate others; or to disrupt, overload or reverse-engineer the Service. We may remove players from rooms, close rooms, or refuse service for misuse. Users must be 13 or older; users under 18 should play with a parent's or guardian's permission.</p>
<h2>4. Video and voice</h2>
<p>Mafia rooms carry live camera and microphone streams between the players in a room. Only invite people you trust, and do not record other players without their consent.</p>
<h2>5. Availability</h2>
<p>We work to keep the Service available but do not guarantee uninterrupted play. Games are held in memory and can end if the server restarts. If a technical failure on our side stops you from using a pass you bought, see the <a href="/refunds">Refund Policy</a>.</p>
<h2>6. Liability</h2>
<p>The Service is provided "as is". To the extent permitted by law, our total liability for any claim relating to the Service is limited to the amount you paid us in the 30 days before the claim.</p>
<h2>7. Changes and law</h2>
<p>We may update these terms; the version on this page applies. These terms are governed by the laws of ${esc(b.jurisdiction)}.</p>
<h2>8. Contact</h2>
<p>${email} · ${phone}</p>`,
    },

    privacy: {
      title: 'Privacy Policy',
      body: `
<p>This policy explains what ${owner} collects when you use ${site}.</p>
<h2>What we collect</h2>
<ul>
  <li><strong>Display names</strong> you type to join a room. They are kept in server memory only while the room exists, then deleted.</li>
  <li><strong>Camera and microphone</strong> (Mafia only, if you allow it): streamed live to the other players in your room through our video provider, LiveKit. We do not record or store video or audio.</li>
  <li><strong>Payment details</strong>: payments are processed by Razorpay. We never see or store card numbers, UPI PINs or bank passwords. Razorpay shares the payment ID, amount, status, email and phone number with us, which we use only to activate and restore your pass.</li>
  <li><strong>On your device</strong>: your saved pass-and-play games, custom word lists, display name and pass are kept in your browser's local storage. Clearing site data removes them.</li>
  <li><strong>Server logs</strong>: IP address and basic request information, kept for up to 30 days for security and abuse prevention.</li>
</ul>
<h2>What we don't do</h2>
<p>We don't sell your data, show ads, or use tracking cookies.</p>
<h2>Service providers</h2>
<p>Razorpay (payments), LiveKit (video), our hosting provider (servers), and Google Sheets (word lists). Each processes data only to provide its service.</p>
<h2>Your choices</h2>
<p>You can play pass-and-play Imposter without giving us any data. To ask about or delete data linked to a payment, contact ${email}.</p>`,
    },

    refunds: {
      title: 'Cancellation & Refund Policy',
      body: `
<p>The ${pass} is a digital product that activates instantly, so it can't be cancelled once bought. We will refund it in full in these cases:</p>
<ul>
  <li>You were charged but the pass never activated and could not be restored.</li>
  <li>You were charged twice for the same purchase.</li>
  <li>A technical failure on our side stopped you from creating or playing rooms for most of the pass's validity.</li>
</ul>
<p>To ask for a refund, email ${email} within 7 days of payment with your Razorpay payment ID (it starts with <code>pay_</code>). Approved refunds are sent back to the original payment method within 5–7 working days; your bank or UPI app may take a few more days to show it.</p>
<p>Refunds are not given for change of mind, for games ended by other players leaving, or for problems caused by your own device, network or browser permissions.</p>`,
    },

    delivery: {
      title: 'Shipping & Delivery Policy',
      body: `
<p>We sell only a digital product, the ${pass}. Nothing is shipped.</p>
<ul>
  <li>Delivery is instant: the pass activates in your browser as soon as Razorpay confirms the payment, usually within seconds.</li>
  <li>If it doesn't appear, refresh the page or use "Restore purchase" with your payment ID and the email or phone you paid with.</li>
  <li>If it still doesn't activate within 24 hours, contact ${email} and we will activate it or refund you.</li>
</ul>`,
    },

    contact: {
      title: 'Contact Us',
      body: `
<div class="card">
  <p><strong>${esc(brand)}</strong><br/>Operated by ${owner}</p>
  <p>Email: ${email}<br/>Phone: ${phone}<br/>Address: ${address}</p>
</div>
<h2>About</h2>
<p>${esc(brand)} is a set of social deduction party games you play in the browser: Imposter (find who doesn't know the secret word) and Mafia (a video game night with an automatic moderator). No app to install; friends join from a link.</p>
<p>For payment problems, include your Razorpay payment ID. We reply within 2 working days.</p>`,
    },
  }

  const rendered = {}
  for (const [key, page] of Object.entries(pages)) {
    rendered[key] = layout({ title: page.title, brand, body: page.body, updated })
  }
  return rendered
}

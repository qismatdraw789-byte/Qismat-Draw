import {
  SUPPORT_EMAIL,
  SUPPORT_EMAIL_HREF,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
} from '../lib/supportConfig';

export function LegalRulesSection() {
  return (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div>
        <p className="text-xs font-semibold text-emerald-800 mb-1">
          Transparency &amp; Compliance Charter
        </p>
        <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 font-display">
          Official Rules, Eligibility &amp; Refund Policy
        </h1>
        <p className="text-sm text-zinc-600 mt-2 leading-relaxed">
          All prize draws operated on QismatDraw follow strict Pakistani Rupee (PKR) escrow accounting, verified ticket qualification, and immutable draw result archiving.
        </p>
      </div>

      <div className="bg-white border border-zinc-200 rounded-xl divide-y divide-zinc-200">
        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">1. Eligibility &amp; Participant Verification</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Participation is open to residents of Pakistan aged 18 years or older holding a valid CNIC and an active Pakistani mobile wallet or bank account. Only registered accounts with verified email identity and accurate contact details may claim prizes.
          </p>
        </div>

        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">2. Payment Verification &amp; Global Card Acceptance</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            All ticket prices and prize values are denominated in Pakistani Rupees (PKR). We accept international Debit and Credit Cards (Visa, Mastercard, American Express, UnionPay) issued from any country worldwide, as well as Pakistani Easypaisa, JazzCash, Bank Transfer (IBFT), and Raast payments. Tickets transition to Confirmed / Sold ONLY after payment verification, and unverified or rejected orders never enter a draw.
          </p>
        </div>

        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">3. Automatic Sellout &amp; 1-Week Draw Scheduling</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Each prize operates its own independent ticket inventory. The moment 100% of tickets for a prize are confirmed sold, ticket sales close automatically and the lucky draw is scheduled for 1 week (7 days) later at 8:00 PM PKT. If a prize has not sold out, its draw remains pending unless officially scheduled by administration.
          </p>
        </div>

        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">4. Cryptographically Secure Draw Integrity</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Winning tickets are selected uniformly from confirmed paid tickets using Node.js cryptographically secure random number generation (`crypto.randomInt`) paired with a SHA-256 pool commitment and audit digest. Completed draw records are permanently locked in the database and cannot be edited or deleted by any administrator.
          </p>
        </div>

        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">5. Refund &amp; Cancellation Policy</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Once a payment is verified and a ticket is confirmed, entries are non-refundable because they occupy a fixed inventory slot. If a payment verification fails or is rejected, reserved tickets are released and any verified duplicate transfer is refunded within 3–5 business days. If a draw is cancelled prior to execution by administration, 100% of confirmed PKR payments are refunded to the sender account.
          </p>
        </div>

        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">6. Prize Claims, Taxes &amp; Delivery</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            Winners are notified immediately in their dashboard and must submit delivery verification within 14 days of draw completion. Physical prizes are delivered nationwide with CNIC verification on handover. Applicable Pakistani withholding taxes or vehicle registration duties, where mandated by law, are disclosed transparently prior to dispatch.
          </p>
        </div>

        <div className="p-6 space-y-2">
          <h2 className="text-base font-bold text-zinc-900">7. Customer Support &amp; Official Contact</h2>
          <p className="text-sm text-zinc-600 leading-relaxed">
            For ticket verification inquiries, refund assistance, account recovery, or prize claim coordination, contact QismatDraw Customer Support at{' '}
            <a
              href={SUPPORT_EMAIL_HREF}
              className="font-semibold text-[var(--qd-accent)] hover:underline"
            >
              {SUPPORT_EMAIL}
            </a>{' '}
            or call{' '}
            <a
              href={SUPPORT_PHONE_HREF}
              className="font-semibold text-[var(--qd-accent)] hover:underline tabular-nums"
            >
              {SUPPORT_PHONE_DISPLAY}
            </a>
            .
          </p>
        </div>
      </div>
    </section>
  );
}

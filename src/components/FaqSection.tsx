import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  HelpCircle,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
  Ticket,
  Trophy,
} from 'lucide-react';
import { copyTextToClipboard } from '../lib/formatters';
import {
  SUPPORT_EMAIL,
  SUPPORT_EMAIL_HREF,
  SUPPORT_PHONE_DISPLAY,
  SUPPORT_PHONE_HREF,
  SUPPORT_WHATSAPP_URL,
} from '../lib/supportConfig';
import type { AppView } from './TopNav';

type FaqCategory = 'All' | 'Ticket Purchases' | 'Draw Audit Process' | 'Prize Claims';

interface FaqItem {
  id: string;
  category: Exclude<FaqCategory, 'All'>;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'faq-payment-methods',
    category: 'Ticket Purchases',
    question: 'Which payment methods and countries are supported for purchasing tickets?',
    answer:
      'All campaign ticket prices and prize values are denominated in Pakistani Rupees (PKR). You can purchase tickets from any country using international Debit or Credit Cards (Visa, Mastercard, American Express, UnionPay), or pay locally in Pakistan via Easypaisa, JazzCash, Bank Transfer (IBFT), and Raast.',
  },
  {
    id: 'faq-pending-vs-confirmed',
    category: 'Ticket Purchases',
    question: 'Why does my ticket show "Pending Verification" before becoming "Confirmed"?',
    answer:
      'Every ticket serial number (e.g., QD-SUV01-0001) is atomically reserved for your account at checkout so no duplicate serial numbers can ever be issued. Tickets remain Pending while your transaction reference or card authorization is verified, and transition to Confirmed only after payment verification succeeds. Unverified or rejected orders never enter a draw.',
  },
  {
    id: 'faq-ticket-limits',
    category: 'Ticket Purchases',
    question: 'How do per-customer ticket limits and automatic 1-week draws work?',
    answer:
      'Each prize campaign displays its total ticket inventory, current sold count, remaining availability, and maximum tickets allowed per customer. Once 100% of a campaign inventory is confirmed sold, ticket sales close automatically and the live lucky draw is scheduled for 1 week (7 days) later at 8:00 PM PKT.',
  },
  {
    id: 'faq-csprng-selection',
    category: 'Draw Audit Process',
    question: 'How is the winning ticket selected during a live lucky draw?',
    answer:
      'Only confirmed, fully paid tickets for the campaign are loaded into the eligible draw pool. The server runs a cryptographically secure random integer selection (Node.js crypto.randomInt) over the sorted list of eligible tickets—ensuring every confirmed ticket has an equal mathematical probability.',
  },
  {
    id: 'faq-sha256-audit',
    category: 'Draw Audit Process',
    question: 'What are the Pool SHA-256 Hash, Server Seed Hash, and Audit Digest?',
    answer:
      'Before selecting a winner, the server hashes the full ordered list of eligible ticket IDs and serial numbers (eligiblePoolSha256), commits a 256-bit cryptographic seed (serverSeedHash), and signs the final draw outcome into an auditDigest. Any visitor can verify these cryptographic proofs on the Winners & Proofs page to confirm the ticket pool and winning index were not tampered with.',
  },
  {
    id: 'faq-immutability',
    category: 'Draw Audit Process',
    question: 'Can an administrator edit or change a draw winner after execution?',
    answer:
      'No. Firestore database security rules strictly lock completed draw documents so that winningTicketId, winningTicketNumber, winningIndex, winnerUserId, and all cryptographic audit digests are permanently immutable. Administrators can only update prize delivery and claim progress fields.',
  },
  {
    id: 'faq-winner-claim',
    category: 'Prize Claims',
    question: 'How do I claim my prize if my ticket wins?',
    answer:
      'Winners receive an instant notification and see their winning ticket inside the "Winnings" tab of the User Dashboard. Open your winning entry, confirm your delivery address, city, and mobile contact note, and submit your prize claim within 14 days of draw completion.',
  },
  {
    id: 'faq-delivery-kyc',
    category: 'Prize Claims',
    question: 'What documents are required for prize handover and delivery in Pakistan?',
    answer:
      'Physical prizes, vehicles, and gold bullion bars are delivered nationwide across Pakistan via insured courier or scheduled handover in Karachi, Lahore, or Islamabad. A valid original CNIC matching the winning account holder is verified upon handover, and applicable Pakistani withholding tax or vehicle registration duties are disclosed transparently prior to dispatch.',
  },
  {
    id: 'faq-claim-tracking',
    category: 'Prize Claims',
    question: 'How can I track my prize delivery status after submitting a claim?',
    answer:
      'Every claim moves through clear stages—Unclaimed, Claim Submitted, Processing, Dispatched, and Delivered—visible in your User Dashboard along with real-time notifications whenever administration updates your dispatch status.',
  },
];

interface FaqSectionProps {
  onNavigate?: (view: AppView) => void;
}

export function FaqSection({ onNavigate }: FaqSectionProps) {
  const [category, setCategory] = useState<FaqCategory>('All');
  const [openId, setOpenId] = useState<string>(FAQ_ITEMS[0].id);
  const [copiedField, setCopiedField] = useState<'email' | 'phone' | null>(null);

  const handleCopy = async (field: 'email' | 'phone', value: string) => {
    const ok = await copyTextToClipboard(value);
    if (ok) {
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    }
  };

  const categories: FaqCategory[] = [
    'All',
    'Ticket Purchases',
    'Draw Audit Process',
    'Prize Claims',
  ];

  const visibleItems =
    category === 'All'
      ? FAQ_ITEMS
      : FAQ_ITEMS.filter((item) => item.category === category);

  const getCategoryIcon = (cat: Exclude<FaqCategory, 'All'>) => {
    if (cat === 'Ticket Purchases') return Ticket;
    if (cat === 'Draw Audit Process') return ShieldCheck;
    return Trophy;
  };

  return (
    <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-8">
      <div>
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--qd-accent)] mb-1">
          <HelpCircle className="w-4 h-4" />
          Help Center &amp; Customer Support
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold text-zinc-900 font-display">
          Customer Support &amp; Frequently Asked Questions
        </h1>
        <p className="text-sm text-zinc-600 mt-2 leading-relaxed">
          Need help with a ticket order, payment verification, password recovery, or prize claim? Contact QismatDraw Customer Support directly or browse our answers below.
        </p>
      </div>

      {/* Customer Support Direct Contact Card */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-zinc-900">Direct Customer Support</h2>
            <p className="text-xs text-zinc-600 mt-0.5">
              Reach our support team anytime by email, phone call, or WhatsApp for ticket and prize assistance.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Email Support */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-[var(--qd-accent-soft)] text-[var(--qd-accent)] shrink-0">
                <Mail className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Support Email ID
                </div>
                <a
                  href={SUPPORT_EMAIL_HREF}
                  className="text-sm font-bold text-zinc-900 hover:text-[var(--qd-accent)] transition-colors break-all"
                >
                  {SUPPORT_EMAIL}
                </a>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={SUPPORT_EMAIL_HREF}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-full transition-colors"
              >
                <Mail className="w-3.5 h-3.5" />
                Send Email
              </a>
              <button
                type="button"
                onClick={() => handleCopy('email', SUPPORT_EMAIL)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-xs font-semibold rounded-full transition-colors cursor-pointer"
              >
                {copiedField === 'email' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Email
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Phone / Contact Number */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-800 shrink-0">
                <Phone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                  Support Contact Number
                </div>
                <a
                  href={SUPPORT_PHONE_HREF}
                  className="text-sm font-bold text-zinc-900 hover:text-emerald-800 transition-colors tabular-nums"
                >
                  {SUPPORT_PHONE_DISPLAY}
                </a>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={SUPPORT_PHONE_HREF}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-bold rounded-full transition-colors"
              >
                <Phone className="w-3.5 h-3.5" />
                Call Now
              </a>
              <a
                href={SUPPORT_WHATSAPP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-xs font-semibold rounded-full transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                WhatsApp
              </a>
              <button
                type="button"
                onClick={() => handleCopy('phone', SUPPORT_PHONE_DISPLAY)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-zinc-300 hover:bg-zinc-100 text-zinc-800 text-xs font-semibold rounded-full transition-colors cursor-pointer"
              >
                {copiedField === 'phone' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Category Filter */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-zinc-200 rounded-full w-fit">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => {
              setCategory(cat);
              const firstMatch =
                cat === 'All'
                  ? FAQ_ITEMS[0]
                  : FAQ_ITEMS.find((item) => item.category === cat);
              if (firstMatch) setOpenId(firstMatch.id);
            }}
            className={`px-3.5 py-1.5 text-xs font-bold rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === cat
                ? 'bg-[var(--qd-buy-btn)] text-[var(--qd-buy-btn-text)]'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Accordion List */}
      <div className="bg-white border border-zinc-200 rounded-2xl divide-y divide-zinc-200 overflow-hidden">
        {visibleItems.map((item) => {
          const isOpen = openId === item.id;
          const Icon = getCategoryIcon(item.category);
          return (
            <div key={item.id}>
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenId(isOpen ? '' : item.id)}
                className="w-full px-6 py-5 text-left flex items-start justify-between gap-4 hover:bg-zinc-50/70 transition-colors cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--qd-accent)]">
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.category}</span>
                  </div>
                  <h2 className="text-sm sm:text-base font-bold text-zinc-900">
                    {item.question}
                  </h2>
                </div>
                <ChevronDown
                  className={`w-5 h-5 text-zinc-400 shrink-0 mt-1 transition-transform duration-200 ${
                    isOpen ? 'rotate-180 text-[var(--qd-accent)]' : ''
                  }`}
                />
              </button>
              {isOpen && (
                <div className="px-6 pb-5 pt-0 text-sm text-zinc-600 leading-relaxed">
                  {item.answer}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Helpful Cross-Navigation Strip */}
      {onNavigate && (
        <div className="bg-white border border-zinc-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-zinc-900">
              Ready to verify a completed draw or enter an active campaign?
            </h3>
            <p className="text-xs text-zinc-600">
              Inspect public SHA-256 draw proofs or review official refund and eligibility terms.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => onNavigate('winners')}
              className="px-4 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-xs font-bold rounded-full cursor-pointer"
            >
              Winners &amp; Proofs
            </button>
            <button
              onClick={() => onNavigate('rules')}
              className="px-4 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-900 text-xs font-bold rounded-full cursor-pointer"
            >
              Official Rules
            </button>
            <button
              onClick={() => onNavigate('home')}
              className="px-4 py-2 bg-[var(--qd-buy-btn)] hover:bg-[var(--qd-buy-btn-hover)] text-[var(--qd-buy-btn-text)] text-xs font-bold rounded-full cursor-pointer"
            >
              Browse Prizes
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

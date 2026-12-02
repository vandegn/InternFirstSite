// ============================================
// OUTBOUND RECRUITMENT — pure domain module
// ============================================
// Employers reach students two ways: Inbound (the listing is open in the Job
// Portal) and Outbound (a recruiter sends the listing to matched students who
// opted in and uploaded a resume). Spec: "InternFirst recruitment methods"
// developer handoff. No I/O here — imported by the API routes, the service
// (outbound-recruitment-service.ts) and the UI so the rules can't drift.
//
// Pilot: every send is free. The allowance still follows the spec's table, fed
// a listing amount of $0 (no listing payments yet), which grants 3 free + 7
// slots = 10 sends per listing. Paid slots are priced at PILOT_PAID_SEND_PRICE_CENTS
// (0) until billing returns; the send RPC already takes the price as an input.

import { roleCan, isEmployerRole } from './employer-team';

// ---- Allowance ----

export const OUTBOUND_FREE_SENDS = 3;

/** What a listing "paid": the fixed price or the approved budget. $0 in the pilot. */
export const PILOT_LISTING_AMOUNT_CENTS = 0;
/** Price of a send past the free ones. Will be the occupation-group CPA once billing exists. */
export const PILOT_PAID_SEND_PRICE_CENTS = 0;

/**
 * Paid slots for a listing amount, in cents:
 *   ≤ $750.00 → 7, $750.01–$999.99 → 12, ≥ $1,000 → 17 + 5 per full $250 above $1,000.
 */
export function paidSlotsForAmount(amountCents: number): number {
  const amount = Math.max(0, Math.floor(amountCents));
  if (amount <= 75_000) return 7;
  if (amount < 100_000) return 12;
  return 17 + 5 * Math.floor((amount - 100_000) / 25_000);
}

export type SendAllowance = { free: number; paid: number; total: number };

export function sendAllowance(amountCents: number = PILOT_LISTING_AMOUNT_CENTS): SendAllowance {
  const paid = paidSlotsForAmount(amountCents);
  return { free: OUTBOUND_FREE_SENDS, paid, total: OUTBOUND_FREE_SENDS + paid };
}

export type SendQuote =
  | { allowed: true; sendNumber: number; isFree: boolean; priceCents: number; freeRemaining: number; totalRemaining: number }
  | { allowed: false; reason: 'allowance_exhausted'; used: number; total: number };

/** The price of the next send, given how many this listing has used so far. */
export function quoteNextSend(
  used: number,
  allowance: SendAllowance = sendAllowance(),
  paidPriceCents: number = PILOT_PAID_SEND_PRICE_CENTS,
): SendQuote {
  if (used >= allowance.total) {
    return { allowed: false, reason: 'allowance_exhausted', used, total: allowance.total };
  }
  const isFree = used < allowance.free;
  return {
    allowed: true,
    sendNumber: used + 1,
    isFree,
    priceCents: isFree ? 0 : paidPriceCents,
    freeRemaining: Math.max(0, allowance.free - used),
    totalRemaining: allowance.total - used,
  };
}

export function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`;
}

// ---- Recruitment methods on a listing ----

export type RecruitmentMethods = { inbound: boolean; outbound: boolean };

export const DEFAULT_RECRUITMENT_METHODS: RecruitmentMethods = { inbound: true, outbound: false };

export function validateRecruitmentMethods(m: RecruitmentMethods): string | null {
  if (!m.inbound && !m.outbound) return 'Turn on at least one recruitment method.';
  return null;
}

// ---- Who can send ----

/** Roles that can see the Outbound tab and send listings. */
export function canRecruitOutbound(role: string | null | undefined): boolean {
  return !!role && isEmployerRole(role) && roleCan(role, 'outbound_recruit');
}

// ---- Matches: class year, filters, ordering ----

export type ClassYear = 'freshman' | 'sophomore' | 'junior' | 'senior';

export const CLASS_YEARS: { value: ClassYear; label: string }[] = [
  { value: 'freshman', label: 'Freshman' },
  { value: 'sophomore', label: 'Sophomore' },
  { value: 'junior', label: 'Junior' },
  { value: 'senior', label: 'Senior' },
];

/**
 * Class year from graduation year. The academic year rolls over in August:
 * from Aug 2026 through Jul 2027 the seniors graduate in 2027.
 * Graduated or more than four years out → null (no class year shown).
 */
export function classYearFor(graduationYear: number | null | undefined, now: Date = new Date()): ClassYear | null {
  if (!graduationYear) return null;
  const seniorYear = now.getMonth() >= 7 ? now.getFullYear() + 1 : now.getFullYear();
  const yearsOut = graduationYear - seniorYear;
  return (['senior', 'junior', 'sophomore', 'freshman'] as const)[yearsOut] ?? null;
}

export const MATCH_SCORE_FILTERS = [
  { min: 0, label: 'Any match' },
  { min: 50, label: '50%+' },
  { min: 70, label: '70%+' },
  { min: 90, label: '90%+' },
] as const;

export type OutboundMatch = {
  studentId: string;
  name: string;
  avatarUrl: string | null;
  major: string | null;
  schoolName: string | null;
  location: string | null;       // the school's state
  graduationYear: number | null;
  classYear: ClassYear | null;
  matchScore: number;
  alreadySent: boolean;
};

export type MatchFilters = { location?: string; minScore?: number; classYear?: ClassYear | '' };

export function filterAndSortMatches(rows: OutboundMatch[], f: MatchFilters = {}): OutboundMatch[] {
  return rows
    .filter((r) => !f.location || r.location === f.location)
    .filter((r) => r.matchScore >= (f.minScore ?? 0))
    .filter((r) => !f.classYear || r.classYear === f.classYear)
    .sort((a, b) => b.matchScore - a.matchScore || a.name.localeCompare(b.name));
}

// ---- Copy ----

export const OUTBOUND_CONSENT_TEXT =
  "If you appear in an employer's matches, that employer can view your résumé and send you an internship. You'll get a message and an email when invited.";

export const OUTBOUND_SETTING_LABEL = 'Ability to receive inbound recruitment messages';

export const INBOUND_LISTING_LABEL = 'Inbound Listing';

export function listingPath(listingId: string): string {
  return `/dashboard/student/internships/${listingId}`;
}

/** The message body. The Inbox renders a card for it; this is the plain-text fallback. */
export function buildInvitationMessage(opts: { companyName: string; listingTitle: string; listingUrl: string }): string {
  return `${INBOUND_LISTING_LABEL}: ${opts.companyName} invited you to apply for ${opts.listingTitle}. View the posting: ${opts.listingUrl}`;
}

/** Why a send didn't happen, in words the recruiter can act on. */
export const SEND_OUTCOME_MESSAGES: Record<string, string> = {
  listing_unavailable: 'This listing is not live with Outbound turned on, so it can’t be sent right now.',
  forbidden: 'Your role can’t send listings for this company.',
  student_ineligible: 'This student is no longer accepting invitations.',
  already_applied: 'This student has already applied to this listing.',
  allowance_exhausted: 'This listing has used all of its sends.',
  price_changed: 'The price for this send changed. Review it and confirm again.',
};

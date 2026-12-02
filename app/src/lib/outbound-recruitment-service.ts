// Outbound recruitment — server flow.
//
// Talks to the database only through OutboundRepo (Supabase implementation in
// outbound-recruitment-repo.ts) and to email only through OutboundMailer, so
// the whole flow — including "a retry never sends a second message, email or
// slot" — is testable without a database. Same seam pattern as
// interview-availability-service.ts.

import { computeMatchScore, type MatchListingInput, type MatchStudentInput } from './matching';
import {
  buildInvitationMessage,
  canRecruitOutbound,
  classYearFor,
  listingPath,
  quoteNextSend,
  sendAllowance,
  PILOT_PAID_SEND_PRICE_CENTS,
  type OutboundMatch,
  type SendQuote,
} from './outbound-recruitment';

export type OutboundActor = { employerId: string; role: string };

export type OutboundListing = MatchListingInput & {
  id: string;
  employer_id: string;
  status: string;
  outbound_enabled: boolean;
  archived_at: string | null;
  expires_at: string | null;
  company_name: string;
};

export type OutboundCandidate = {
  studentId: string;
  name: string;
  avatarUrl: string | null;
  schoolName: string | null;
  schoolState: string | null;
  graduationYear: number | null;
  applied: boolean;
  alreadySent: boolean;
  match: MatchStudentInput;
};

export type SendRpcResult = {
  outcome: 'sent' | 'duplicate' | 'listing_unavailable' | 'forbidden' | 'student_ineligible'
    | 'already_applied' | 'allowance_exhausted' | 'price_changed';
  send_id?: string;
  price_cents?: number;
  send_number?: number;
  remaining?: number;
};

export type InviteRecipient = {
  email: string;
  name: string;
  listingId: string;
  listingTitle: string;
  companyName: string;
};

export interface OutboundRepo {
  getActor(userId: string): Promise<OutboundActor | null>;
  getListing(listingId: string): Promise<OutboundListing | null>;
  listOutboundListings(employerId: string): Promise<OutboundListing[]>;
  countSends(listingIds: string[]): Promise<Record<string, number>>;
  /** Opted-in students who currently have at least one resume. */
  loadCandidates(listingId: string): Promise<OutboundCandidate[]>;
  /** Newest resume path, only while the student is opted in. */
  eligibleResumePath(studentId: string): Promise<string | null>;
  sendListing(args: {
    listingId: string; studentId: string; senderId: string; idempotencyKey: string;
    allowance: number; freeSends: number; paidPriceCents: number; quotedPriceCents: number; body: string;
  }): Promise<SendRpcResult>;
  claimEmail(sendId: string): Promise<boolean>;
  markEmail(sendId: string, result: { ok: true } | { ok: false; error: string }): Promise<void>;
  getInviteRecipient(sendId: string): Promise<InviteRecipient | null>;
}

export interface OutboundMailer {
  sendInvitation(args: InviteRecipient & { listingUrl: string; idempotencyKey: string }):
    Promise<{ ok: true } | { ok: false; error: string }>;
}

export class OutboundError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export function listingIsSendable(l: Pick<OutboundListing, 'status' | 'outbound_enabled' | 'archived_at' | 'expires_at'>, now = new Date()): boolean {
  return l.outbound_enabled && l.status === 'active' && !l.archived_at
    && (!l.expires_at || new Date(l.expires_at).getTime() > now.getTime());
}

async function requireActor(repo: OutboundRepo, userId: string): Promise<OutboundActor> {
  const actor = await repo.getActor(userId);
  if (!actor) throw new OutboundError('Employer account not found.', 403);
  if (!canRecruitOutbound(actor.role)) throw new OutboundError('Your role can’t use Outbound recruiting.', 403);
  return actor;
}

async function requireOwnListing(repo: OutboundRepo, actor: OutboundActor, listingId: string): Promise<OutboundListing> {
  const listing = await repo.getListing(listingId);
  if (!listing || listing.employer_id !== actor.employerId) throw new OutboundError('Listing not found.', 404);
  if (!listing.outbound_enabled) throw new OutboundError('Outbound is off for this listing.', 409);
  return listing;
}

export type OutboundListingSummary = {
  id: string;
  title: string;
  status: string;
  sendable: boolean;
  used: number;
  quote: SendQuote;
};

export async function listOutboundListings(repo: OutboundRepo, userId: string, now = new Date()): Promise<OutboundListingSummary[]> {
  const actor = await requireActor(repo, userId);
  const listings = (await repo.listOutboundListings(actor.employerId)).filter((l) => !l.archived_at);
  const counts = await repo.countSends(listings.map((l) => l.id));
  return listings.map((l) => {
    const used = counts[l.id] ?? 0;
    return { id: l.id, title: l.title, status: l.status, sendable: listingIsSendable(l, now), used, quote: quoteNextSend(used) };
  });
}

export async function getMatches(repo: OutboundRepo, userId: string, listingId: string, now = new Date()) {
  const actor = await requireActor(repo, userId);
  const listing = await requireOwnListing(repo, actor, listingId);
  const [candidates, counts] = await Promise.all([repo.loadCandidates(listingId), repo.countSends([listingId])]);
  const matches: OutboundMatch[] = candidates
    .filter((c) => !c.applied)
    .map((c) => ({
      studentId: c.studentId,
      name: c.name,
      avatarUrl: c.avatarUrl,
      major: c.match.major,
      schoolName: c.schoolName,
      location: c.schoolState,
      graduationYear: c.graduationYear,
      classYear: classYearFor(c.graduationYear, now),
      matchScore: computeMatchScore(c.match, listing),
      alreadySent: c.alreadySent,
    }))
    .sort((a, b) => b.matchScore - a.matchScore || a.name.localeCompare(b.name));
  const used = counts[listingId] ?? 0;
  return { sendable: listingIsSendable(listing, now), used, quote: quoteNextSend(used), matches };
}

/** Re-checks consent, a current resume and the listing before handing back a file path. */
export async function resolveResumePath(repo: OutboundRepo, userId: string, listingId: string, studentId: string): Promise<string> {
  const actor = await requireActor(repo, userId);
  const listing = await requireOwnListing(repo, actor, listingId);
  if (!listingIsSendable(listing)) throw new OutboundError('This listing is not live.', 409);
  const path = await repo.eligibleResumePath(studentId);
  if (!path) throw new OutboundError('This student is no longer accepting invitations.', 404);
  return path;
}

export async function sendListingToStudent(
  repo: OutboundRepo,
  mailer: OutboundMailer,
  input: { userId: string; listingId: string; studentId: string; idempotencyKey: string; quotedPriceCents: number; appUrl: string },
): Promise<SendRpcResult & { emailed: boolean }> {
  if (!input.idempotencyKey || input.idempotencyKey.length > 200) throw new OutboundError('Missing idempotency key.', 400);
  const actor = await requireActor(repo, input.userId);
  const listing = await requireOwnListing(repo, actor, input.listingId);

  const allowance = sendAllowance();
  const result = await repo.sendListing({
    listingId: input.listingId,
    studentId: input.studentId,
    senderId: input.userId,
    idempotencyKey: input.idempotencyKey,
    allowance: allowance.total,
    freeSends: allowance.free,
    paidPriceCents: PILOT_PAID_SEND_PRICE_CENTS,
    quotedPriceCents: input.quotedPriceCents,
    body: buildInvitationMessage({
      companyName: listing.company_name,
      listingTitle: listing.title,
      listingUrl: `${input.appUrl}${listingPath(listing.id)}`,
    }),
  });

  // A duplicate still gets its email delivered if the first attempt failed.
  // claimEmail makes sure only one caller ever sends it.
  let emailed = false;
  if ((result.outcome === 'sent' || result.outcome === 'duplicate') && result.send_id) {
    emailed = await deliverInvitationEmail(repo, mailer, result.send_id, input.appUrl);
  }
  return { ...result, emailed };
}

export async function deliverInvitationEmail(repo: OutboundRepo, mailer: OutboundMailer, sendId: string, appUrl: string): Promise<boolean> {
  if (!(await repo.claimEmail(sendId))) return false;
  const recipient = await repo.getInviteRecipient(sendId);
  if (!recipient) {
    await repo.markEmail(sendId, { ok: false, error: 'Recipient not found' });
    return false;
  }
  let result: { ok: true } | { ok: false; error: string };
  try {
    result = await mailer.sendInvitation({
      ...recipient,
      listingUrl: `${appUrl}${listingPath(recipient.listingId)}`,
      idempotencyKey: `outbound-invite-${sendId}`,
    });
  } catch (e) {
    result = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  await repo.markEmail(sendId, result);
  return result.ok;
}

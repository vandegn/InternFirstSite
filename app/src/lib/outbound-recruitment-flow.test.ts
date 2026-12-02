// End-to-end send flow through an in-memory repo that mirrors
// send_outbound_listing / claim_outbound_email: one send per listing+student,
// idempotency keys, the allowance, and consent/resume rechecks.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  sendListingToStudent,
  getMatches,
  resolveResumePath,
  deliverInvitationEmail,
  type OutboundRepo,
  type OutboundMailer,
  type OutboundListing,
  type OutboundCandidate,
} from './outbound-recruitment-service';

type Send = { id: string; listing: string; student: string; key: string; email: 'queued' | 'sending' | 'sent' | 'failed' };

function world() {
  const listing: OutboundListing = {
    id: 'L1', employer_id: 'E1', title: 'Data Intern', status: 'active', outbound_enabled: true, archived_at: null, expires_at: null,
    company_name: 'Acme', description: 'SQL and Python', requirements: null, key_responsibilities: null, industry: 'Technology',
    is_remote: true, is_hybrid: false, duration: null, preferred_skills: ['Python'],
  };
  const students: Record<string, { optIn: boolean; resume: string | null; applied: boolean }> = {};
  for (let i = 1; i <= 12; i++) students[`S${i}`] = { optIn: true, resume: `resumes/S${i}/r.pdf`, applied: false };
  const sends: Send[] = [];
  const messages: { student: string; sendId: string }[] = [];
  const emails: string[] = [];
  let failNextEmail = false;

  const repo: OutboundRepo = {
    async getActor(userId) {
      if (userId === 'recruiter') return { employerId: 'E1', role: 'recruiter' };
      if (userId === 'hm') return { employerId: 'E1', role: 'hiring_manager' };
      return null;
    },
    async getListing(id) { return id === listing.id ? { ...listing } : null; },
    async listOutboundListings() { return [listing]; },
    async countSends(ids) {
      const c: Record<string, number> = {};
      for (const s of sends) if (ids.includes(s.listing)) c[s.listing] = (c[s.listing] ?? 0) + 1;
      return c;
    },
    async loadCandidates(): Promise<OutboundCandidate[]> {
      return Object.entries(students).filter(([, s]) => s.optIn && s.resume).map(([id, s]) => ({
        studentId: id, name: id, avatarUrl: null, schoolName: null, schoolState: 'NC', graduationYear: 2028, applied: s.applied,
        alreadySent: sends.some((x) => x.student === id),
        match: { major: null, bio: id === 'S2' ? 'Python projects' : null, skills: id === 'S2' ? ['Python'] : [], experiences: [], survey: null },
      }));
    },
    async eligibleResumePath(id) { const s = students[id]; return s?.optIn ? s.resume : null; },
    async sendListing(a) {
      const byKey = sends.find((s) => s.key === a.idempotencyKey);
      if (byKey) return { outcome: 'duplicate', send_id: byKey.id };
      if (!listing.outbound_enabled || listing.status !== 'active') return { outcome: 'listing_unavailable' };
      const byPair = sends.find((s) => s.listing === a.listingId && s.student === a.studentId);
      if (byPair) return { outcome: 'duplicate', send_id: byPair.id };
      const st = students[a.studentId];
      if (!st?.optIn || !st.resume) return { outcome: 'student_ineligible' };
      if (st.applied) return { outcome: 'already_applied' };
      const used = sends.filter((s) => s.listing === a.listingId).length;
      if (used >= a.allowance) return { outcome: 'allowance_exhausted' };
      const price = used < a.freeSends ? 0 : a.paidPriceCents;
      if (price !== a.quotedPriceCents) return { outcome: 'price_changed', price_cents: price };
      const send: Send = { id: `send${sends.length + 1}`, listing: a.listingId, student: a.studentId, key: a.idempotencyKey, email: 'queued' };
      sends.push(send);
      messages.push({ student: a.studentId, sendId: send.id });
      return { outcome: 'sent', send_id: send.id, price_cents: price, send_number: used + 1 };
    },
    async claimEmail(id) {
      const s = sends.find((x) => x.id === id)!;
      if (s.email === 'queued' || s.email === 'failed') { s.email = 'sending'; return true; }
      return false;
    },
    async markEmail(id, r) { sends.find((x) => x.id === id)!.email = r.ok ? 'sent' : 'failed'; },
    async getInviteRecipient(id) {
      const s = sends.find((x) => x.id === id)!;
      return { email: `${s.student}@x.edu`, name: s.student, listingId: s.listing, listingTitle: listing.title, companyName: 'Acme' };
    },
  };
  const mailer: OutboundMailer = {
    async sendInvitation(a) {
      if (failNextEmail) { failNextEmail = false; return { ok: false, error: 'boom' }; }
      emails.push(a.email);
      return { ok: true };
    },
  };
  return { repo, mailer, listing, students, sends, messages, emails, failEmailOnce: () => { failNextEmail = true; } };
}

type World = ReturnType<typeof world>;

const send = (w: World, studentId: string, key = `k-${studentId}`, userId = 'recruiter') =>
  sendListingToStudent(w.repo, w.mailer, {
    userId, listingId: 'L1', studentId, idempotencyKey: key, quotedPriceCents: 0, appUrl: 'https://dev.example',
  });

describe('outbound send flow', () => {
  let w: World;
  beforeEach(() => { w = world(); });

  it('one send → one message, one email', async () => {
    const r = await send(w, 'S1');
    expect(r).toMatchObject({ outcome: 'sent', emailed: true });
    expect(w.messages).toHaveLength(1);
    expect(w.emails).toEqual(['S1@x.edu']);
  });

  it('a retry with the same key creates nothing new', async () => {
    await send(w, 'S1', 'same');
    const again = await send(w, 'S1', 'same');
    expect(again.outcome).toBe('duplicate');
    expect(w.sends).toHaveLength(1);
    expect(w.messages).toHaveLength(1);
    expect(w.emails).toHaveLength(1);
  });

  it('a second send to the same student is a duplicate, not a new slot', async () => {
    await send(w, 'S1', 'a');
    expect((await send(w, 'S1', 'b')).outcome).toBe('duplicate');
    expect(w.sends).toHaveLength(1);
  });

  it('a failed email is retried on the next attempt without a new message', async () => {
    w.failEmailOnce();
    const first = await send(w, 'S1', 'k');
    expect(first).toMatchObject({ outcome: 'sent', emailed: false });
    expect(w.sends[0].email).toBe('failed');
    const retry = await send(w, 'S1', 'k');
    expect(retry).toMatchObject({ outcome: 'duplicate', emailed: true });
    expect(w.messages).toHaveLength(1);
    expect(w.emails).toHaveLength(1);
    // Already delivered: nothing more goes out.
    expect(await deliverInvitationEmail(w.repo, w.mailer, w.sends[0].id, 'https://x')).toBe(false);
    expect(w.emails).toHaveLength(1);
  });

  it('blocks send 11 in the pilot', async () => {
    for (let i = 1; i <= 10; i++) expect((await send(w, `S${i}`)).outcome).toBe('sent');
    expect((await send(w, 'S11')).outcome).toBe('allowance_exhausted');
    expect(w.messages).toHaveLength(10);
  });

  it('rechecks consent and resume at send time', async () => {
    w.students.S1.optIn = false;
    expect((await send(w, 'S1')).outcome).toBe('student_ineligible');
    w.students.S2.resume = null;
    expect((await send(w, 'S2')).outcome).toBe('student_ineligible');
    expect(w.messages).toHaveLength(0);
  });

  it('refuses roles without outbound_recruit', async () => {
    await expect(send(w, 'S1', 'k', 'hm')).rejects.toThrow(/role/);
  });
});

describe('matches and resumes', () => {
  it('sorts by match and drops students who applied', async () => {
    const w = world();
    w.students.S3.applied = true;
    const { matches, quote } = await getMatches(w.repo, 'recruiter', 'L1');
    expect(matches[0].studentId).toBe('S2');
    expect(matches.some((m) => m.studentId === 'S3')).toBe(false);
    expect(quote).toMatchObject({ allowed: true, sendNumber: 1, priceCents: 0 });
  });

  it('removing the last resume or opting out ends View Resume immediately', async () => {
    const w = world();
    expect(await resolveResumePath(w.repo, 'recruiter', 'L1', 'S1')).toBe('resumes/S1/r.pdf');
    w.students.S1.resume = null;
    await expect(resolveResumePath(w.repo, 'recruiter', 'L1', 'S1')).rejects.toThrow(/no longer/);
    w.students.S2.optIn = false;
    await expect(resolveResumePath(w.repo, 'recruiter', 'L1', 'S2')).rejects.toThrow(/no longer/);
  });

  it('refuses a listing with Outbound turned off', async () => {
    const w = world();
    w.listing.outbound_enabled = false;
    await expect(getMatches(w.repo, 'recruiter', 'L1')).rejects.toThrow(/Outbound is off/);
  });
});

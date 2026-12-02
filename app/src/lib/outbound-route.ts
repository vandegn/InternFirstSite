// Shared plumbing for the /api/outbound routes: the signed-in user, the
// service-role repo, the Resend-backed mailer, and one error shape.

import { NextResponse } from 'next/server';
import { getAdminSupabase, getServerSupabase } from './supabase-server';
import { createOutboundRepo } from './outbound-recruitment-repo';
import { OutboundError, type OutboundMailer } from './outbound-recruitment-service';
import { resend, FROM_EMAIL } from './resend';
import { outboundInvitationEmail } from './email-templates';

export async function outboundContext() {
  const supabase = await getServerSupabase();
  const { data: { user } } = await supabase.auth.getUser();
  const admin = getAdminSupabase();
  return { user, admin, repo: createOutboundRepo(admin) };
}

export const resendMailer: OutboundMailer = {
  async sendInvitation({ email, name, companyName, listingTitle, listingUrl, idempotencyKey }) {
    if (!resend) return { ok: false, error: 'Email is not configured (RESEND_API_KEY unset)' };
    const { subject, html } = outboundInvitationEmail({ studentName: name, companyName, listingTitle, listingUrl });
    // Resend dedupes on the key for 24h — a second guard behind claim_outbound_email.
    const { error } = await resend.emails.send({ from: FROM_EMAIL, to: email, subject, html }, { idempotencyKey });
    return error ? { ok: false, error: error.message } : { ok: true };
  },
};

export function outboundErrorResponse(e: unknown, fallback: string) {
  if (e instanceof OutboundError) return NextResponse.json({ error: e.message }, { status: e.status });
  const message = e instanceof Error ? e.message : fallback;
  // The columns/functions arrive with 20261201_outbound_recruitment.sql.
  if (/outbound_|does not exist|schema cache/i.test(message)) {
    return NextResponse.json({ error: 'Outbound recruiting needs the 20261201_outbound_recruitment migration applied.' }, { status: 503 });
  }
  console.error('[outbound]', message);
  return NextResponse.json({ error: fallback }, { status: 500 });
}

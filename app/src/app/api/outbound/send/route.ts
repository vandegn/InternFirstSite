import { NextRequest, NextResponse } from 'next/server';
import { outboundContext, outboundErrorResponse, resendMailer } from '@/lib/outbound-route';
import { sendListingToStudent } from '@/lib/outbound-recruitment-service';
import { SEND_OUTCOME_MESSAGES } from '@/lib/outbound-recruitment';

// Send Listing, after the recruiter confirmed the quote. The client generates
// idempotencyKey once per confirmation, so a double click or a network retry
// returns the same send instead of creating a second message, email or slot.
export async function POST(req: NextRequest) {
  const { user, repo } = await outboundContext();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { listingId, studentId, idempotencyKey, quotedPriceCents } = await req.json();
  if (!listingId || !studentId || typeof quotedPriceCents !== 'number') {
    return NextResponse.json({ error: 'listingId, studentId and quotedPriceCents are required' }, { status: 400 });
  }
  try {
    const result = await sendListingToStudent(repo, resendMailer, {
      userId: user.id,
      listingId,
      studentId,
      idempotencyKey,
      quotedPriceCents,
      appUrl: req.nextUrl.origin,
    });
    if (result.outcome === 'sent' || result.outcome === 'duplicate') return NextResponse.json(result);
    const status = result.outcome === 'price_changed' ? 409 : result.outcome === 'forbidden' ? 403 : 422;
    return NextResponse.json({ ...result, error: SEND_OUTCOME_MESSAGES[result.outcome] }, { status });
  } catch (e) {
    return outboundErrorResponse(e, 'Could not send the listing');
  }
}

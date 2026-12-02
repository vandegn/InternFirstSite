import { NextRequest, NextResponse } from 'next/server';
import { outboundContext, outboundErrorResponse } from '@/lib/outbound-route';
import { getMatches } from '@/lib/outbound-recruitment-service';

// Eligible matched students for one listing: opted in, with a current resume,
// not already applied. Consent and resume are re-read on every request.
export async function GET(req: NextRequest) {
  const { user, repo } = await outboundContext();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const listingId = req.nextUrl.searchParams.get('listing');
  if (!listingId) return NextResponse.json({ error: 'listing is required' }, { status: 400 });
  try {
    return NextResponse.json(await getMatches(repo, user.id, listingId));
  } catch (e) {
    return outboundErrorResponse(e, 'Could not load matches');
  }
}

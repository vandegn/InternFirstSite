import { NextResponse } from 'next/server';
import { outboundContext, outboundErrorResponse } from '@/lib/outbound-route';
import { listOutboundListings } from '@/lib/outbound-recruitment-service';

// The caller's company listings with Outbound on, with sends used and the next quote.
export async function GET() {
  const { user, repo } = await outboundContext();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ listings: await listOutboundListings(repo, user.id) });
  } catch (e) {
    return outboundErrorResponse(e, 'Could not load listings');
  }
}

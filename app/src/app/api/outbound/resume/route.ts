import { NextRequest, NextResponse } from 'next/server';
import { outboundContext, outboundErrorResponse } from '@/lib/outbound-route';
import { resolveResumePath } from '@/lib/outbound-recruitment-service';

const SIGNED_URL_SECONDS = 60;

// View Resume from the Outbound tab. Same delivery as /api/files/resume/[id]
// (a 60-second signed URL to the private bucket), but authorized by outbound
// eligibility instead of an application: the student must still be opted in
// with a resume, and the listing must be the caller's, live, with Outbound on.
export async function GET(req: NextRequest) {
  const { user, admin, repo } = await outboundContext();
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const listingId = req.nextUrl.searchParams.get('listing');
  const studentId = req.nextUrl.searchParams.get('student');
  if (!listingId || !studentId) return NextResponse.json({ error: 'listing and student are required' }, { status: 400 });
  try {
    const path = await resolveResumePath(repo, user.id, listingId, studentId);
    const { data, error } = await admin.storage.from('applicant-docs').createSignedUrl(path, SIGNED_URL_SECONDS, { download: false });
    if (error || !data?.signedUrl) return NextResponse.json({ error: 'Could not create file link' }, { status: 500 });
    return NextResponse.redirect(data.signedUrl, 302);
  } catch (e) {
    return outboundErrorResponse(e, 'Could not open resume');
  }
}

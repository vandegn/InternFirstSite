'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import DialogShell from '@/components/DialogShell';
import { dismissOutboundNotice, getOutboundSettings } from '@/lib/supabase';

// One-time notice on the student dashboard announcing recruiter invitations.
// Both buttons only record that it was seen — neither turns the setting on.
// Turning it on happens in Settings, behind the résumé-visibility pop-up.
export default function OutboundNotice({ studentId }: { studentId: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    getOutboundSettings(studentId).then((s) => {
      if (!cancelled && s && !s.noticeDismissed && !s.optIn) setOpen(true);
    });
    return () => { cancelled = true; };
  }, [studentId]);

  async function close(review: boolean) {
    setOpen(false);
    if (studentId) {
      try { await dismissOutboundNotice(studentId); } catch (e) { console.error('[OutboundNotice] dismiss failed', e); }
    }
    if (review) router.push('/dashboard/student/settings?section=recruitment');
  }

  return (
    <DialogShell
      open={open}
      onClose={() => close(false)}
      width={480}
      title="New: employers can invite you to apply"
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button type="button" className="btn-secondary" onClick={() => close(false)}>Dismiss</button>
          <button type="button" className="btn-primary" onClick={() => close(true)}>Review settings</button>
        </div>
      }
    >
      <p style={{ margin: '0 0 10px', lineHeight: 1.6 }}>
        Employers on InternFirst can now send internships straight to students who match them.
        It&apos;s off unless you turn it on.
      </p>
      <p style={{ margin: 0, lineHeight: 1.6, color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
        If you turn on recruiter invitations, matched employers can view your résumé and send you a
        listing. You&apos;ll need an uploaded résumé.
      </p>
    </DialogShell>
  );
}

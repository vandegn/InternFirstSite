'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import DialogShell from '@/components/DialogShell';
import { getOutboundSettings, setOutboundOptIn, type OutboundSettings } from '@/lib/supabase';
import { OUTBOUND_CONSENT_TEXT, OUTBOUND_SETTING_LABEL } from '@/lib/outbound-recruitment';

// The student's switch for "Ability to receive inbound recruitment messages".
// Turning it on always goes through the résumé-visibility pop-up first:
// "Turn on" saves it, Cancel leaves it off. Without an uploaded résumé the
// switch is replaced by an Upload Resume link, since a student with no résumé
// can't receive invitations anyway.
export default function OutboundConsentSetting({ studentId }: { studentId: string }) {
  const [settings, setSettings] = useState<OutboundSettings | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getOutboundSettings(studentId).then((s) => {
      if (cancelled) return;
      setSettings(s);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [studentId]);

  async function save(next: boolean) {
    setSaving(true);
    setError('');
    try {
      await setOutboundOptIn(studentId, next);
      setSettings((s) => (s ? { ...s, optIn: next } : s));
      setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this setting.');
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) return <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Loading…</p>;
  if (!settings) {
    return <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Recruiter invitations aren&apos;t available yet.</p>;
  }

  const hasResume = settings.resumeCount > 0;
  const on = settings.optIn;

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 0', borderBottom: '1px solid var(--border)' }}>
        <div>
          <p id="outbound-setting-label" style={{ fontWeight: 500, fontSize: '0.9rem', color: 'var(--text)' }}>{OUTBOUND_SETTING_LABEL}</p>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 2 }}>
            Employers whose internships match your profile can view your résumé and send you a listing.
          </p>
          {on && !hasResume && (
            <p style={{ fontSize: '0.8rem', color: 'var(--chip-amber-ink)', marginTop: 6 }}>
              You won&apos;t receive invitations until you upload a résumé.
            </p>
          )}
        </div>
        {!on && !hasResume ? (
          <Link href="/dashboard/student/profile#resumes" className="btn-primary" style={{ padding: '8px 16px', fontSize: '0.85rem', textDecoration: 'none', whiteSpace: 'nowrap' }}>
            Upload Resume
          </Link>
        ) : (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby="outbound-setting-label"
            disabled={saving}
            onClick={() => (on ? save(false) : setConfirming(true))}
            style={{
              position: 'relative', width: 44, height: 24, borderRadius: 12, border: 'none', padding: 0, flexShrink: 0,
              background: on ? 'var(--primary)' : 'var(--grey-light)', cursor: saving ? 'wait' : 'pointer', transition: 'background 0.2s',
            }}
          >
            <span style={{
              position: 'absolute', top: 2, left: on ? 22 : 2, width: 20, height: 20, borderRadius: '50%',
              background: 'var(--surface)', boxShadow: '0 1px 3px rgba(0,0,0,0.15)', transition: 'left 0.2s',
            }} />
          </button>
        )}
      </div>
      {error && <div className="auth-error" style={{ display: 'block', marginTop: 12 }}>{error}</div>}

      <DialogShell
        open={confirming}
        onClose={() => setConfirming(false)}
        busy={saving}
        width={460}
        title="Turn on recruiter invitations?"
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn-secondary" onClick={() => setConfirming(false)} disabled={saving}>Cancel</button>
            <button type="button" className="btn-primary" onClick={() => save(true)} disabled={saving}>
              {saving ? 'Turning on…' : 'Turn on'}
            </button>
          </div>
        }
      >
        <p style={{ margin: 0, lineHeight: 1.6 }}>{OUTBOUND_CONSENT_TEXT}</p>
      </DialogShell>
    </>
  );
}

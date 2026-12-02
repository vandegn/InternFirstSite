'use client';

import { useState } from 'react';
import { sendAllowance, validateRecruitmentMethods, type RecruitmentMethods as Methods } from '@/lib/outbound-recruitment';

// Recruitment Methods on Post a Job and Posted Jobs → Edit. Two icon tabs, each
// with a short explanation and its own switch. Clicking a tab only opens its
// details; only the switch changes the setting.
//
// `inboundLocked`: direct applications were on when the listing was first
// saved, so they stay on. The database enforces the same rule
// (trg_guard_listing_recruitment_methods).

type Key = 'inbound' | 'outbound';

const ICONS: Record<Key, React.ReactNode> = {
  inbound: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  ),
  outbound: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4 20-7z" />
    </svg>
  ),
};

const TABS: { key: Key; title: string; blurb: string }[] = [
  { key: 'inbound', title: 'Inbound Recruitment', blurb: 'Students find it in the Job Portal and apply.' },
  { key: 'outbound', title: 'Outbound Recruitment', blurb: 'Send it to matched students yourself.' },
];

export default function RecruitmentMethods({
  value,
  onChange,
  inboundLocked = false,
}: {
  value: Methods;
  onChange: (next: Methods) => void;
  inboundLocked?: boolean;
}) {
  const [open, setOpen] = useState<Key>('inbound');
  const [warning, setWarning] = useState('');
  const allowance = sendAllowance();

  function toggle(key: Key) {
    if (key === 'inbound' && inboundLocked) return;
    const next = { ...value, [key]: !value[key] };
    const problem = validateRecruitmentMethods(next);
    if (problem) { setWarning(problem); return; }
    setWarning('');
    onChange(next);
  }

  const mode = value.inbound && value.outbound ? 'both' : value.outbound ? 'outbound' : 'inbound';

  return (
    <div className="form-group" style={{ marginTop: 8, paddingTop: 20, borderTop: '1px solid var(--border)' }}>
      <label id="recruitment-methods-label" style={{ fontSize: '1.05rem', fontWeight: 600 }}>Recruitment Methods</label>
      <div role="tablist" aria-labelledby="recruitment-methods-label" style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
        {TABS.map((t) => {
          const on = value[t.key];
          const selected = open === t.key;
          const locked = t.key === 'inbound' && inboundLocked;
          return (
            <div
              key={t.key}
              style={{
                flex: '1 1 220px', display: 'flex', alignItems: 'flex-start', gap: 12, padding: 14, borderRadius: 10,
                border: selected ? '2px solid var(--primary)' : '1.5px solid var(--border)',
                background: selected ? 'var(--primary-light)' : 'var(--bg)',
              }}
            >
              <button
                type="button"
                role="tab"
                id={`recruitment-tab-${t.key}`}
                aria-selected={selected}
                aria-controls="recruitment-methods-panel"
                onClick={() => setOpen(t.key)}
                style={{ flex: 1, display: 'flex', gap: 10, textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit' }}
              >
                <span style={{ color: on ? 'var(--primary)' : 'var(--text-secondary)', marginTop: 1 }}>{ICONS[t.key]}</span>
                <span>
                  <span style={{ display: 'block', fontWeight: 600, color: selected ? 'var(--primary)' : 'var(--text-primary)' }}>{t.title}</span>
                  <span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: 4 }}>{t.blurb}</span>
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`${t.title}${locked ? ' (locked on)' : ''}`}
                aria-disabled={locked}
                title={locked ? 'Direct applications were open when this listing was saved, so they stay on.' : undefined}
                onClick={() => toggle(t.key)}
                style={{
                  position: 'relative', width: 40, height: 22, borderRadius: 11, border: 'none', padding: 0, flexShrink: 0,
                  background: on ? 'var(--primary)' : 'var(--grey-light)', cursor: locked ? 'not-allowed' : 'pointer',
                  opacity: locked ? 0.6 : 1, transition: 'background 0.2s',
                }}
              >
                <span style={{
                  position: 'absolute', top: 2, left: on ? 20 : 2, width: 18, height: 18, borderRadius: '50%',
                  background: 'var(--surface)', boxShadow: '0 1px 3px rgba(0,0,0,0.15)', transition: 'left 0.2s',
                }} />
              </button>
            </div>
          );
        })}
      </div>

      {warning && <small role="alert" style={{ color: 'var(--danger-fg)', fontSize: '0.8rem', display: 'block', marginTop: 8 }}>{warning}</small>}

      <div
        id="recruitment-methods-panel"
        role="tabpanel"
        aria-labelledby={`recruitment-tab-${open}`}
        style={{ marginTop: 12, padding: 14, borderRadius: 10, background: 'var(--bg-light)', border: '1px solid var(--border)', fontSize: '0.85rem', lineHeight: 1.55, color: 'var(--text-secondary)' }}
      >
        {open === 'inbound' ? (
          <>
            <p style={{ margin: 0 }}>
              The published internship appears in the Job Portal and any student can apply.
              {inboundLocked
                ? ' Direct applications were open when this listing was saved, so they stay on.'
                : ' Once you save this listing with Inbound on, it stays on.'}
            </p>
            {!value.outbound && <p style={{ margin: '8px 0 0' }}>You can turn on Outbound later from Posted Jobs → Edit.</p>}
          </>
        ) : (
          <>
            <p style={{ margin: 0 }}>
              Pick matched students from the <strong>Outbound</strong> tab and send them this listing. Only students
              who turned on recruiter invitations and uploaded a résumé appear. Each one gets an &ldquo;Inbound
              Listing&rdquo; message and an email.
            </p>
            <p style={{ margin: '8px 0 0' }}>
              Each listing gets {allowance.total} sends, free during the pilot. A send is used only when it goes through.
            </p>
          </>
        )}
        <p style={{ margin: '10px 0 0', fontWeight: 600, color: 'var(--text)' }}>
          {mode === 'both' && 'Inbound and outbound: direct applications stay open, and the listing shows in Outbound once saved.'}
          {mode === 'inbound' && 'Inbound only: students find it in the Job Portal and apply.'}
          {mode === 'outbound' && 'Outbound only: the listing is hidden from the Job Portal. Only students you send it to can view it and apply.'}
        </p>
      </div>
    </div>
  );
}

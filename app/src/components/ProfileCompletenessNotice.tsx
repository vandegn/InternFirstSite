'use client';

import Link from 'next/link';
import type { CompletenessSectionKey, ProfileCompleteness } from '@/lib/profile-completeness';

// "Complete your profile for better matching" — shown on the student dashboard
// whenever the profile is short of 6 of 6 sections, with a link to each missing
// one. It has no close button on purpose: it goes away when the profile is
// complete and comes back if a section stops being complete. The numbers come
// from profileCompleteness(), the same function the match score uses.

const PROFILE = '/dashboard/student/profile';

// Where each section is filled in. The career survey opens in place.
const SECTION_HREF: Record<Exclude<CompletenessSectionKey, 'survey'>, string> = {
  basics: PROFILE,
  about: PROFILE,
  skills: `${PROFILE}#skills`,
  experience: `${PROFILE}#experience`,
  resume: `${PROFILE}#resumes`,
};

const linkStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'baseline',
  gap: 6,
  padding: '6px 12px',
  borderRadius: 8,
  border: '1px solid rgba(159, 198, 60, 0.45)',
  background: 'var(--card-bg, #fff)',
  color: 'var(--text)',
  fontSize: '0.8rem',
  fontWeight: 600,
  textDecoration: 'none',
  cursor: 'pointer',
  fontFamily: 'inherit',
  lineHeight: 1.3,
};

const hintStyle: React.CSSProperties = { fontWeight: 400, color: 'var(--text-secondary)', fontSize: '0.76rem' };

type Props = {
  /** Null while the profile is loading — nothing is shown until it's known. */
  completeness: ProfileCompleteness | null;
  onOpenSurvey: () => void;
};

export default function ProfileCompletenessNotice({ completeness, onOpenSurvey }: Props) {
  if (!completeness || completeness.isComplete) return null;
  const missing = completeness.sections.filter((s) => !s.complete);
  const percent = Math.round(completeness.value * 100);

  return (
    <section
      aria-labelledby="profile-completeness-heading"
      data-testid="profile-completeness-notice"
      style={{
        padding: '16px 20px',
        marginBottom: '24px',
        background: 'var(--accent-light, #eef5da)',
        border: '1px solid rgba(159, 198, 60, 0.25)',
        borderLeft: '4px solid var(--accent, #9FC63C)',
        borderRadius: '10px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <h2 id="profile-completeness-heading" style={{ fontSize: '0.92rem', fontWeight: 700, color: 'var(--text)', margin: 0 }}>
          Complete your profile for better matching
        </h2>
        <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
          {completeness.completeCount} of {completeness.total} sections complete
        </span>
      </div>

      <div
        role="progressbar"
        aria-label="Profile sections complete"
        aria-valuemin={0}
        aria-valuemax={completeness.total}
        aria-valuenow={completeness.completeCount}
        style={{ height: 6, borderRadius: 999, background: 'rgba(159, 198, 60, 0.25)', margin: '10px 0 12px', overflow: 'hidden' }}
      >
        <div style={{ width: `${percent}%`, height: '100%', background: 'var(--accent, #9FC63C)', borderRadius: 999 }} />
      </div>

      <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', margin: '0 0 8px' }}>
        A complete profile ranks higher with employers. Still to do:
      </p>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {missing.map((section) => (
          <li key={section.key}>
            {section.key === 'survey' ? (
              <button type="button" onClick={onOpenSurvey} style={linkStyle}>
                {section.label}
                <span style={hintStyle}>{section.requirement}</span>
              </button>
            ) : (
              <Link href={SECTION_HREF[section.key]} style={linkStyle}>
                {section.label}
                <span style={hintStyle}>{section.requirement}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

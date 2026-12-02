'use client';

import type { MatchFactorKey, MatchResult, SkillMatchRow } from '@/lib/matching';
import { MATCH_BAND_LABELS, matchBand, matchBandColors } from '@/lib/matching-settings';

// Why a candidate got the score they did: the reasons in one line, any flags,
// which of the posting's skills they show (and where on the profile each was
// found), and how many points each of the six factors added on top of the
// floor. Read from the breakdown saved with the application, so it always
// agrees with the score next to it.

const FACTOR_LABELS: Record<MatchFactorKey, string> = {
  skills: 'Skills',
  field: 'Field of study',
  completeness: 'Profile completeness',
  experience: 'Experience',
  logistics: 'Logistics',
  interest: 'Interest',
};

const FACTOR_ORDER: MatchFactorKey[] = ['skills', 'field', 'completeness', 'experience', 'logistics', 'interest'];

const muted: React.CSSProperties = { fontSize: '0.82rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.55 };
const chip: React.CSSProperties = {
  display: 'inline-block', fontSize: '0.72rem', fontWeight: 600, padding: '3px 9px', borderRadius: 999,
};

const SKILL_TONE = {
  direct: { bg: 'var(--chip-green-bg)', color: 'var(--chip-green-ink)', mark: '✓' },
  related: { bg: 'var(--chip-amber-bg)', color: 'var(--chip-amber-ink)', mark: '½' },
  none: { bg: 'var(--chip-neutral-bg, #f3f4f6)', color: 'var(--chip-neutral-ink)', mark: '–' },
} as const;

// "Accounting — Internal auditing, from internship"
function skillNote(row: SkillMatchRow): string {
  if (row.relation === 'none' || !row.matchedBy) return 'Not shown on the profile';
  const where = !row.source || row.source === 'listed'
    ? 'listed'
    : `from ${row.source}${row.sourceEntry ? ` (${row.sourceEntry})` : ''}`;
  if (row.relation === 'related') return `Related: ${row.matchedBy}, ${where}`;
  if (row.matchedBy !== row.skill) return `${row.matchedBy}, ${where}`;
  return where.charAt(0).toUpperCase() + where.slice(1);
}

const points = (n: number) => `+${n.toFixed(1)}`;

export function MatchScoreLine({ score, flags }: { score: number; flags?: MatchResult['flags'] }) {
  const tone = matchBandColors(score);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <span style={{ ...chip, fontSize: '0.9rem', padding: '4px 12px', background: tone.bg, color: tone.color }}>
        {score}%
      </span>
      <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>{MATCH_BAND_LABELS[matchBand(score)]}</span>
      {(flags ?? []).map((flag) => (
        <span
          key={flag.kind}
          data-testid={`match-flag-${flag.kind}`}
          style={{ ...chip, background: 'var(--bg-light)', color: 'var(--text)', border: '1px solid var(--border)' }}
        >
          {flag.label}
        </span>
      ))}
    </div>
  );
}

export default function MatchBreakdown({ score, breakdown }: { score: number; breakdown: MatchResult }) {
  return (
    <div data-testid="match-breakdown" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <MatchScoreLine score={score} flags={breakdown.flags} />

      <p style={{ ...muted, color: 'var(--text)' }}>{breakdown.summary.join(' · ')}</p>

      {breakdown.skills.rows.length > 0 && (
        <div>
          <p style={{ ...muted, marginBottom: 6 }}>
            <strong style={{ color: 'var(--text)' }}>
              {breakdown.skills.basedOn === 'text' ? 'Skills named in the posting' : 'Preferred skills'}
            </strong>
          </p>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
            {breakdown.skills.rows.map((row) => {
              const tone = SKILL_TONE[row.relation];
              return (
                <li key={row.skill} style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ ...chip, background: tone.bg, color: tone.color }}>
                    <span aria-hidden="true">{tone.mark} </span>{row.skill}
                  </span>
                  <span style={{ ...muted, fontSize: '0.78rem' }}>{skillNote(row)}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
        <caption style={{ ...muted, textAlign: 'left', marginBottom: 4 }}>
          <strong style={{ color: 'var(--text)' }}>How the score adds up</strong>
        </caption>
        <tbody>
          <tr style={{ borderTop: '1px solid var(--border)' }}>
            <th scope="row" style={{ textAlign: 'left', fontWeight: 600, padding: '6px 10px 6px 0', whiteSpace: 'nowrap' }}>Starting score</th>
            <td style={{ padding: '6px 10px', color: 'var(--text-secondary)' }}>Every applicant starts here</td>
            <td style={{ padding: '6px 0', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{breakdown.floor.toFixed(1)}</td>
          </tr>
          {FACTOR_ORDER.map((key) => {
            const factor = breakdown.factors[key];
            return (
              <tr key={key} style={{ borderTop: '1px solid var(--border)' }}>
                <th scope="row" style={{ textAlign: 'left', fontWeight: 600, padding: '6px 10px 6px 0', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                  {FACTOR_LABELS[key]}
                </th>
                <td style={{ padding: '6px 10px', color: 'var(--text-secondary)' }}>{factor.detail}</td>
                <td style={{ padding: '6px 0', textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                  {factor.value === null ? 'not scored' : points(factor.points)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

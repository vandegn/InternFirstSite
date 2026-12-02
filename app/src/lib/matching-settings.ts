// Every weight and threshold of the match score, in one place, so the score
// can be tuned without touching the scoring code (lib/matching.ts) or the
// completeness rules (lib/profile-completeness.ts).
//
//   MatchScore = round(floor + span x Fit)
//   Fit        = sum(weight x factor), over the factors the posting can be
//                judged on, divided by the sum of those weights
//
// Source: "Internship Matching Algorithm - Design Spec" (Nov 25, 2026).
// This file has no imports on purpose: list pages read the bands from it and
// shouldn't pull the skills catalog into their bundle.

export const MATCH_SETTINGS = {
  // Everyone starts at the floor; the six factors share the remaining span.
  floor: 20,
  span: 80,

  weights: {
    skills: 0.4,
    field: 0.18,
    completeness: 0.15,
    experience: 0.12,
    logistics: 0.1,
    interest: 0.05,
  },

  skills: {
    direct: 1, // same skill, a stronger version, or a tool that proves the broad skill
    related: 0.5, // substitute tool, same family, or the broad skill for a specific tool
    target: 0.8, // covering 80% of the posting's list earns full credit
    maxPostingSkills: 10,
    thinListMax: 2, // 1-2 posting skills -> "Based on N skills" label
    minScanLength: 3, // shorter names (C, R, Go) are never read out of prose
  },

  experience: {
    type: {
      internship: 1.0,
      job: 0.8,
      project: 0.6,
      leadership: 0.6, // a leadership role in an organization
      certification: 0.5,
      member: 0.3, // organization member
    },
    relatedness: { direct: 1.0, close: 0.7, unrelated: 0.2 },
    // The three best entries, each counting less than the one before.
    decay: [1, 0.5, 0.25],
    // Two title words are the same role word (Analyst / Analysis) when they
    // share a prefix at least this long, covering all but `roleWordSlack`
    // letters of the shorter word.
    roleWordMinPrefix: 5,
    roleWordSlack: 2,
  },

  field: {
    direct: 1.0,
    adjacent: 0.6,
    unrelated: 0.25,
    unmapped: 0.6, // major isn't in the table yet: a gap shouldn't count against the student
    missing: 0.25, // no major on the profile
    minorFactor: 0.8, // Field = max(major, 0.8 x minor)
  },

  logistics: {
    weights: { arrangement: 0.4, length: 0.3, location: 0.3 },
    rank: [1.0, 0.7, 0.4], // 1st, 2nd, 3rd choice in the survey
    unranked: 0.4, // survey answered, but the posting's option wasn't picked
    noSurvey: 0.5, // no stated preference isn't a mismatch
    noPreference: 1.0, // "No preference" on the survey: any arrangement suits
    location: {
      remote: 1.0,
      nearby: 1.0, // same city as the school (stand-in for "within about 50 miles")
      sameState: 0.6,
      farther: 0.3,
      unknown: 0.5, // the student has no school on file
    },
  },

  interest: {
    picked: 1.0, // the posting's industry is one the student picked
    majorDirect: 0.6, // not picked, but a Direct fit for their major
    pickedOthers: 0.3, // not picked, and they picked other industries
    unknown: 0.5, // no survey
  },

  completeness: {
    minBioLength: 100,
    minListedSkills: 5,
  },

  // Lowest score of each band; anything under `possible` is Weak.
  bands: { strong: 85, good: 70, possible: 50 },
} as const;

export type MatchBand = 'strong' | 'good' | 'possible' | 'weak';

export function matchBand(score: number): MatchBand {
  const { strong, good, possible } = MATCH_SETTINGS.bands;
  if (score >= strong) return 'strong';
  if (score >= good) return 'good';
  if (score >= possible) return 'possible';
  return 'weak';
}

export const MATCH_BAND_LABELS: Record<MatchBand, string> = {
  strong: 'Strong match',
  good: 'Good match',
  possible: 'Possible match',
  weak: 'Weak match',
};

// Pill colours: Strong and Good are green, Possible amber, Weak grey.
export function matchBandColors(score: number): { bg: string; color: string } {
  const band = matchBand(score);
  if (band === 'strong' || band === 'good') return { bg: 'var(--chip-green-bg)', color: 'var(--chip-green-ink)' };
  if (band === 'possible') return { bg: 'var(--chip-amber-bg)', color: 'var(--chip-amber-ink)' };
  return { bg: 'var(--chip-neutral-bg, #f3f4f6)', color: 'var(--chip-neutral-ink)' };
}

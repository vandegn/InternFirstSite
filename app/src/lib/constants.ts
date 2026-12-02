// The 25 user-facing industry classifications, from the taxonomy in
// context/industry-list.pdf. The backbone is NAICS 2022 / ISIC Rev. 5, with
// deliberate front-end splits where employers and students search differently
// from how a statistical agency classifies: Healthcare apart from Social
// Services & Nonprofit, Technology apart from Telecommunications and from
// Media, and Environmental Services as its own option.
//
// Order is the taxonomy's own, which runs roughly primary industry → goods →
// services rather than alphabetically. Keep it: it groups related choices
// next to each other in the dropdown.
export const INDUSTRIES = [
  'Agriculture, Forestry, Fishing & Aquaculture',
  'Energy, Mining & Utilities',
  'Environmental Services & Sustainability',
  'Construction & Building Services',
  'Manufacturing & Industrial Production',
  'Transportation, Logistics & Warehousing',
  'Automotive & Mobility',
  'Wholesale & Distribution',
  'Retail & E-commerce',
  'Healthcare',
  'Social Services & Nonprofit',
  'Pharmaceuticals, Biotechnology & Life Sciences',
  'Education & Training',
  'Government & Public Administration',
  'Aerospace, Defense & Public Safety',
  'Financial Services & Insurance',
  'Real Estate, Property & Facilities',
  'Legal',
  'Consulting, Professional & Business Services',
  'Technology, Software & IT Services',
  'Telecommunications & Network Infrastructure',
  'Media, Publishing & Entertainment',
  'Advertising, Marketing & Public Relations',
  'Hospitality, Travel & Tourism',
  'Consumer Services & Personal Services',
] as const;

export type Industry = (typeof INDUSTRIES)[number];

// Maps every industry value that existed before the taxonomy swap onto its
// closest replacement. Read by the data migration that rewrites existing
// listing rows, and kept here so the mapping is reviewable in one place
// alongside the list it targets.
//
// 'Engineering' and 'Other' have no clean single successor: engineering is a
// job category in the new taxonomy rather than an industry, and 'Other' was
// always a catch-all. Both land on Consulting, Professional & Business
// Services, which is where standalone engineering and multi-industry firms
// sit, and affected listings are worth an employer revisiting.
export const LEGACY_INDUSTRY_MAP: Record<string, Industry> = {
  'Technology': 'Technology, Software & IT Services',
  'Finance': 'Financial Services & Insurance',
  'Healthcare': 'Healthcare',
  'Marketing': 'Advertising, Marketing & Public Relations',
  'Legal': 'Legal',
  'Engineering': 'Consulting, Professional & Business Services',
  'Education': 'Education & Training',
  'Media': 'Media, Publishing & Entertainment',
  'Nonprofit': 'Social Services & Nonprofit',
  'Government': 'Government & Public Administration',
  'Retail': 'Retail & E-commerce',
  'Other': 'Consulting, Professional & Business Services',
};

// The career survey offers a broader, student-facing industry vocabulary than
// the values employers pick from above ("Finance & Banking" vs. "Finance").
// Anything a student selects has to be translated before it can be compared to
// a listing's `industry`, or it silently matches nothing.
//
// A survey pick can now map to several listing industries — "Engineering"
// legitimately spans manufacturing, construction and aerospace, and matching
// against only one of them would hide most of what the student asked for.
export const SURVEY_INDUSTRY_TO_LISTING: Record<string, Industry[]> = {
  'Technology': ['Technology, Software & IT Services', 'Telecommunications & Network Infrastructure'],
  'Finance & Banking': ['Financial Services & Insurance'],
  'Healthcare': ['Healthcare', 'Pharmaceuticals, Biotechnology & Life Sciences'],
  'Marketing & Advertising': ['Advertising, Marketing & Public Relations'],
  'Consulting': ['Consulting, Professional & Business Services'],
  'Media & Entertainment': ['Media, Publishing & Entertainment'],
  'Education': ['Education & Training'],
  'Government & Policy': ['Government & Public Administration', 'Aerospace, Defense & Public Safety'],
  'Engineering': [
    'Manufacturing & Industrial Production',
    'Construction & Building Services',
    'Aerospace, Defense & Public Safety',
  ],
  'Nonprofit & Social Impact': ['Social Services & Nonprofit'],
  'Real Estate': ['Real Estate, Property & Facilities'],
  'Energy & Sustainability': ['Energy, Mining & Utilities', 'Environmental Services & Sustainability'],
};

// Translate survey industry labels to listing industries, dropping unmapped
// picks and duplicates (two survey picks can share one listing industry).
export function surveyIndustriesToListingIndustries(industries: string[]): string[] {
  return [...new Set(industries.flatMap((i) => SURVEY_INDUSTRY_TO_LISTING[i] ?? []))];
}

export const DURATIONS = [
  'Summer',
  'Fall Semester',
  'Spring Semester',
  'Year-round',
  '1-3 months',
  '3-6 months',
  '6+ months',
] as const;

export type Duration = (typeof DURATIONS)[number];

// ============================================
// Listing customization
// ============================================

// Custom screening questions employers can attach to a listing.
export const QUESTION_TYPES = [
  { value: 'short_text', label: 'Short answer', hint: 'A sentence or two' },
  { value: 'long_text', label: 'Long answer', hint: 'A paragraph' },
  { value: 'single_select', label: 'Multiple choice', hint: 'Pick one option' },
  { value: 'multi_select', label: 'Checkboxes', hint: 'Pick any number of options' },
  { value: 'yes_no', label: 'Yes / No', hint: 'Can flag a disqualifying answer' },
  { value: 'file', label: 'File upload', hint: 'Portfolio, writing sample, etc.' },
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number]['value'];

// Question types whose answers come from an employer-defined option list.
export const OPTION_QUESTION_TYPES: QuestionType[] = ['single_select', 'multi_select'];

// Accent colors an employer can brand a listing with. Seeded from the brand
// palette, plus a custom hex input in the picker.
export const ACCENT_PRESETS = [
  '#1A2D49', // brand navy (--primary)
  '#9FC63C', // brand green (--accent)
  '#2563eb',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#0d9488',
] as const;

// ============================================
// Structured compensation
// ============================================
// Listings store both the structured comp_* columns and a derived display
// string in `compensation`. The string is what listing cards render and what
// getActiveListings' paid/unpaid filter matches against, so `unpaid` MUST keep
// producing exactly 'Unpaid'.

export const COMP_TYPES = [
  { value: 'hourly', label: 'Hourly', suffix: '/hr', unit: 'per hour' },
  { value: 'salary', label: 'Salary', suffix: '/yr', unit: 'per year' },
  { value: 'stipend', label: 'Stipend', suffix: ' stipend', unit: 'total' },
  { value: 'unpaid', label: 'Unpaid', suffix: '', unit: '' },
  { value: 'other', label: 'Other', suffix: '', unit: '' },
] as const;

export type CompType = (typeof COMP_TYPES)[number]['value'];

// Render cents as a whole-dollar amount, dropping trailing '.00' and adding
// thousands separators: 4500000 -> "$45,000", 1550 -> "$15.50".
function formatDollars(cents: number): string {
  const dollars = cents / 100;
  const hasCents = cents % 100 !== 0;
  return `$${dollars.toLocaleString('en-US', {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: hasCents ? 2 : 0,
  })}`;
}

export type CompensationInput = {
  comp_type?: CompType | null;
  comp_min_cents?: number | null;
  comp_max_cents?: number | null;
  comp_note?: string | null;
};

// Build the display string stored in internship_listings.compensation.
// Returns null when there's nothing to show, which reads as "not specified"
// everywhere the column is rendered.
export function formatCompensation(comp: CompensationInput): string | null {
  const { comp_type, comp_min_cents, comp_max_cents, comp_note } = comp;
  if (!comp_type) return null;

  if (comp_type === 'unpaid') return 'Unpaid';
  if (comp_type === 'other') return comp_note?.trim() || 'Other';

  const type = COMP_TYPES.find((t) => t.value === comp_type)!;
  const min = comp_min_cents ?? null;
  const max = comp_max_cents ?? null;

  let amount: string | null = null;
  if (min != null && max != null && max > min) {
    // Only repeat the '$' when the range crosses a formatting boundary.
    amount = `${formatDollars(min)}-${formatDollars(max).replace('$', '')}`;
  } else if (min != null) {
    amount = formatDollars(min);
  } else if (max != null) {
    amount = formatDollars(max);
  }

  if (!amount) {
    // Stipend with no figure is still meaningful on its own; hourly/salary is not.
    return comp_type === 'stipend' ? 'Stipend' : null;
  }

  const base = `${amount}${type.suffix}`;
  const note = comp_note?.trim();
  return note ? `${base}${COMP_NOTE_SEPARATOR}${note}` : base;
}

// formatCompensation joins the figure and the employer's free-text note into
// one stored string. Compact surfaces (the browse sidebar) only have room for
// the figure — a two-line note there wrecks the card — so they split it back
// apart and show a "more details" affordance instead.
export const COMP_NOTE_SEPARATOR = ' · ';

export function splitCompensation(compensation: string | null | undefined): {
  summary: string | null;
  note: string | null;
} {
  if (!compensation) return { summary: null, note: null };
  const idx = compensation.indexOf(COMP_NOTE_SEPARATOR);
  if (idx === -1) return { summary: compensation, note: null };
  return {
    summary: compensation.slice(0, idx),
    note: compensation.slice(idx + COMP_NOTE_SEPARATOR.length),
  };
}

// ============================================
// Posting duration
// ============================================
// How long a listing stays live once published, in days. Drives expires_at.
// Free for the pilot — the paid Pay-Per-Job / Pay-Per-Application tiers and
// their CPA benchmark tables live on the `payments-parked` branch and are not
// part of main while there is no billing.
export const POSTING_DURATIONS = [
  { days: 30, label: '30 days' },
  { days: 60, label: '60 days' },
  { days: 90, label: '90 days' },
] as const;

// Max number of skills a student can attach to their profile. Enforced in the
// UI, in addStudentSkill, and by an enforce_skill_limit DB trigger -- keep these
// in sync (see supabase/migrations/20260731_student_skill_limit.sql).
export const MAX_STUDENT_SKILLS = 10;

// Max preferred skills an employer can attach to a listing. Drawn from the same
// catalog students pick from, so the two sides are directly comparable. Also
// enforced by a check constraint on internship_listings.preferred_skills.
export const MAX_LISTING_SKILLS = 10;

// ============================================
// Pipeline stage presets
// ============================================
// The columns an employer can add to a listing's pipeline board, covering a
// full internship recruitment flow. Employers pick from this list rather than
// free-typing, so a candidate's status reads the same across every listing and
// `stageType` stays truthful — it buckets the column into the canonical
// category the dashboard stats, the student's status label, and the interview
// sync triggers all read (see supabase/migrations/2026-06-24-pipeline-stages.sql).
//
// This is the extension point: adding a row here adds a dropdown option, and
// nothing else needs to change. `stageType` must stay one of the six values
// the pipeline_stages check constraint allows, so "Hired" buckets as 'offered'
// — the last forward step of the flow — rather than inventing a seventh type.
// 'screening' (20261009) is what makes a column a Screening category for the
// interview scheduling flow; 'interviewing' makes it an Interview one.
// "Applied" and "Offered" already exist as locked anchors on every board, so
// presets matching a column that's already there are offered as disabled.
export const PIPELINE_STAGE_PRESETS = [
  { label: 'Application Received', stageType: 'applied',      colorBg: 'var(--chip-indigo-bg)',   colorText: 'var(--chip-indigo-ink)' },
  { label: 'Phone Screening',      stageType: 'screening',    colorBg: 'var(--chip-blue-bg)',     colorText: 'var(--chip-blue-ink)' },
  { label: 'Interview 1',          stageType: 'interviewing', colorBg: 'var(--chip-violet-bg)',   colorText: 'var(--chip-violet-ink)' },
  { label: 'Interview 2',          stageType: 'interviewing', colorBg: 'var(--chip-violet-bg)',   colorText: 'var(--chip-violet-ink)' },
  { label: 'Final Interview',      stageType: 'interviewing', colorBg: 'var(--chip-orange-bg)',   colorText: 'var(--chip-orange-ink)' },
  { label: 'Offered',              stageType: 'offered',      colorBg: 'var(--chip-green-bg)',    colorText: 'var(--chip-green-ink)' },
  { label: 'Hired',                stageType: 'offered',      colorBg: 'var(--chip-green-bg)',    colorText: 'var(--chip-green-ink)' },
  { label: 'Rejected',             stageType: 'rejected',     colorBg: 'var(--danger-bg-strong)', colorText: 'var(--danger-fg)' },
] as const;

export type PipelineStagePreset = (typeof PIPELINE_STAGE_PRESETS)[number];

// Shorthand so the ~115 rows below stay scannable — the taxonomy's labels are
// long by design, and spelling each one out turns this map into a wall.
const I = {
  AGRI: 'Agriculture, Forestry, Fishing & Aquaculture',
  ENERGY: 'Energy, Mining & Utilities',
  ENV: 'Environmental Services & Sustainability',
  CONSTR: 'Construction & Building Services',
  MFG: 'Manufacturing & Industrial Production',
  LOGISTICS: 'Transportation, Logistics & Warehousing',
  AUTO: 'Automotive & Mobility',
  WHOLESALE: 'Wholesale & Distribution',
  RETAIL: 'Retail & E-commerce',
  HEALTH: 'Healthcare',
  NONPROFIT: 'Social Services & Nonprofit',
  LIFESCI: 'Pharmaceuticals, Biotechnology & Life Sciences',
  EDU: 'Education & Training',
  GOV: 'Government & Public Administration',
  AERO: 'Aerospace, Defense & Public Safety',
  FIN: 'Financial Services & Insurance',
  REALESTATE: 'Real Estate, Property & Facilities',
  LEGAL: 'Legal',
  CONSULTING: 'Consulting, Professional & Business Services',
  TECH: 'Technology, Software & IT Services',
  TELECOM: 'Telecommunications & Network Infrastructure',
  MEDIA: 'Media, Publishing & Entertainment',
  MARKETING: 'Advertising, Marketing & Public Relations',
  HOSPITALITY: 'Hospitality, Travel & Tourism',
  CONSUMER: 'Consumer Services & Personal Services',
} satisfies Record<string, Industry>;

// Field-of-study fit (see lib/matching.ts, the "Field" factor). For each major:
//   direct   — the industries the degree points straight at (scores 1.0)
//   adjacent — neighbouring industries its graduates commonly land in (0.6)
// Anything else is Unrelated (0.25). A major that isn't listed here at all —
// including 'Undecided' and 'Other' — scores 0.6, because a gap in this table
// shouldn't count against the student.
//
// This is a hand-reviewed data table, not logic: edit a row to change how a
// major is treated. Industries are the 25 in INDUSTRIES above.
export type MajorIndustryFit = { direct: Industry[]; adjacent: Industry[] };

export const MAJOR_INDUSTRY_FIT: Record<string, MajorIndustryFit> = {
  'Accounting': { direct: [I.FIN, I.CONSULTING], adjacent: [I.GOV, I.REALESTATE] },
  'Actuarial Science': { direct: [I.FIN], adjacent: [I.CONSULTING, I.HEALTH] },
  'Advertising': { direct: [I.MARKETING], adjacent: [I.MEDIA, I.RETAIL] },
  'Aerospace Engineering': { direct: [I.AERO], adjacent: [I.MFG, I.AUTO, I.GOV] },
  'African American Studies': { direct: [I.NONPROFIT, I.EDU], adjacent: [I.GOV, I.MEDIA] },
  'Agricultural Science': { direct: [I.AGRI], adjacent: [I.ENV, I.GOV, I.LIFESCI] },
  'American Studies': { direct: [I.EDU], adjacent: [I.GOV, I.NONPROFIT, I.MEDIA] },
  'Animal Science': { direct: [I.AGRI], adjacent: [I.HEALTH, I.LIFESCI] },
  'Anthropology': { direct: [I.EDU, I.NONPROFIT], adjacent: [I.GOV, I.MEDIA] },
  'Applied Mathematics': { direct: [I.TECH, I.FIN], adjacent: [I.CONSULTING, I.AERO] },
  'Architecture': { direct: [I.CONSTR], adjacent: [I.REALESTATE, I.CONSULTING] },
  'Art History': { direct: [I.MEDIA, I.EDU], adjacent: [I.NONPROFIT, I.HOSPITALITY] },
  'Astronomy': { direct: [I.AERO], adjacent: [I.EDU, I.TECH] },
  'Biochemistry': { direct: [I.LIFESCI], adjacent: [I.HEALTH, I.ENV, I.MFG] },
  'Biomedical Engineering': { direct: [I.LIFESCI, I.HEALTH], adjacent: [I.MFG, I.TECH] },
  'Biology': { direct: [I.LIFESCI], adjacent: [I.HEALTH, I.ENV, I.EDU, I.AGRI] },
  'Business Administration': { direct: [I.CONSULTING], adjacent: [I.FIN, I.RETAIL, I.MARKETING, I.WHOLESALE, I.REALESTATE] },
  'Chemical Engineering': { direct: [I.MFG, I.ENERGY], adjacent: [I.LIFESCI, I.ENV] },
  'Chemistry': { direct: [I.LIFESCI, I.MFG], adjacent: [I.ENV, I.ENERGY] },
  'Civil Engineering': { direct: [I.CONSTR], adjacent: [I.GOV, I.CONSULTING, I.LOGISTICS, I.ENV] },
  'Classics': { direct: [I.EDU], adjacent: [I.MEDIA, I.LEGAL] },
  'Cognitive Science': { direct: [I.TECH], adjacent: [I.HEALTH, I.CONSULTING, I.EDU] },
  'Communications': { direct: [I.MARKETING, I.MEDIA], adjacent: [I.CONSULTING, I.NONPROFIT] },
  'Computer Engineering': { direct: [I.TECH], adjacent: [I.TELECOM, I.MFG, I.AERO] },
  'Computer Science': { direct: [I.TECH], adjacent: [I.TELECOM, I.FIN, I.CONSULTING] },
  'Construction Management': { direct: [I.CONSTR], adjacent: [I.REALESTATE] },
  'Criminal Justice': { direct: [I.AERO, I.GOV], adjacent: [I.LEGAL, I.NONPROFIT] },
  'Cybersecurity': { direct: [I.TECH], adjacent: [I.AERO, I.FIN, I.TELECOM, I.GOV] },
  'Dance': { direct: [I.MEDIA], adjacent: [I.EDU, I.HOSPITALITY] },
  'Data Science': { direct: [I.TECH], adjacent: [I.FIN, I.CONSULTING, I.HEALTH, I.MARKETING] },
  'Dentistry (Pre-Dental)': { direct: [I.HEALTH], adjacent: [I.LIFESCI] },
  'Early Childhood Education': { direct: [I.EDU], adjacent: [I.CONSUMER, I.NONPROFIT] },
  'Earth Science': { direct: [I.ENERGY, I.ENV], adjacent: [I.GOV, I.AGRI] },
  // The design spec's own example: Economics -> Finance is Adjacent.
  'Economics': { direct: [I.GOV], adjacent: [I.FIN, I.CONSULTING, I.REALESTATE, I.NONPROFIT] },
  'Education': { direct: [I.EDU], adjacent: [I.NONPROFIT, I.GOV] },
  'Electrical Engineering': { direct: [I.MFG, I.ENERGY], adjacent: [I.TELECOM, I.TECH, I.AERO, I.AUTO] },
  'Elementary Education': { direct: [I.EDU], adjacent: [I.NONPROFIT] },
  'English': { direct: [I.MEDIA, I.EDU], adjacent: [I.MARKETING, I.LEGAL] },
  'Entrepreneurship': { direct: [I.CONSULTING], adjacent: [I.TECH, I.RETAIL, I.FIN] },
  'Environmental Engineering': { direct: [I.ENV], adjacent: [I.ENERGY, I.CONSTR, I.GOV] },
  'Environmental Science': { direct: [I.ENV], adjacent: [I.GOV, I.NONPROFIT, I.ENERGY, I.AGRI] },
  'Exercise Science': { direct: [I.HEALTH], adjacent: [I.CONSUMER, I.EDU] },
  'Fashion Design': { direct: [I.RETAIL], adjacent: [I.MEDIA, I.MFG, I.MARKETING] },
  'Film Studies': { direct: [I.MEDIA], adjacent: [I.MARKETING] },
  'Finance': { direct: [I.FIN], adjacent: [I.CONSULTING, I.REALESTATE] },
  'Food Science': { direct: [I.AGRI, I.MFG], adjacent: [I.RETAIL, I.LIFESCI, I.HOSPITALITY] },
  'Foreign Languages': { direct: [I.EDU], adjacent: [I.GOV, I.HOSPITALITY, I.NONPROFIT] },
  'Forensic Science': { direct: [I.AERO], adjacent: [I.GOV, I.LEGAL, I.LIFESCI] },
  'Forestry': { direct: [I.AGRI, I.ENV], adjacent: [I.GOV] },
  'Gender Studies': { direct: [I.NONPROFIT], adjacent: [I.EDU, I.GOV] },
  'Genetics': { direct: [I.LIFESCI], adjacent: [I.HEALTH, I.AGRI] },
  'Geography': { direct: [I.GOV, I.ENV], adjacent: [I.EDU, I.REALESTATE, I.LOGISTICS] },
  'Geology': { direct: [I.ENERGY], adjacent: [I.ENV, I.GOV, I.CONSTR] },
  'Graphic Design': { direct: [I.MARKETING, I.MEDIA], adjacent: [I.TECH, I.RETAIL] },
  'Health Administration': { direct: [I.HEALTH], adjacent: [I.CONSULTING, I.GOV, I.FIN] },
  'Health Sciences': { direct: [I.HEALTH], adjacent: [I.LIFESCI, I.NONPROFIT] },
  'History': { direct: [I.EDU], adjacent: [I.GOV, I.NONPROFIT, I.LEGAL, I.MEDIA] },
  'Hospitality Management': { direct: [I.HOSPITALITY], adjacent: [I.CONSUMER, I.RETAIL] },
  'Human Resources': { direct: [I.CONSULTING], adjacent: [I.RETAIL, I.HEALTH, I.GOV] },
  'Industrial Engineering': { direct: [I.MFG, I.LOGISTICS], adjacent: [I.CONSULTING, I.AUTO, I.WHOLESALE] },
  'Information Systems': { direct: [I.TECH], adjacent: [I.FIN, I.CONSULTING, I.TELECOM] },
  'Information Technology': { direct: [I.TECH], adjacent: [I.TELECOM, I.CONSULTING] },
  'Interior Design': { direct: [I.REALESTATE, I.CONSTR], adjacent: [I.RETAIL, I.HOSPITALITY] },
  'International Business': { direct: [I.CONSULTING, I.WHOLESALE], adjacent: [I.FIN, I.LOGISTICS, I.GOV] },
  'International Relations': { direct: [I.GOV], adjacent: [I.NONPROFIT, I.CONSULTING, I.LEGAL] },
  'Journalism': { direct: [I.MEDIA], adjacent: [I.MARKETING] },
  'Kinesiology': { direct: [I.HEALTH], adjacent: [I.CONSUMER, I.EDU] },
  'Law (Pre-Law)': { direct: [I.LEGAL], adjacent: [I.GOV, I.CONSULTING] },
  'Liberal Arts': { direct: [I.EDU], adjacent: [I.NONPROFIT, I.MEDIA] },
  'Linguistics': { direct: [I.EDU], adjacent: [I.TECH, I.MEDIA] },
  'Management': { direct: [I.CONSULTING], adjacent: [I.RETAIL, I.FIN, I.HOSPITALITY, I.WHOLESALE] },
  'Marine Biology': { direct: [I.ENV, I.LIFESCI], adjacent: [I.AGRI, I.GOV] },
  'Marketing': { direct: [I.MARKETING], adjacent: [I.RETAIL, I.MEDIA, I.CONSULTING] },
  'Materials Science': { direct: [I.MFG], adjacent: [I.AERO, I.ENERGY, I.AUTO] },
  'Mathematics': { direct: [I.TECH, I.FIN], adjacent: [I.EDU, I.CONSULTING] },
  'Mechanical Engineering': { direct: [I.MFG, I.AUTO], adjacent: [I.AERO, I.ENERGY, I.CONSTR] },
  'Media Studies': { direct: [I.MEDIA], adjacent: [I.MARKETING] },
  'Medicine (Pre-Med)': { direct: [I.HEALTH], adjacent: [I.LIFESCI] },
  'Meteorology': { direct: [I.GOV, I.ENV], adjacent: [I.MEDIA, I.AERO] },
  'Microbiology': { direct: [I.LIFESCI], adjacent: [I.HEALTH, I.AGRI] },
  'Military Science': { direct: [I.AERO], adjacent: [I.GOV] },
  'Music': { direct: [I.MEDIA], adjacent: [I.EDU, I.HOSPITALITY] },
  'Music Education': { direct: [I.EDU], adjacent: [I.MEDIA] },
  'Neuroscience': { direct: [I.LIFESCI, I.HEALTH], adjacent: [I.TECH] },
  'Nuclear Engineering': { direct: [I.ENERGY], adjacent: [I.AERO, I.GOV, I.MFG] },
  'Nursing': { direct: [I.HEALTH], adjacent: [I.LIFESCI, I.NONPROFIT] },
  'Nutrition': { direct: [I.HEALTH], adjacent: [I.CONSUMER, I.AGRI, I.HOSPITALITY] },
  'Occupational Therapy': { direct: [I.HEALTH], adjacent: [I.NONPROFIT, I.EDU] },
  'Oceanography': { direct: [I.ENV], adjacent: [I.GOV, I.AGRI, I.ENERGY] },
  'Operations Management': { direct: [I.LOGISTICS, I.MFG], adjacent: [I.RETAIL, I.WHOLESALE, I.CONSULTING] },
  'Optometry (Pre-Optometry)': { direct: [I.HEALTH], adjacent: [I.RETAIL] },
  'Pharmacy (Pre-Pharmacy)': { direct: [I.LIFESCI, I.HEALTH], adjacent: [I.RETAIL] },
  'Philosophy': { direct: [I.EDU], adjacent: [I.LEGAL, I.NONPROFIT] },
  'Photography': { direct: [I.MEDIA], adjacent: [I.MARKETING] },
  'Physical Therapy': { direct: [I.HEALTH], adjacent: [I.CONSUMER] },
  'Physics': { direct: [I.AERO, I.TECH], adjacent: [I.ENERGY, I.MFG, I.EDU] },
  'Political Science': { direct: [I.GOV], adjacent: [I.LEGAL, I.NONPROFIT, I.CONSULTING] },
  'Psychology': { direct: [I.HEALTH, I.NONPROFIT], adjacent: [I.EDU, I.CONSULTING, I.MARKETING] },
  'Public Health': { direct: [I.HEALTH], adjacent: [I.GOV, I.NONPROFIT, I.LIFESCI] },
  'Public Policy': { direct: [I.GOV], adjacent: [I.NONPROFIT, I.CONSULTING, I.LEGAL] },
  'Public Relations': { direct: [I.MARKETING], adjacent: [I.MEDIA, I.NONPROFIT] },
  'Real Estate': { direct: [I.REALESTATE], adjacent: [I.FIN, I.CONSTR] },
  'Religious Studies': { direct: [I.NONPROFIT], adjacent: [I.EDU] },
  'Social Work': { direct: [I.NONPROFIT], adjacent: [I.HEALTH, I.GOV, I.EDU] },
  'Sociology': { direct: [I.NONPROFIT], adjacent: [I.GOV, I.EDU, I.MARKETING] },
  'Software Engineering': { direct: [I.TECH], adjacent: [I.TELECOM, I.FIN] },
  'Spanish': { direct: [I.EDU], adjacent: [I.GOV, I.NONPROFIT, I.HOSPITALITY] },
  'Special Education': { direct: [I.EDU], adjacent: [I.NONPROFIT, I.HEALTH] },
  'Speech Pathology': { direct: [I.HEALTH], adjacent: [I.EDU] },
  'Sports Management': { direct: [I.MEDIA, I.HOSPITALITY], adjacent: [I.MARKETING, I.CONSUMER] },
  'Statistics': { direct: [I.TECH, I.FIN], adjacent: [I.CONSULTING, I.HEALTH, I.GOV] },
  'Studio Art': { direct: [I.MEDIA], adjacent: [I.MARKETING, I.EDU] },
  'Supply Chain Management': { direct: [I.LOGISTICS, I.WHOLESALE], adjacent: [I.MFG, I.RETAIL] },
  'Theater': { direct: [I.MEDIA], adjacent: [I.EDU, I.HOSPITALITY] },
  'Urban Planning': { direct: [I.GOV], adjacent: [I.REALESTATE, I.CONSTR, I.ENV] },
  'Veterinary Science (Pre-Vet)': { direct: [I.HEALTH, I.AGRI], adjacent: [I.LIFESCI] },
  'Web Development': { direct: [I.TECH], adjacent: [I.MARKETING, I.MEDIA] },
  'Zoology': { direct: [I.LIFESCI, I.AGRI], adjacent: [I.EDU, I.ENV] },
};

// Industries that sit next to each other. Used for "closely related"
// experience (an entry in a neighbouring industry) — see lib/matching.ts.
// Listed once per pair; INDUSTRY_NEIGHBOURS below reads them both ways.
const INDUSTRY_NEIGHBOUR_PAIRS: [Industry, Industry][] = [
  [I.AGRI, I.ENV], [I.AGRI, I.LIFESCI],
  [I.ENERGY, I.ENV], [I.ENERGY, I.MFG], [I.ENERGY, I.CONSTR],
  [I.CONSTR, I.REALESTATE], [I.CONSTR, I.MFG],
  [I.MFG, I.AUTO], [I.MFG, I.AERO], [I.MFG, I.LOGISTICS], [I.MFG, I.WHOLESALE],
  [I.LOGISTICS, I.WHOLESALE], [I.LOGISTICS, I.RETAIL], [I.LOGISTICS, I.AUTO],
  [I.AUTO, I.AERO],
  [I.WHOLESALE, I.RETAIL],
  [I.RETAIL, I.CONSUMER], [I.RETAIL, I.MARKETING], [I.RETAIL, I.HOSPITALITY],
  [I.HEALTH, I.LIFESCI], [I.HEALTH, I.NONPROFIT],
  [I.NONPROFIT, I.EDU], [I.NONPROFIT, I.GOV],
  [I.EDU, I.GOV],
  [I.GOV, I.AERO], [I.GOV, I.LEGAL],
  [I.FIN, I.REALESTATE], [I.FIN, I.CONSULTING], [I.FIN, I.LEGAL],
  [I.LEGAL, I.CONSULTING],
  [I.CONSULTING, I.TECH], [I.CONSULTING, I.MARKETING],
  [I.TECH, I.TELECOM], [I.TECH, I.MEDIA],
  [I.TELECOM, I.MEDIA],
  [I.MEDIA, I.MARKETING],
  [I.HOSPITALITY, I.CONSUMER],
];

export const INDUSTRY_NEIGHBOURS: Record<string, Industry[]> = (() => {
  const out: Record<string, Industry[]> = {};
  for (const [a, b] of INDUSTRY_NEIGHBOUR_PAIRS) {
    (out[a] ??= []).push(b);
    (out[b] ??= []).push(a);
  }
  return out;
})();

// Words that name an industry when they appear in an experience title, a
// company or a club name ("Finance Club" names Financial Services). Matched
// as whole words/phrases with loose endings.
export const INDUSTRY_KEYWORDS: Record<Industry, string[]> = {
  [I.AGRI]: ['agriculture', 'agricultural', 'farm', 'farming', 'forestry', 'fishery', 'aquaculture', 'ranch'],
  [I.ENERGY]: ['energy', 'mining', 'utility', 'oil', 'solar', 'petroleum', 'renewable', 'nuclear'],
  [I.ENV]: ['environmental', 'sustainability', 'conservation', 'recycling', 'climate'],
  [I.CONSTR]: ['construction', 'contractor', 'builders', 'carpentry'],
  [I.MFG]: ['manufacturing', 'manufacturer', 'factory', 'industrial'],
  [I.LOGISTICS]: ['logistics', 'transportation', 'warehouse', 'warehousing', 'shipping', 'freight', 'trucking', 'supply chain'],
  [I.AUTO]: ['automotive', 'dealership', 'vehicle', 'motors', 'mobility'],
  [I.WHOLESALE]: ['wholesale', 'distribution', 'distributor'],
  [I.RETAIL]: ['retail', 'store', 'e-commerce', 'ecommerce', 'boutique'],
  [I.HEALTH]: ['healthcare', 'health', 'hospital', 'clinic', 'medical', 'nursing', 'dental', 'patient'],
  [I.NONPROFIT]: ['nonprofit', 'non-profit', 'charity', 'charitable', 'foundation', 'social services', 'ministry', 'outreach', 'shelter', 'food bank'],
  [I.LIFESCI]: ['pharmaceutical', 'pharma', 'biotech', 'biotechnology', 'laboratory', 'life sciences', 'genomics'],
  [I.EDU]: ['education', 'educational', 'tutoring', 'tutor', 'teaching', 'teacher', 'classroom', 'instructor'],
  [I.GOV]: ['government', 'federal', 'municipal', 'county', 'senate', 'congress', 'congressional', 'legislature', 'legislative', 'embassy', 'mayor'],
  [I.AERO]: ['aerospace', 'defense', 'aviation', 'military', 'army', 'navy', 'air force', 'police', 'public safety', 'rotc'],
  [I.FIN]: ['finance', 'financial', 'bank', 'banking', 'investment', 'insurance', 'wealth management', 'private equity', 'venture capital', 'credit union', 'fintech', 'brokerage', 'asset management', 'mortgage'],
  [I.REALESTATE]: ['real estate', 'realty', 'property', 'leasing', 'facilities'],
  [I.LEGAL]: ['legal', 'law', 'attorney', 'paralegal', 'court', 'litigation'],
  [I.CONSULTING]: ['consulting', 'consultant', 'consultancy', 'advisory', 'professional services'],
  [I.TECH]: ['technology', 'software', 'tech', 'information technology', 'saas', 'cybersecurity', 'computing'],
  [I.TELECOM]: ['telecommunications', 'telecom', 'wireless', 'broadband'],
  [I.MEDIA]: ['media', 'publishing', 'entertainment', 'newspaper', 'magazine', 'film', 'television', 'radio', 'broadcast', 'broadcasting', 'journalism', 'theater'],
  [I.MARKETING]: ['advertising', 'marketing', 'public relations', 'branding'],
  [I.HOSPITALITY]: ['hospitality', 'hotel', 'restaurant', 'travel', 'tourism', 'resort', 'catering'],
  [I.CONSUMER]: ['salon', 'fitness', 'gym', 'childcare', 'daycare', 'personal services', 'landscaping'],
};

// The flat "industries this major leads to" list, Direct first. Kept for
// callers that only need the set; lib/matching.ts reads MAJOR_INDUSTRY_FIT.
export const MAJOR_TO_INDUSTRIES: Record<string, string[]> = {
  ...Object.fromEntries(
    Object.entries(MAJOR_INDUSTRY_FIT).map(([major, fit]) => [major, [...fit.direct, ...fit.adjacent]])
  ),
  'Undecided': [],
  'Other': [],
};

export const SKILLS = [
  // Programming Languages
  'JavaScript', 'TypeScript', 'Python', 'Java', 'C++', 'C#', 'C', 'Go', 'Rust', 'Ruby',
  'PHP', 'Swift', 'Kotlin', 'R', 'MATLAB', 'SQL', 'Scala', 'Perl', 'Dart', 'Shell/Bash',
  // Web & Frameworks
  'React', 'Next.js', 'Angular', 'Vue.js', 'Node.js', 'Express.js', 'Django', 'Flask',
  'Spring Boot', '.NET', 'Ruby on Rails', 'Laravel', 'Svelte', 'Tailwind CSS',
  // Mobile
  'React Native', 'Flutter', 'iOS Development', 'Android Development',
  // Data & ML
  'Machine Learning', 'Data Analysis', 'Data Visualization', 'Pandas', 'NumPy',
  'TensorFlow', 'PyTorch', 'Scikit-learn', 'Tableau', 'Power BI', 'Excel (Advanced)',
  'Jupyter Notebooks', 'Natural Language Processing', 'Computer Vision',
  // Cloud & DevOps
  'AWS', 'Azure', 'Google Cloud', 'Docker', 'Kubernetes', 'CI/CD', 'Git',
  'Linux', 'Terraform', 'Jenkins',
  // Databases
  'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Firebase', 'Supabase', 'GraphQL',
  // Design
  'Figma', 'Adobe Photoshop', 'Adobe Illustrator', 'Adobe InDesign', 'Sketch',
  'UI/UX Design', 'Wireframing', 'Prototyping',
  // Business & Finance
  'Financial Modeling', 'Financial Analysis', 'Project Management', 'Market Research',
  'Business Development', 'Consulting', 'Accounting', 'Budgeting',
  'Strategic Planning', 'Sales',
  // Marketing
  'Digital Marketing', 'SEO/SEM', 'Social Media Marketing', 'Content Writing',
  'Google Analytics', 'Email Marketing', 'Copywriting',
  // Soft Skills
  'Public Speaking', 'Leadership', 'Teamwork', 'Problem Solving',
  'Written Communication', 'Critical Thinking', 'Time Management',
  'Adaptability', 'Conflict Resolution', 'Mentoring',
  // Other Technical
  'AutoCAD', 'SolidWorks', 'SPSS', 'Stata', 'LabVIEW', 'Revit',
  'GIS/ArcGIS', 'Blender', '3D Modeling', 'Video Editing',
  'Autodesk Inventor', 'SketchUp',
] as const;

export type Skill = (typeof SKILLS)[number];

export const MAJORS = [
  'Accounting',
  'Actuarial Science',
  'Advertising',
  'Aerospace Engineering',
  'African American Studies',
  'Agricultural Science',
  'American Studies',
  'Animal Science',
  'Anthropology',
  'Applied Mathematics',
  'Architecture',
  'Art History',
  'Astronomy',
  'Biochemistry',
  'Biomedical Engineering',
  'Biology',
  'Business Administration',
  'Chemical Engineering',
  'Chemistry',
  'Civil Engineering',
  'Classics',
  'Cognitive Science',
  'Communications',
  'Computer Engineering',
  'Computer Science',
  'Construction Management',
  'Criminal Justice',
  'Cybersecurity',
  'Dance',
  'Data Science',
  'Dentistry (Pre-Dental)',
  'Early Childhood Education',
  'Earth Science',
  'Economics',
  'Education',
  'Electrical Engineering',
  'Elementary Education',
  'English',
  'Entrepreneurship',
  'Environmental Engineering',
  'Environmental Science',
  'Exercise Science',
  'Fashion Design',
  'Film Studies',
  'Finance',
  'Food Science',
  'Foreign Languages',
  'Forensic Science',
  'Forestry',
  'Gender Studies',
  'Genetics',
  'Geography',
  'Geology',
  'Graphic Design',
  'Health Administration',
  'Health Sciences',
  'History',
  'Hospitality Management',
  'Human Resources',
  'Industrial Engineering',
  'Information Systems',
  'Information Technology',
  'Interior Design',
  'International Business',
  'International Relations',
  'Journalism',
  'Kinesiology',
  'Law (Pre-Law)',
  'Liberal Arts',
  'Linguistics',
  'Management',
  'Marine Biology',
  'Marketing',
  'Materials Science',
  'Mathematics',
  'Mechanical Engineering',
  'Media Studies',
  'Medicine (Pre-Med)',
  'Meteorology',
  'Microbiology',
  'Military Science',
  'Music',
  'Music Education',
  'Neuroscience',
  'Nuclear Engineering',
  'Nursing',
  'Nutrition',
  'Occupational Therapy',
  'Oceanography',
  'Operations Management',
  'Optometry (Pre-Optometry)',
  'Pharmacy (Pre-Pharmacy)',
  'Philosophy',
  'Photography',
  'Physical Therapy',
  'Physics',
  'Political Science',
  'Psychology',
  'Public Health',
  'Public Policy',
  'Public Relations',
  'Real Estate',
  'Religious Studies',
  'Social Work',
  'Sociology',
  'Software Engineering',
  'Spanish',
  'Special Education',
  'Speech Pathology',
  'Sports Management',
  'Statistics',
  'Studio Art',
  'Supply Chain Management',
  'Theater',
  'Urban Planning',
  'Veterinary Science (Pre-Vet)',
  'Web Development',
  'Zoology',
  'Undecided',
  'Other',
] as const;

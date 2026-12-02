// In-house applicant match scoring.
//
// Implements "Internship Matching Algorithm - Design Spec" (Nov 25, 2026):
//
//   MatchScore = round(20 + 80 x Fit)
//   Fit = 0.40 Skills + 0.18 Field + 0.15 Completeness
//       + 0.12 Experience + 0.10 Logistics + 0.05 Interest
//
// Each factor is graded 0..1. When the *posting* is missing a field, that
// factor (or that part of Logistics) drops out and the remaining weights are
// scaled up, so a student is never judged on the employer's blank. Missing
// student evidence (skills, experience) scores 0; a missing student preference
// (survey answers) scores 0.5.
//
// The score is stored on `applications.match_score` when a student applies,
// sorts the employer's applicant lists, and ranks students in the Outbound tab.
//
// Nothing here is tuned in code: the weights and thresholds are in
// matching-settings.ts, the skill relationships and word lists in
// matching-data.ts, and the major / industry tables in constants.ts.
//
// Equal-opportunity answers (ethnicity, race, gender, veteran status,
// disability) must never reach this module. The one exception is
// `requires_sponsorship`, and it only raises a flag — it never moves the score.

import SKILL_CATALOG from '../../public/skills.json';
import {
  INDUSTRIES,
  INDUSTRY_KEYWORDS,
  INDUSTRY_NEIGHBOURS,
  LEGACY_INDUSTRY_MAP,
  MAJOR_INDUSTRY_FIT,
  SKILLS,
  SURVEY_INDUSTRY_TO_LISTING,
} from './constants';
import {
  EVERYDAY_WORD_SKILLS,
  EXACT_FORM_SKILLS,
  GENERIC_TITLE_WORDS,
  LEADERSHIP_ROLE_WORDS,
  SCHOOL_CITIES,
  SKILL_ALIASES,
  SKILL_FAMILIES,
  SKILL_PARENTS,
  SKILL_SUBSTITUTES,
  SKILL_WRITTEN_FORMS,
  STRONGER_SKILLS,
  SURVEY_DURATION_TO_LISTING,
  US_STATE_CODES,
} from './matching-data';
import { MATCH_SETTINGS, matchBand, type MatchBand } from './matching-settings';
import { profileCompleteness, type ProfileCompleteness } from './profile-completeness';

// ============================================
// Inputs
// ============================================

export type MatchStudentInput = {
  major: string | null;
  bio: string | null;
  /** Every skill the student has stated: the Skills section plus career-survey skills. */
  skills: string[];
  experiences: {
    type: string; // 'internship' | 'work' | 'project'
    title: string;
    description: string | null;
    technologies: string | null; // comma-separated project tags
    organization?: string | null; // company name
  }[];
  survey: {
    industries: string[];
    // Ranked, strongest preference first. The singular fields are the legacy
    // shape and are treated as a one-element ranking when the arrays are absent.
    work_environments?: string[] | null;
    preferred_durations?: string[] | null;
    work_environment: string;
    preferred_duration: string;
  } | null;

  // ---- Everything below is optional so older callers keep compiling. A
  // ---- caller that leaves one out is scored as if the profile lacked it.
  /** Not on the profile yet; Field = max(major, 0.8 x minor) once it is. */
  minor?: string | null;
  graduation_year?: number | null;
  school_id?: number | null;
  school_name?: string | null;
  school_state?: string | null;
  /** Not on the profile yet; falls back to SCHOOL_CITIES[school_id]. */
  school_city?: string | null;
  /** The Skills section only (completeness counts these). Defaults to `skills`. */
  listed_skills?: string[] | null;
  certifications?: { name: string }[] | null;
  organizations?: { name: string; role: string | null; description: string | null }[] | null;
  has_resume?: boolean | null;
  /** The work-authorization answer. Used for the sponsorship flag only. */
  requires_sponsorship?: boolean | null;
};

export type MatchListingInput = {
  title: string;
  description: string | null; // Job Overview
  requirements: string | null; // Qualifications
  key_responsibilities: string | null;
  industry: string | null;
  is_remote: boolean | null;
  is_hybrid: boolean | null;
  duration: string | null;
  // Skills the employer explicitly picked (max 10). When present these are
  // authoritative and the prose is not scanned — an employer who names their
  // skills shouldn't be second-guessed by keyword spotting in the job blurb.
  preferred_skills?: string[] | null;
  city?: string | null;
  state?: string | null;
  location?: string | null; // "Raleigh, NC"
  /** Not on the posting form yet. Used for the sponsorship flag only. */
  can_sponsor_visas?: boolean | null;
};

// ============================================
// Result
// ============================================

export type MatchFactorKey = 'skills' | 'field' | 'completeness' | 'experience' | 'logistics' | 'interest';

export type MatchFactor = {
  /** 0..1, or null when the posting has nothing to judge this factor on. */
  value: number | null;
  /** The factor's share of Fit after dropped factors are scaled out. */
  weight: number;
  /** Points this factor adds on top of the floor. */
  points: number;
  /** One line an employer can read. */
  detail: string;
};

export type SkillSource =
  | 'listed' | 'internship' | 'job' | 'project' | 'project tag' | 'certification' | 'organization' | 'bio';

export type SkillRelation = 'direct' | 'related' | 'none';

export type SkillMatchRow = {
  /** The posting's skill. */
  skill: string;
  points: number;
  relation: SkillRelation;
  /** The student's best matching skill, if any. */
  matchedBy: string | null;
  /** Where on the profile that skill was found. */
  source: SkillSource | null;
  /** The entry it was found in, when it didn't come from the Skills section. */
  sourceEntry: string | null;
};

export type ExperienceKind = 'internship' | 'job' | 'project' | 'leadership' | 'certification' | 'member';
export type Relatedness = 'direct' | 'close' | 'unrelated';

export type ExperienceRow = {
  label: string;
  kind: ExperienceKind;
  relatedness: Relatedness;
  reason: string;
  value: number;
  /** True for the three entries the factor is built from. */
  counted: boolean;
};

export type MatchFlag = {
  kind: 'sponsorship' | 'preference' | 'thin_skills';
  label: string;
};

export type FieldLevel = 'direct' | 'adjacent' | 'unrelated' | 'unmapped' | 'missing';

export type MatchResult = {
  version: 2;
  total: number;
  band: MatchBand;
  fit: number;
  floor: number;
  factors: Record<MatchFactorKey, MatchFactor>;
  skills: {
    basedOn: 'preferred' | 'text' | 'none';
    count: number;
    points: number;
    rows: SkillMatchRow[];
  };
  experience: ExperienceRow[];
  field: { level: FieldLevel; major: string | null; viaMinor: boolean };
  completeness: ProfileCompleteness;
  flags: MatchFlag[];
  /** Short reasons, e.g. ["Skills 3/5", "Related internship", "Finance major ✓", "Hybrid (2nd choice)"]. */
  summary: string[];
};

// ============================================
// Text: tokens and loose word endings
// ============================================

const S = MATCH_SETTINGS;

// Keeps + # . inside a token so "C++", "C#", "Node.js" and ".NET" survive.
// Tokens keep the capitalisation they were written with.
function casedTokens(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.split(/[^A-Za-z0-9+#.]+/)) {
    const t = piece.replace(/\.+$/, '');
    if (t && t !== '.') out.push(t);
  }
  return out;
}

const rawTokens = (text: string) => casedTokens(text).map((t) => t.toLowerCase());

// Loose word endings: audit / audits / auditing / audited all reduce to
// "audit", budget / budgeting to "budget". Deliberately small — it only has
// to make a skill name and the way a student writes it agree.
function stem(word: string): string {
  if (word.length < 5 || /[^a-z]/.test(word)) return word;
  let w = word;
  if (w.endsWith('ies') && w.length > 5) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);

  const undouble = (x: string) => (/([b-df-hj-np-tv-z])\1$/.test(x) && !/(ss|ll)$/.test(x) ? x.slice(0, -1) : x);
  if (w.endsWith('ing') && w.length >= 7) w = undouble(w.slice(0, -3));
  else if (w.endsWith('ed') && w.length >= 6) w = undouble(w.slice(0, -2));
  if (w.endsWith('e') && w.length >= 5) w = w.slice(0, -1);
  return w;
}

type Tokens = { cased: string[]; raw: string[]; stems: string[] };

function tokenize(text: string | null | undefined): Tokens {
  const cased = casedTokens(text ?? '');
  const raw = cased.map((t) => t.toLowerCase());
  return { cased, raw, stems: raw.map(stem) };
}

function containsPhrase(tokens: Tokens, phraseStems: string[]): boolean {
  if (phraseStems.length === 0) return false;
  const { stems } = tokens;
  outer: for (let i = 0; i + phraseStems.length <= stems.length; i++) {
    for (let j = 0; j < phraseStems.length; j++) {
      if (stems[i + j] !== phraseStems[j]) continue outer;
    }
    return true;
  }
  return false;
}

// ============================================
// Skills: canonical names and relationships
// ============================================

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

type CatalogSkill = {
  canonical: string;
  key: string;
  raw: string[];
  stems: string[];
  /** Read out of text only in its exact written form (no loose endings). */
  exact: boolean;
  /** Set for a written form ("Excel"): must match with this capitalisation. */
  cased?: string[];
};

type SkillTables = {
  /** norm(any known name) -> the name as the master list spells it */
  display: Map<string, string>;
  /** norm(alias) -> canonical name */
  alias: Map<string, string>;
  /** child key -> parent keys */
  parents: Map<string, Set<string>>;
  /** stronger key -> the base keys it fully satisfies */
  stronger: Map<string, Set<string>>;
  substitutes: Map<string, Set<string>>;
  family: Map<string, string>;
  /** first stem -> skills whose name starts with it (for reading free text) */
  index: Map<string, CatalogSkill[]>;
};

let tables: SkillTables | null = null;

function buildTables(): SkillTables {
  const display = new Map<string, string>();
  const alias = new Map<string, string>();
  const remember = (name: string) => {
    if (!display.has(norm(name))) display.set(norm(name), name);
  };

  for (const name of SKILL_CATALOG as string[]) remember(name);
  for (const name of SKILLS) remember(name);
  for (const [canonical, others] of Object.entries(SKILL_ALIASES)) {
    remember(canonical);
    for (const other of others) {
      remember(other);
      alias.set(norm(other), canonical);
    }
  }

  const canonicalOf = (name: string) => alias.get(norm(name)) ?? display.get(norm(name)) ?? name.trim();
  const key = (name: string) => norm(canonicalOf(name));
  const add = (map: Map<string, Set<string>>, k: string, v: string) => {
    let set = map.get(k);
    if (!set) map.set(k, (set = new Set()));
    set.add(v);
  };

  const parents = new Map<string, Set<string>>();
  for (const [parent, children] of Object.entries(SKILL_PARENTS)) {
    for (const child of children) add(parents, key(child), key(parent));
  }
  const stronger = new Map<string, Set<string>>();
  for (const pair of STRONGER_SKILLS) add(stronger, key(pair.stronger), key(pair.satisfies));
  const substitutes = new Map<string, Set<string>>();
  for (const [setName, members] of Object.entries(SKILL_SUBSTITUTES)) {
    for (const member of members) add(substitutes, key(member), setName);
  }
  const family = new Map<string, string>();
  for (const [familyName, members] of Object.entries(SKILL_FAMILIES)) {
    for (const member of members) family.set(key(member), familyName);
  }

  const everyday = new Set(EVERYDAY_WORD_SKILLS.map(norm));
  const exactForm = new Set(EXACT_FORM_SKILLS.map(norm));
  const index = new Map<string, CatalogSkill[]>();
  for (const [normName, name] of display) {
    if (everyday.has(normName)) continue;
    if (name.length < S.skills.minScanLength && !/[^a-z0-9]/i.test(name)) continue;
    const { raw, stems } = tokenize(name);
    if (raw.length === 0) continue;
    const entry: CatalogSkill = {
      canonical: canonicalOf(name),
      key: key(name),
      raw,
      stems,
      exact: exactForm.has(normName),
    };
    const bucket = index.get(stems[0]);
    if (bucket) bucket.push(entry);
    else index.set(stems[0], [entry]);
  }
  // The way a skill is usually written in a sentence ("Excel").
  for (const [name, forms] of Object.entries(SKILL_WRITTEN_FORMS)) {
    for (const form of forms) {
      const { cased, raw, stems } = tokenize(form);
      if (raw.length === 0) continue;
      const entry: CatalogSkill = { canonical: canonicalOf(name), key: key(name), raw, stems, exact: true, cased };
      const bucket = index.get(stems[0]);
      if (bucket) bucket.push(entry);
      else index.set(stems[0], [entry]);
    }
  }

  return { display, alias, parents, stronger, substitutes, family, index };
}

function skillTables(): SkillTables {
  return (tables ??= buildTables());
}

/** The canonical name for a skill: aliases merged, master-list spelling. */
export function canonicalSkill(name: string): string {
  const t = skillTables();
  return t.alias.get(norm(name)) ?? t.display.get(norm(name)) ?? name.trim();
}

const skillKey = (name: string) => norm(canonicalSkill(name));

/** True when the name is on the master skills list (or is an alias of one). */
export function isKnownSkill(name: string): boolean {
  return skillTables().display.has(norm(name));
}

/**
 * How much a skill on the student's profile counts toward a skill the posting
 * asks for: 1 (direct), 1/2 (related) or 0. Direction matters — Tableau proves
 * Data Visualization, but Data Visualization is only related to Tableau.
 */
export function compareSkills(studentSkill: string, postingSkill: string): { points: number; relation: SkillRelation } {
  const t = skillTables();
  const s = skillKey(studentSkill);
  const p = skillKey(postingSkill);
  const direct = { points: S.skills.direct, relation: 'direct' as const };
  const related = { points: S.skills.related, relation: 'related' as const };

  if (s === p) return direct;
  if (t.stronger.get(s)?.has(p)) return direct; // a stronger version of what's asked
  if (t.parents.get(s)?.has(p)) return direct; // a specific tool that proves the broad skill
  if (t.stronger.get(p)?.has(s)) return related;
  if (t.parents.get(p)?.has(s)) return related; // the broad skill, when a specific tool is asked for
  const subsS = t.substitutes.get(s);
  const subsP = t.substitutes.get(p);
  if (subsS && subsP && [...subsS].some((x) => subsP.has(x))) return related;
  const family = t.family.get(s);
  if (family && family === t.family.get(p)) return related;
  return { points: 0, relation: 'none' };
}

/**
 * Master-list skills named in a piece of free text, as canonical names in the
 * order they first appear. Whole phrases only, loose word endings, and never
 * the names that are also everyday words.
 */
export function findSkillsInText(text: string | null | undefined): string[] {
  const { cased, raw, stems } = tokenize(text);
  if (raw.length === 0) return [];
  const { index } = skillTables();
  const seen = new Set<string>();
  const found: string[] = [];
  for (let i = 0; i < stems.length; i++) {
    const candidates = index.get(stems[i]);
    if (!candidates) continue;
    candidate: for (const c of candidates) {
      if (i + c.stems.length > stems.length || seen.has(c.key)) continue;
      const want = c.cased ?? (c.exact ? c.raw : c.stems);
      const have = c.cased ? cased : c.exact ? raw : stems;
      for (let j = 0; j < want.length; j++) {
        if (have[i + j] !== want[j]) continue candidate;
      }
      seen.add(c.key);
      found.push(c.canonical);
    }
  }
  return found;
}

// Project tags are skills the student typed on purpose, so a tag that is
// exactly a skill name counts even when that name is an everyday word ("Go").
function skillsFromTags(tags: string | null | undefined): string[] {
  if (!tags) return [];
  const found: string[] = [];
  for (const tag of tags.split(/[,;|\n]+/)) {
    if (tag.trim() && isKnownSkill(tag)) found.push(canonicalSkill(tag));
  }
  return [...found, ...findSkillsInText(tags)];
}

// ============================================
// The student's profile, read once
// ============================================

type Evidence = { skill: string; key: string; source: SkillSource; entry: string | null };

type ProfileEntry = {
  kind: ExperienceKind;
  label: string;
  /** Words checked against the posting title for a shared role word. */
  titleWords: string[];
  /** Title + company / club name, checked for industry names. */
  naming: Tokens;
  skills: Evidence[];
};

const EXPERIENCE_KIND: Record<string, ExperienceKind> = { internship: 'internship', work: 'job', project: 'project' };
const EXPERIENCE_SOURCE: Record<string, SkillSource> = { internship: 'internship', work: 'job', project: 'project' };

let genericTitleWords: Set<string> | null = null;
let leadershipPhrases: string[][] | null = null;

function roleWords(text: string | null | undefined): string[] {
  genericTitleWords ??= new Set(GENERIC_TITLE_WORDS);
  return rawTokens(text ?? '').filter(
    (w) => w.length >= S.experience.roleWordMinPrefix && /^[a-z]+$/.test(w) && !genericTitleWords!.has(w)
  );
}

function isLeadershipRole(role: string | null | undefined): boolean {
  if (!role?.trim()) return false;
  leadershipPhrases ??= LEADERSHIP_ROLE_WORDS.map((p) => tokenize(p).stems);
  const tokens = tokenize(role);
  return leadershipPhrases.some((p) => containsPhrase(tokens, p));
}

function readProfile(student: MatchStudentInput): { evidence: Evidence[]; entries: ProfileEntry[] } {
  const evidence: Evidence[] = [];
  const entries: ProfileEntry[] = [];
  const note = (skills: string[], source: SkillSource, entry: string | null): Evidence[] => {
    const rows = skills.map((skill) => ({ skill, key: norm(skill), source, entry }));
    evidence.push(...rows);
    return rows;
  };

  // Listed skills go first: on a tie, "listed" is the source shown.
  note(student.skills.filter((s) => s?.trim()).map(canonicalSkill), 'listed', null);

  for (const e of student.experiences) {
    const source = EXPERIENCE_SOURCE[e.type] ?? 'job';
    const fromText = note(findSkillsInText(`${e.title}. ${e.description ?? ''}`), source, e.title);
    const fromTags = note(skillsFromTags(e.technologies), 'project tag', e.title);
    entries.push({
      kind: EXPERIENCE_KIND[e.type] ?? 'job',
      label: e.title,
      titleWords: roleWords(e.title),
      naming: tokenize(`${e.title}. ${e.organization ?? ''}`),
      skills: [...fromText, ...fromTags],
    });
  }

  for (const c of student.certifications ?? []) {
    entries.push({
      kind: 'certification',
      label: c.name,
      titleWords: roleWords(c.name),
      naming: tokenize(c.name),
      skills: note(findSkillsInText(c.name), 'certification', c.name),
    });
  }

  for (const o of student.organizations ?? []) {
    const label = o.role?.trim() ? `${o.role.trim()}, ${o.name}` : o.name;
    entries.push({
      kind: isLeadershipRole(o.role) ? 'leadership' : 'member',
      label,
      titleWords: roleWords(`${o.role ?? ''} ${o.name}`),
      naming: tokenize(`${o.role ?? ''}. ${o.name}`),
      skills: note(findSkillsInText(`${o.role ?? ''}. ${o.description ?? ''}`), 'organization', label),
    });
  }

  note(findSkillsInText(student.bio), 'bio', null);
  return { evidence, entries };
}

// ============================================
// Factor: Skills (40%)
// ============================================

function postingSkills(listing: MatchListingInput): { skills: string[]; basedOn: 'preferred' | 'text' | 'none' } {
  const dedupe = (names: string[]) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of names) {
      const canonical = canonicalSkill(name);
      if (!canonical || seen.has(norm(canonical))) continue;
      seen.add(norm(canonical));
      out.push(canonical);
    }
    return out.slice(0, S.skills.maxPostingSkills);
  };

  const preferred = dedupe((listing.preferred_skills ?? []).filter((s) => s?.trim()));
  if (preferred.length > 0) return { skills: preferred, basedOn: 'preferred' };

  // No preferred skills: fall back to the master-list skills named in the
  // Qualifications, Job Overview and Key Responsibilities text.
  const fromText = dedupe(
    findSkillsInText([listing.requirements, listing.description, listing.key_responsibilities].filter(Boolean).join('. '))
  );
  return fromText.length > 0 ? { skills: fromText, basedOn: 'text' } : { skills: [], basedOn: 'none' };
}

function bestMatch(postingSkill: string, evidence: Evidence[]): SkillMatchRow {
  let best: SkillMatchRow = {
    skill: postingSkill, points: 0, relation: 'none', matchedBy: null, source: null, sourceEntry: null,
  };
  for (const e of evidence) {
    const { points, relation } = compareSkills(e.skill, postingSkill);
    if (points > best.points) {
      best = { skill: postingSkill, points, relation, matchedBy: e.skill, source: e.source, sourceEntry: e.entry };
      if (points >= S.skills.direct) break;
    }
  }
  return best;
}

const trimNumber = (n: number) => String(Math.round(n * 100) / 100);

// ============================================
// Factor: Experience (12%)
// ============================================

function sharedRoleWord(a: string[], b: string[]): [string, string] | null {
  const { roleWordMinPrefix: min, roleWordSlack: slack } = S.experience;
  for (const x of a) {
    for (const y of b) {
      let i = 0;
      while (i < x.length && i < y.length && x[i] === y[i]) i++;
      if (i >= min && i >= Math.min(x.length, y.length) - slack) return [x, y];
    }
  }
  return null;
}

let industryPhrases: Map<string, string[][]> | null = null;

function namesIndustry(tokens: Tokens, industry: string): boolean {
  if (!industryPhrases) {
    industryPhrases = new Map(
      Object.entries(INDUSTRY_KEYWORDS).map(([name, words]) => [name, words.map((w) => tokenize(w).stems)])
    );
  }
  return (industryPhrases.get(industry) ?? []).some((p) => containsPhrase(tokens, p));
}

function gradeEntry(
  entry: ProfileEntry,
  posting: { skills: string[]; titleWords: string[]; industry: string | null }
): { relatedness: Relatedness; reason: string } {
  let related: { skill: string; toward: string } | null = null;
  for (const e of entry.skills) {
    for (const wanted of posting.skills) {
      const { relation } = compareSkills(e.skill, wanted);
      if (relation === 'direct') return { relatedness: 'direct', reason: `Shows ${e.skill}` };
      if (relation === 'related' && !related) related = { skill: e.skill, toward: wanted };
    }
  }

  const role = sharedRoleWord(entry.titleWords, posting.titleWords);
  if (role) return { relatedness: 'direct', reason: `"${role[0]}" matches the posting's "${role[1]}"` };

  if (posting.industry && namesIndustry(entry.naming, posting.industry)) {
    return { relatedness: 'direct', reason: "Names the posting's industry" };
  }
  if (related) {
    return { relatedness: 'close', reason: `Shows ${related.skill}, related to ${related.toward}` };
  }
  if (posting.industry && (INDUSTRY_NEIGHBOURS[posting.industry] ?? []).some((n) => namesIndustry(entry.naming, n))) {
    return { relatedness: 'close', reason: 'In a neighbouring industry' };
  }
  return { relatedness: 'unrelated', reason: 'Unrelated, but shows work habits' };
}

const KIND_LABEL: Record<ExperienceKind, string> = {
  internship: 'internship',
  job: 'job',
  project: 'project',
  leadership: 'leadership role',
  certification: 'certification',
  member: 'organization',
};

// ============================================
// Factor: Field of study (18%)
// ============================================

let majorsByNorm: Map<string, string> | null = null;

function fieldLevelFor(subject: string | null | undefined, industry: string): FieldLevel {
  if (!subject?.trim()) return 'missing';
  majorsByNorm ??= new Map(Object.keys(MAJOR_INDUSTRY_FIT).map((m) => [norm(m), m]));
  const major = majorsByNorm.get(norm(subject));
  if (!major) return 'unmapped';
  const fit = MAJOR_INDUSTRY_FIT[major];
  if ((fit.direct as string[]).includes(industry)) return 'direct';
  if ((fit.adjacent as string[]).includes(industry)) return 'adjacent';
  return 'unrelated';
}

// A posting's industry in today's taxonomy, or null when it has none to judge.
function postingIndustry(listing: MatchListingInput): string | null {
  const raw = listing.industry?.trim();
  if (!raw) return null;
  if ((INDUSTRIES as readonly string[]).includes(raw)) return raw;
  if (raw === 'Other') return null; // the old catch-all says nothing about the field
  return LEGACY_INDUSTRY_MAP[raw] ?? raw;
}

// ============================================
// Factor: Logistics (10%)
// ============================================

type Arrangement = 'remote' | 'hybrid' | 'in_person';

const ARRANGEMENT_LABEL: Record<string, string> = { remote: 'Remote', hybrid: 'Hybrid', in_person: 'In person' };
const ORDINAL = ['1st', '2nd', '3rd'];
const ordinal = (rank: number) => ORDINAL[rank] ?? `${rank + 1}th`;

// Legacy rows (and any writer that only sends the scalar) become a
// one-element ranking.
function rankedPreferences(list: string[] | null | undefined, fallback: string | undefined): string[] {
  const ranked = (list ?? []).filter(Boolean);
  if (ranked.length > 0) return ranked;
  return fallback ? [fallback] : [];
}

const rankValue = (rank: number) => S.logistics.rank[Math.min(rank, S.logistics.rank.length - 1)];

// "North Carolina" and "nc" both become "NC".
function stateCode(state: string | null | undefined): string | null {
  const s = state?.trim();
  if (!s) return null;
  return US_STATE_CODES[s.toLowerCase()] ?? s.toUpperCase();
}

function listingPlace(listing: MatchListingInput): { city: string | null; state: string | null } {
  let city = listing.city?.trim() || null;
  let state = stateCode(listing.state);
  if ((!city || !state) && listing.location?.trim()) {
    // The canonical display string is "Raleigh, NC".
    const m = listing.location.trim().match(/^(.*?),\s*([A-Za-z]{2})\b/);
    if (m) {
      city ??= m[1].trim() || null;
      state ??= m[2].toUpperCase();
    }
  }
  return { city, state };
}

type LogisticsPart = { value: number; note: string };

function gradeLogistics(student: MatchStudentInput, listing: MatchListingInput) {
  const L = S.logistics;
  const survey = student.survey;

  // Arrangement — every posting has one.
  const arrangement: Arrangement = listing.is_remote ? 'remote' : listing.is_hybrid ? 'hybrid' : 'in_person';
  const arrangementLabel = ARRANGEMENT_LABEL[arrangement];
  const envPrefs = rankedPreferences(survey?.work_environments, survey?.work_environment);
  let arrangementPart: LogisticsPart;
  let preferenceFlag: string | null = null;
  if (envPrefs.length === 0) {
    arrangementPart = { value: L.noSurvey, note: `${arrangementLabel} (no survey)` };
  } else if (envPrefs.includes('no_preference')) {
    arrangementPart = { value: L.noPreference, note: `${arrangementLabel} (no preference)` };
  } else {
    const rank = envPrefs.indexOf(arrangement);
    if (rank === -1) {
      arrangementPart = { value: L.unranked, note: `${arrangementLabel} (not a stated preference)` };
    } else {
      arrangementPart = { value: rankValue(rank), note: `${arrangementLabel} (${ordinal(rank)} choice)` };
    }
    // Last choice: not picked at all, or ranked at the bottom step.
    if (rank === -1 || rank >= L.rank.length - 1) {
      preferenceFlag = `Prefers ${(ARRANGEMENT_LABEL[envPrefs[0]] ?? envPrefs[0]).toLowerCase()}`;
    }
  }

  // Length — drops out when the posting doesn't state one.
  let lengthPart: LogisticsPart | null = null;
  if (listing.duration?.trim()) {
    const durPrefs = rankedPreferences(survey?.preferred_durations, survey?.preferred_duration);
    const known = durPrefs.filter((p) => SURVEY_DURATION_TO_LISTING[p]);
    if (known.length === 0) {
      lengthPart = { value: L.noSurvey, note: `${listing.duration} (no survey)` };
    } else {
      const rank = durPrefs.findIndex((p) => SURVEY_DURATION_TO_LISTING[p]?.includes(listing.duration!));
      lengthPart = rank === -1
        ? { value: L.unranked, note: `${listing.duration} (not a stated preference)` }
        : { value: rankValue(rank), note: `${listing.duration} (${ordinal(rank)} choice)` };
    }
  }

  // Location — remote is always a fit; otherwise the school stands in for
  // where the student lives. Drops out when the posting has no location.
  let locationPart: LogisticsPart | null = null;
  if (arrangement === 'remote') {
    locationPart = { value: L.location.remote, note: 'Remote' };
  } else {
    const place = listingPlace(listing);
    if (place.state || place.city) {
      const schoolState = stateCode(student.school_state);
      const schoolCity = student.school_city?.trim()
        || (student.school_id != null ? SCHOOL_CITIES[student.school_id] : undefined)
        || null;
      const where = [place.city, place.state].filter(Boolean).join(', ');
      if (!schoolState) {
        locationPart = { value: L.location.unknown, note: `${where} (school unknown)` };
      } else if (place.state && schoolState !== place.state) {
        locationPart = { value: L.location.farther, note: `${where} (another state)` };
      } else if (schoolCity && place.city && norm(schoolCity) === norm(place.city)) {
        locationPart = { value: L.location.nearby, note: `${where} (near school)` };
      } else if (place.state) {
        locationPart = { value: L.location.sameState, note: `${where} (same state as school)` };
      } else {
        locationPart = { value: L.location.unknown, note: where };
      }
    }
  }

  const parts: [number, LogisticsPart | null][] = [
    [L.weights.arrangement, arrangementPart],
    [L.weights.length, lengthPart],
    [L.weights.location, locationPart],
  ];
  let used = 0;
  let sum = 0;
  for (const [weight, part] of parts) {
    if (!part) continue;
    used += weight;
    sum += weight * part.value;
  }
  return {
    value: used > 0 ? sum / used : null,
    detail: parts.flatMap(([, part]) => (part ? [part.note] : [])).join(' · '),
    headline: arrangementPart.note,
    preferenceFlag,
  };
}

// ============================================
// The score
// ============================================

function completenessOf(student: MatchStudentInput): ProfileCompleteness {
  return profileCompleteness({
    school_name: student.school_name,
    major: student.major,
    graduation_year: student.graduation_year,
    bio: student.bio,
    listedSkillCount: (student.listed_skills ?? student.skills).filter((s) => s?.trim()).length,
    experiences: student.experiences,
    hasResume: Boolean(student.has_resume),
    survey: student.survey,
  });
}

export function computeMatch(student: MatchStudentInput, listing: MatchListingInput): MatchResult {
  const { evidence, entries } = readProfile(student);
  const industry = postingIndustry(listing);
  const wanted = postingSkills(listing);

  // ---- Skills ----
  const skillRows = wanted.skills.map((skill) => bestMatch(skill, evidence));
  const skillPoints = skillRows.reduce((sum, r) => sum + r.points, 0);
  const skillsValue = wanted.skills.length === 0
    ? null
    : Math.min(1, skillPoints / (S.skills.target * wanted.skills.length));

  // ---- Experience ----
  const posting = { skills: wanted.skills, titleWords: roleWords(listing.title), industry };
  const experience: ExperienceRow[] = entries
    .map((entry) => {
      const { relatedness, reason } = gradeEntry(entry, posting);
      return {
        label: entry.label,
        kind: entry.kind,
        relatedness,
        reason,
        value: S.experience.type[entry.kind] * S.experience.relatedness[relatedness],
        counted: false,
      };
    })
    .sort((a, b) => b.value - a.value);
  let experienceValue = 0;
  S.experience.decay.forEach((share, i) => {
    if (!experience[i]) return;
    experience[i].counted = true;
    experienceValue += share * experience[i].value;
  });
  experienceValue = Math.min(1, experienceValue);

  // ---- Field ----
  let fieldLevel: FieldLevel = 'missing';
  let fieldValue: number | null = null;
  let viaMinor = false;
  if (industry) {
    fieldLevel = fieldLevelFor(student.major, industry);
    fieldValue = S.field[fieldLevel];
    if (student.minor?.trim()) {
      const minorValue = S.field.minorFactor * S.field[fieldLevelFor(student.minor, industry)];
      if (minorValue > fieldValue) {
        fieldValue = minorValue;
        viaMinor = true;
      }
    }
  }

  // ---- Completeness ----
  const completeness = completenessOf(student);

  // ---- Logistics ----
  const logistics = gradeLogistics(student, listing);

  // ---- Interest ----
  let interestValue: number | null = null;
  let interestDetail = 'The posting has no industry';
  if (industry) {
    const picked = (student.survey?.industries ?? []).flatMap((i) => SURVEY_INDUSTRY_TO_LISTING[i] ?? [i]) as string[];
    if (!student.survey) {
      interestValue = S.interest.unknown;
      interestDetail = 'No career survey yet';
    } else if (picked.includes(industry)) {
      interestValue = S.interest.picked;
      interestDetail = 'Picked this industry in the survey';
    } else if (fieldLevel === 'direct') {
      interestValue = S.interest.majorDirect;
      interestDetail = 'Not picked, but a direct fit for their major';
    } else if (picked.length > 0) {
      interestValue = S.interest.pickedOthers;
      interestDetail = 'Picked other industries';
    } else {
      interestValue = S.interest.unknown;
      interestDetail = 'No industries picked';
    }
  }

  // ---- Fit: drop what the posting can't be judged on, scale up the rest ----
  const values: Record<MatchFactorKey, number | null> = {
    skills: skillsValue,
    field: fieldValue,
    completeness: completeness.value,
    experience: experienceValue,
    logistics: logistics.value,
    interest: interestValue,
  };
  const keys = Object.keys(S.weights) as MatchFactorKey[];
  const usedWeight = keys.reduce((sum, k) => sum + (values[k] === null ? 0 : S.weights[k]), 0);
  const fit = usedWeight > 0
    ? keys.reduce((sum, k) => sum + (values[k] === null ? 0 : S.weights[k] * values[k]!), 0) / usedWeight
    : 0;
  // Round only at the end. The epsilon keeps 73.4999999 (float noise on a
  // true 73.5) from rounding down.
  const total = Math.min(100, Math.max(0, Math.round(S.floor + S.span * fit + 1e-9)));

  // ---- Explanations ----
  const majorName = student.major?.trim() || null;
  const fieldDetail: Record<FieldLevel, string> = {
    direct: `${majorName} major — a direct fit for ${industry}`,
    adjacent: `${majorName} major — an adjacent field`,
    unrelated: `${majorName} major — another field`,
    unmapped: `${majorName} major — not in the field table yet`,
    missing: 'No major on the profile',
  };
  const top = experience[0];
  const experienceDetail = !top
    ? 'No experience, certifications or organizations listed'
    : experience
      .filter((e) => e.counted)
      .map((e) => `${e.label} (${KIND_LABEL[e.kind]}, ${e.relatedness === 'close' ? 'closely related' : e.relatedness === 'direct' ? 'directly related' : 'unrelated'})`)
      .join(' · ');
  const missingSections = completeness.sections.filter((s) => !s.complete).map((s) => s.label);

  const details: Record<MatchFactorKey, string> = {
    skills: wanted.skills.length === 0
      ? 'The posting names no skills'
      : `${trimNumber(skillPoints)} of ${wanted.skills.length} skill points${wanted.basedOn === 'text' ? ' (skills read from the posting text)' : ''}`,
    field: industry ? (viaMinor ? `${fieldDetail[fieldLevel]}; ${student.minor} minor counts` : fieldDetail[fieldLevel]) : 'The posting has no industry',
    completeness: `${completeness.completeCount} of ${completeness.total} profile sections${missingSections.length ? ` (missing: ${missingSections.join(', ')})` : ''}`,
    experience: experienceDetail,
    logistics: logistics.detail,
    interest: interestDetail,
  };

  const factors = Object.fromEntries(
    keys.map((k) => {
      const value = values[k];
      const weight = value === null || usedWeight === 0 ? 0 : S.weights[k] / usedWeight;
      return [k, { value, weight, points: value === null ? 0 : S.span * weight * value, detail: details[k] }];
    })
  ) as Record<MatchFactorKey, MatchFactor>;

  const flags: MatchFlag[] = [];
  if (student.requires_sponsorship === true && listing.can_sponsor_visas === false) {
    flags.push({ kind: 'sponsorship', label: 'Needs sponsorship' });
  }
  if (logistics.preferenceFlag) flags.push({ kind: 'preference', label: logistics.preferenceFlag });
  if (wanted.skills.length > 0 && wanted.skills.length <= S.skills.thinListMax) {
    flags.push({ kind: 'thin_skills', label: `Based on ${wanted.skills.length} skill${wanted.skills.length === 1 ? '' : 's'}` });
  }

  const summary: string[] = [];
  if (wanted.skills.length > 0) summary.push(`Skills ${trimNumber(skillPoints)}/${wanted.skills.length}`);
  if (top) {
    summary.push(top.relatedness === 'unrelated' ? `Unrelated ${KIND_LABEL[top.kind]}` : `Related ${KIND_LABEL[top.kind]}`);
  } else {
    summary.push('No experience listed');
  }
  if (industry && majorName) {
    summary.push(
      fieldLevel === 'direct' ? `${majorName} major ✓`
        : fieldLevel === 'adjacent' ? `${majorName} major (adjacent field)`
          : fieldLevel === 'unrelated' ? `${majorName} major (other field)`
            : `${majorName} major`
    );
  }
  summary.push(logistics.headline);
  summary.push(`Profile ${completeness.completeCount}/${completeness.total}`);

  return {
    version: 2,
    total,
    band: matchBand(total),
    fit,
    floor: S.floor,
    factors,
    skills: { basedOn: wanted.basedOn, count: wanted.skills.length, points: skillPoints, rows: skillRows },
    experience,
    field: { level: fieldLevel, major: majorName, viaMinor },
    completeness,
    flags,
    summary,
  };
}

/** The 0-100 score stored on an application and used to rank candidates. */
export function computeMatchScore(student: MatchStudentInput, listing: MatchListingInput): number {
  return computeMatch(student, listing).total;
}

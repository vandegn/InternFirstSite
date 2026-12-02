import { trackProductEvent } from '@/lib/product-analytics-client';
import { type SupabaseClient } from '@supabase/supabase-js';
import { createBrowserClient } from '@supabase/ssr';
import type { MatchResult, MatchStudentInput } from '@/lib/matching';
import { profileCompleteness, type ProfileCompleteness } from '@/lib/profile-completeness';
import { MAX_STUDENT_SKILLS, surveyIndustriesToListingIndustries, type CompType, type QuestionType } from '@/lib/constants';
import { isFreeEmailProvider } from '@/lib/domain-signals';
import type { InterviewFormat } from '@/lib/interview-format';
import { archiveErrorMessage } from '@/lib/listing-archive';
import { ARTICLE_COLUMNS, type ContentArticle, type ContentAudience, type ContentTopic } from '@/lib/content-articles';
import {
  localToday,
  type AvailabilityRequest,
  type AvailabilitySlot,
  type MeetingType,
} from '@/lib/interview-availability';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase = supabaseUrl && supabaseAnonKey
  ? createBrowserClient(supabaseUrl, supabaseAnonKey)
  : (null as unknown as SupabaseClient);

// employers.icon_url arrives with migrations/20261023_company_icon.sql.
// PostgREST rejects any select that names a column the database doesn't have
// (42703), which would blank every job list on a database that hasn't been
// migrated yet — so the column list is settled by one probe per client and the
// icon is simply left out until the migration lands. Probed once, cached for
// the life of the client.
const employerIconProbes = new WeakMap<SupabaseClient, Promise<boolean>>();
export function employerHasIconColumn(client: SupabaseClient = supabase): Promise<boolean> {
  let probe = employerIconProbes.get(client);
  if (!probe) {
    probe = Promise.resolve()
      .then(() => client.from('employers').select('icon_url').limit(0))
      .then(({ error }) => !(error && error.code === '42703'))
      .catch(() => true);
    employerIconProbes.set(client, probe);
  }
  return probe;
}

// applications.match_breakdown arrives with migrations/20261201_match_breakdown.sql.
// Same idea as the icon probe above: until the column exists the breakdown is
// simply not written or read, so applying and reviewing keep working.
const matchBreakdownProbes = new WeakMap<SupabaseClient, Promise<boolean>>();
export function applicationsHaveMatchBreakdown(client: SupabaseClient = supabase): Promise<boolean> {
  let probe = matchBreakdownProbes.get(client);
  if (!probe) {
    probe = Promise.resolve()
      .then(() => client.from('applications').select('match_breakdown').limit(0))
      .then(({ error }) => !error)
      .catch(() => false);
    matchBreakdownProbes.set(client, probe);
  }
  return probe;
}

// PostgREST's TypeScript query parser only understands literal select
// strings; a computed one types as ParserError. The request is identical, so
// a select built from employerCardColumns() is passed through this to type as
// the plain wildcard — the untyped rows every caller already narrows itself.
export function cardSelect(query: string): '*' {
  return query as '*';
}

// The embedded `employers(...)` column list every job card reads: name, the
// full logo, and the square icon once its column exists, plus whatever the
// caller needs on top.
export async function employerCardColumns(client: SupabaseClient = supabase, extra: string[] = []): Promise<string> {
  const icon = await employerHasIconColumn(client);
  return ['company_name', 'logo_url', ...(icon ? ['icon_url'] : []), ...extra].join(', ');
}

// Defined in lib/routes.ts so middleware.ts can read it without importing this
// module (and its browser client). Re-exported here to keep call sites working.
export { DASHBOARD_ROUTES } from '@/lib/routes';

export async function getProfile(userId: string) {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('user_id', userId)
    .single();
  if (error) return null;
  return data;
}

export type RoleData = {
  major?: string;
  graduationYear?: string;
  // Picked from the approved-school list at signup. Stored as strings because
  // user_metadata round-trips everything through JSON as text.
  schoolId?: string;
  schoolName?: string;
  schoolState?: string;
  companyName?: string;
  website?: string;
  companyDescription?: string;
  logoUrl?: string;
};

export async function createProfileAndRoleData(
  client: SupabaseClient,
  userId: string,
  opts: {
    role: string;
    fullName: string;
    email: string;
    phone?: string;
    avatarUrl?: string;
    roleData: RoleData;
  }
) {
  const { role, fullName, email, phone, avatarUrl, roleData } = opts;

  if (role === 'student' && !isEduEmail(email)) {
    throw new Error('Student accounts require a .edu email address.');
  }

  if (role === 'employer' && isFreeEmailProvider(email)) {
    throw new Error(EMPLOYER_EMAIL_ERROR);
  }

  const { error: profileError } = await client.from('profiles').insert({
    user_id: userId,
    role,
    full_name: fullName,
    email,
    phone: phone || null,
    avatar_url: avatarUrl || null,
  });
  if (profileError) throw profileError;

  if (role === 'student') {
    const { error } = await client.from('students').insert({
      user_id: userId,
      major: roleData.major || null,
      graduation_year: roleData.graduationYear
        ? parseInt(roleData.graduationYear)
        : null,
      school_id: roleData.schoolId ? parseInt(roleData.schoolId) : null,
      school_name: roleData.schoolName || null,
      school_state: roleData.schoolState || null,
    });
    if (error) throw error;
  } else if (role === 'employer') {
    const { error } = await client.from('employers').insert({
      user_id: userId,
      company_name: roleData.companyName!,
      website: roleData.website || null,
      description: roleData.companyDescription || null,
      logo_url: roleData.logoUrl || null,
    });
    if (error) throw error;
  }
}

// Ensures a profile + role row exists for an authenticated user, rebuilding
// them from the user_metadata captured at signup. The profile is normally
// created by /auth/callback when the confirmation link is clicked, but some
// accounts never hit that route (e.g. the email got confirmed via a
// password-recovery link instead) — for those, this self-heals on next login.
// Returns 'created' if this call made the profile (i.e. signup just completed),
// 'existing' if one was already there, or null if metadata has no role to
// rebuild from. Throws if creation fails.
export async function ensureProfileFromMetadata(
  client: SupabaseClient,
  user: { id: string; email?: string; user_metadata?: Record<string, string> }
): Promise<'created' | 'existing' | null> {
  const metadata = user.user_metadata ?? {};
  const role = metadata.role;
  if (!role) return null;

  const { data: existing } = await client
    .from('profiles')
    .select('id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (existing) return 'existing';

  const roleData: RoleData = {};
  if (role === 'student') {
    roleData.major = metadata.major;
    roleData.graduationYear = metadata.graduationYear;
    roleData.schoolId = metadata.schoolId;
    roleData.schoolName = metadata.schoolName;
    roleData.schoolState = metadata.schoolState;
  } else if (role === 'employer') {
    roleData.companyName = metadata.companyName;
    roleData.website = metadata.website;
    roleData.companyDescription = metadata.companyDescription;
  }

  await createProfileAndRoleData(client, user.id, {
    role,
    fullName: metadata.fullName || '',
    email: user.email || '',
    phone: metadata.phone,
    roleData,
  });
  return 'created';
}

// Students without a .edu address whom the team has approved by hand (e.g.
// schools abroad). Lowercase. Every student email check (register, login,
// profile creation) goes through isEduEmail, so adding a row here is the whole
// exception.
export const STUDENT_EMAIL_EXCEPTIONS: readonly string[] = [
  'r0994833@student.kuleuven.be',
  'thibaut@insightconsulting.be',
];

export function isEduEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return normalized.endsWith('.edu') || STUDENT_EMAIL_EXCEPTIONS.includes(normalized);
}

// Shown at signup and re-thrown server-side by createProfileAndRoleData, so the
// two paths can never disagree about the wording.
export const EMPLOYER_EMAIL_ERROR =
  'Please use your company email address. Personal and temporary email providers ' +
  'cannot be used for employer accounts.';

// ---- Employer Verification ----

export type VerificationStatus = 'pending' | 'needs_info' | 'approved' | 'rejected';

export const VERIFICATION_LABELS: Record<VerificationStatus, string> = {
  pending: 'Pending Review',
  needs_info: 'More Info Needed',
  approved: 'Verified',
  rejected: 'Not Approved',
};

// Fires the automated domain checks and stores them on the employer row.
// Non-blocking by design: signup must not fail because RDAP is slow or down —
// a missing signal just means the reviewer checks that one by hand.
export async function refreshVerificationSignals(employerId?: string) {
  try {
    const res = await fetch('/api/employer/verification-signals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(employerId ? { employerId } : {}),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// Admin review queue. Non-admins get an empty result via RLS rather than an error.
export async function getEmployersForReview() {
  const { data, error } = await supabase
    .from('employers')
    .select(`
      id, company_name, website, description, logo_url, created_at,
      verification_status, verification_note, reviewed_at,
      email_domain, website_domain, domain_match, free_email_provider,
      domain_registered_at, domain_age_days, signals_checked_at, signals_error,
      profile:profiles!employers_user_id_fkey(full_name, email),
      listings:internship_listings(count)
    `)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[getEmployersForReview] Error:', error.message);
    return [];
  }
  return data ?? [];
}

export async function setEmployerVerification(
  employerId: string,
  status: VerificationStatus,
  note: string | null,
) {
  const { data: { user } } = await supabase.auth.getUser();

  const { data, error } = await supabase
    .from('employers')
    .update({
      verification_status: status,
      verification_note: note?.trim() ? note.trim() : null,
      reviewed_at: new Date().toISOString(),
      reviewed_by: user?.id ?? null,
    })
    .eq('id', employerId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

// Applicant count that deliberately survives the verification gate, so a
// pending employer sees "3 applicants waiting" instead of an empty page.
// Backed by a security-definer function scoped to the caller's own listings.
export async function getPendingApplicantCount(): Promise<number> {
  const { data, error } = await supabase.rpc('employer_pending_applicant_count');
  if (error) {
    console.error('[getPendingApplicantCount] Error:', error.message);
    return 0;
  }
  return (data as number) ?? 0;
}

// ---- Employer team membership ----
// Multi-user employer accounts: employer_members links users to a company
// with a role bundle (master_admin, recruiting_lead, recruiter,
// hiring_manager, interviewer, approver). See lib/employer-team.ts and
// supabase/migrations/20260803_employer_team.sql.

export type EmployerMembership = {
  memberId: string;
  employerId: string;
  role: string;
};

export async function getMyEmployerMembership(userId: string): Promise<EmployerMembership | null> {
  const { data } = await supabase
    .from('employer_members')
    .select('id, employer_id, role')
    .eq('user_id', userId)
    .eq('status', 'active')
    .maybeSingle();
  if (!data) return null;
  return { memberId: data.id, employerId: data.employer_id, role: data.role };
}

// Resolves "the employer this user acts for": active team membership first,
// with the original ownership lookup kept as a fallback for a database the
// team migration hasn't reached yet. The returned row carries member_role so
// pages can tailor what each role bundle sees.
export async function getEmployerByUserId(userId: string) {
  const membership = await getMyEmployerMembership(userId);
  if (membership) {
    const { data } = await supabase
      .from('employers')
      .select('*')
      .eq('id', membership.employerId)
      .maybeSingle();
    if (data) return { ...data, member_role: membership.role };
  }

  const { data, error } = await supabase
    .from('employers')
    .select('*')
    .eq('user_id', userId)
    .single();
  if (error || !data) return null;
  return { ...data, member_role: data.user_id === userId ? 'master_admin' : null };
}

export async function uploadImage(bucket: string, path: string, file: File) {
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, file, { upsert: true });
  if (error) throw error;

  const { data } = supabase.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}

export async function updateEmployer(employerId: string, fields: {
  company_name?: string;
  website?: string;
  logo_url?: string;
  // Square job-card mark. null clears it (the cards fall back to the initial).
  icon_url?: string | null;
  description?: string;
}) {
  const { data, error } = await supabase
    .from('employers')
    .update(fields)
    .eq('id', employerId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function createListing(listing: {
  analytics_flow_id?: string;
  employer_id: string;
  title: string;
  description: string;
  location?: string;
  // Structured parts from the location picker; `location` stays the display string.
  city?: string | null;
  state?: string | null;
  lat?: number | null;
  lng?: number | null;
  is_remote?: boolean;
  is_hybrid?: boolean;
  compensation?: string;
  requirements?: string;
  key_responsibilities?: string;
  industry: string;
  application_deadline?: string;
  duration?: string;
  // Customization — `compensation` above is the display string derived from
  // these by formatCompensation(); keep writing both.
  comp_type?: CompType | null;
  comp_min_cents?: number | null;
  comp_max_cents?: number | null;
  comp_note?: string | null;
  role_tags?: string[];
  banner_url?: string | null;
  accent_color?: string | null;
  // Render order of the three core sections, and the employer's explicit skill
  // picks (max 10) that match scoring prefers over scraping the prose.
  section_order?: string[];
  preferred_skills?: string[];
  expires_at?: string;
  status?: string;
  // Set only on status='scheduled'. publish_due_listings (pg_cron, every 15
  // min) flips the listing to active once this passes.
  publish_at?: string | null;
  // Recruitment methods (20261201_outbound_recruitment.sql). Saving with
  // inbound on locks it on; at least one must be on.
  inbound_enabled?: boolean;
  outbound_enabled?: boolean;
  // Billing columns (pricing_model, applicant_quota, cpa_cents,
  // payment_status) still exist on the table but are never written during the
  // pilot — every posting is free. Leaving pricing_model null is the existing
  // "organic" free tier, so restoring paid plans from `payments-parked` needs
  // no schema change.
}) {
  const { data, error } = await supabase
    .from('internship_listings')
    .insert(listing)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Custom application questions live in the "Listing Customization" section
// below — see getListingQuestions / replaceListingQuestions. An earlier
// plain-text implementation (setListingQuestions) was superseded by the typed
// version and removed in the merge of feature/customizable-job-postings.

export async function getEmployerListings(employerId: string, page = 1, pageSize = 10) {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data, error, count } = await supabase
    .from('internship_listings')
    .select('*', { count: 'exact' })
    .eq('employer_id', employerId)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) return { data: [], totalCount: 0 };
  return { data: data ?? [], totalCount: count ?? 0 };
}

// Listing counts across *every* listing, not just the page currently rendered.
// The employer dashboard used to derive "Active Listings" from the paginated
// result, so an employer with more than one page of postings saw a number that
// only described page 1.
export async function getEmployerListingCounts(employerId: string) {
  const [{ count: total }, { count: active }] = await Promise.all([
    supabase
      .from('internship_listings')
      .select('id', { count: 'exact', head: true })
      .eq('employer_id', employerId),
    supabase
      .from('internship_listings')
      .select('id', { count: 'exact', head: true })
      .eq('employer_id', employerId)
      .eq('status', 'active'),
  ]);
  return { total: total ?? 0, active: active ?? 0 };
}

export type ActiveListingsFilters = {
  industry?: string;
  search?: string;
  location?: string;
  paid?: 'all' | 'paid' | 'unpaid';
  mode?: 'all' | 'remote' | 'hybrid' | 'in-person';
  duration?: string;
  // Restrict to these listing ids — used by the "Saved" filter, which passes
  // the student's bookmarks so every other filter still applies on top.
  onlyIds?: string[];
};

// Local "today" as YYYY-MM-DD, for comparing against the date-typed
// application_deadline column. A listing is considered expired the day
// after its deadline, so it stays visible through the deadline date itself.
function todayDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Filter out listings whose application deadline has passed. Listings with no
// deadline (null) never expire and always pass.
function excludeExpired<T extends { or: (f: string) => T }>(query: T): T {
  return query.or(`application_deadline.is.null,application_deadline.gte.${todayDateStr()}`);
}

export async function getActiveListings(
  page = 1,
  pageSize = 10,
  filters: ActiveListingsFilters = {}
) {
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  // An empty allow-list means "nothing matches" — short-circuit rather than
  // send `in.()`, which PostgREST rejects.
  if (filters.onlyIds && filters.onlyIds.length === 0) {
    return { data: [], totalCount: 0 };
  }

  let query = supabase
    .from('internship_listings')
    .select(cardSelect(`*, employers(${await employerCardColumns()})`), { count: 'exact' })
    .eq('status', 'active');
  query = excludeExpired(query);

  if (filters.onlyIds) {
    query = query.in('id', filters.onlyIds);
  }

  if (filters.industry) {
    query = query.eq('industry', filters.industry);
  }

  if (filters.duration) {
    query = query.eq('duration', filters.duration);
  }

  if (filters.location && filters.location.trim()) {
    query = query.ilike('location', `%${filters.location.trim()}%`);
  }

  if (filters.search && filters.search.trim()) {
    // PostgREST .or() uses commas/parens/periods/quotes as separators — strip them.
    const q = filters.search.trim().replace(/[,()."*]/g, ' ');
    query = query.or(
      `title.ilike.%${q}%,description.ilike.%${q}%,requirements.ilike.%${q}%`
    );
  }

  if (filters.paid === 'paid') {
    // Paid = compensation set and not "Unpaid"
    query = query.not('compensation', 'is', null).neq('compensation', 'Unpaid');
  } else if (filters.paid === 'unpaid') {
    query = query.or('compensation.is.null,compensation.eq.Unpaid');
  }

  if (filters.mode === 'remote') {
    query = query.eq('is_remote', true);
  } else if (filters.mode === 'hybrid') {
    query = query.eq('is_hybrid', true);
  } else if (filters.mode === 'in-person') {
    query = query.eq('is_remote', false).eq('is_hybrid', false);
  }

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) return { data: [], totalCount: 0 };
  return { data: data ?? [], totalCount: count ?? 0 };
}

// ---- Saved (bookmarked) listings ----
//
// Private to the student — see migrations/20260802_saved_listings.sql. Saving
// never creates an application, so students can track roles without applying.

// Only bookmarks that still point at a listing the student could open: active,
// not past its deadline, and visible under RLS (approved employer). A saved
// posting that has since closed or expired stays in saved_listings but is
// neither counted on the "Saved (n)" toggle nor shown by the Saved filter, so
// the number always matches the cards.
export async function getSavedListingIds(studentId: string): Promise<string[]> {
  let query = supabase
    .from('saved_listings')
    .select('listing_id, listing:internship_listings!inner(id, status, application_deadline)')
    .eq('student_id', studentId)
    .eq('listing.status', 'active');
  query = query.or(
    `application_deadline.is.null,application_deadline.gte.${todayDateStr()}`,
    { referencedTable: 'listing' },
  );
  const { data, error } = await query;
  if (error) return [];
  return (data ?? []).map((r) => r.listing_id as string);
}

export async function saveListing(studentId: string, listingId: string) {
  const { error } = await supabase
    .from('saved_listings')
    // Re-saving something already saved shouldn't surface a unique violation.
    .upsert({ student_id: studentId, listing_id: listingId }, { onConflict: 'student_id,listing_id', ignoreDuplicates: true });
  if (error) throw error;
}

export async function unsaveListing(studentId: string, listingId: string) {
  const { error } = await supabase
    .from('saved_listings')
    .delete()
    .eq('student_id', studentId)
    .eq('listing_id', listingId);
  if (error) throw error;
}

export async function getListingById(id: string) {
  const { data, error } = await supabase
    .from('internship_listings')
    .select(cardSelect(`*, employers(${await employerCardColumns(supabase, ['website'])})`))
    .eq('id', id)
    .single();
  if (error || !data) return null;
  return data;
}

// `industries` are career-survey labels ("Finance & Banking"), which are not
// the values stored on a listing ("Finance"). Comparing them raw matched only
// the handful whose names happen to coincide, so a student who picked Finance,
// Marketing, or Media saw an empty "Recommended for You".
export async function getRecommendedListings(industries: string[], limit = 3) {
  const listingIndustries = surveyIndustriesToListingIndustries(industries);
  if (listingIndustries.length === 0) return [];
  const { data, error } = await excludeExpired(
    supabase
      .from('internship_listings')
      .select(cardSelect(`*, employers(${await employerCardColumns()})`))
      .eq('status', 'active')
      .in('industry', listingIndustries)
  )
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return data ?? [];
}

// ---- Listing Customization (sections + screening questions) ----

export type ListingSection = {
  id: string;
  listing_id: string;
  heading: string;
  body: string;
  position: number;
};

export type ListingSectionInput = { heading: string; body: string };

export async function getListingSections(listingId: string): Promise<ListingSection[]> {
  const { data, error } = await supabase
    .from('listing_sections')
    .select('*')
    .eq('listing_id', listingId)
    .order('position', { ascending: true });
  if (error) return [];
  return data ?? [];
}

// Nothing references listing_sections, so a full delete-then-insert is the
// simplest correct way to persist a reordered list.
export async function replaceListingSections(listingId: string, sections: ListingSectionInput[]) {
  const { error: deleteError } = await supabase
    .from('listing_sections')
    .delete()
    .eq('listing_id', listingId);
  if (deleteError) throw deleteError;

  const rows = sections
    .filter((s) => s.heading.trim() && s.body.trim())
    .map((s, i) => ({
      listing_id: listingId,
      heading: s.heading.trim(),
      body: s.body.trim(),
      position: i,
    }));
  if (rows.length === 0) return;

  const { error } = await supabase.from('listing_sections').insert(rows);
  if (error) throw error;
}

export type ListingQuestion = {
  id: string;
  listing_id: string;
  prompt: string;
  help_text: string | null;
  question_type: QuestionType;
  options: string[];
  required: boolean;
  knockout_answer: 'yes' | 'no' | null;
  position: number;
  // Employer-added equal opportunity question. Rendered in the EEO step of the
  // apply flow rather than alongside ordinary screening questions. The standard
  // federal set (lib/eeo.ts) is never stored as rows, which is what makes it
  // impossible for an employer to remove.
  is_eeo: boolean;
};

export type ListingQuestionInput = {
  id?: string;
  prompt: string;
  help_text?: string | null;
  question_type: QuestionType;
  options?: string[];
  required?: boolean;
  knockout_answer?: 'yes' | 'no' | null;
  is_eeo?: boolean;
};

export async function getListingQuestions(listingId: string): Promise<ListingQuestion[]> {
  const { data, error } = await supabase
    .from('listing_questions')
    .select('*')
    .eq('listing_id', listingId)
    .order('position', { ascending: true });
  if (error) return [];
  return data ?? [];
}

// Unlike sections, questions are referenced by application_answers with an
// ON DELETE CASCADE — deleting one would silently destroy submitted answers.
// So this updates in place and refuses to drop any question that has answers.
export async function replaceListingQuestions(listingId: string, questions: ListingQuestionInput[]) {
  const { data: existing } = await supabase
    .from('listing_questions')
    .select('id')
    .eq('listing_id', listingId);

  const existingIds = (existing ?? []).map((q) => q.id as string);
  const keptIds = questions.map((q) => q.id).filter(Boolean) as string[];
  const removedIds = existingIds.filter((id) => !keptIds.includes(id));

  if (removedIds.length > 0) {
    const { data: answered } = await supabase
      .from('application_answers')
      .select('question_id')
      .in('question_id', removedIds);

    // Check before deleting anything, so a rejected save leaves no partial state.
    if ((answered ?? []).length > 0) {
      throw new Error(
        'One or more questions you removed already have applicant answers. ' +
        'Those answers would be lost, so the question must stay on the listing.'
      );
    }

    const { error } = await supabase.from('listing_questions').delete().in('id', removedIds);
    if (error) throw error;
  }

  const toRow = (q: ListingQuestionInput, i: number) => ({
    listing_id: listingId,
    prompt: q.prompt.trim(),
    help_text: q.help_text?.trim() || null,
    question_type: q.question_type,
    options: q.options ?? [],
    required: q.required ?? false,
    // Only meaningful on yes_no; null it out otherwise so a type change clears it.
    knockout_answer: q.question_type === 'yes_no' ? q.knockout_answer ?? null : null,
    is_eeo: q.is_eeo ?? false,
    position: i,
  });

  const inserts = questions
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => !q.id && q.prompt.trim())
    .map(({ q, i }) => toRow(q, i));

  if (inserts.length > 0) {
    const { error } = await supabase.from('listing_questions').insert(inserts);
    if (error) throw error;
  }

  const updates = questions
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => q.id && q.prompt.trim());

  for (const { q, i } of updates) {
    const { error } = await supabase
      .from('listing_questions')
      .update(toRow(q, i))
      .eq('id', q.id!);
    if (error) throw error;
  }
}

export type ApplicationAnswerInput = {
  question_id: string;
  answer_text?: string | null;
  answer_options?: string[];
  storage_path?: string | null;
};

export async function submitApplicationAnswers(
  applicationId: string,
  answers: ApplicationAnswerInput[]
) {
  const rows = answers.map((a) => ({
    application_id: applicationId,
    question_id: a.question_id,
    answer_text: a.answer_text ?? null,
    answer_options: a.answer_options ?? [],
    storage_path: a.storage_path ?? null,
  }));
  if (rows.length === 0) return;

  const { error } = await supabase.from('application_answers').insert(rows);
  if (error) throw error;
}

// Extra files attached to a screening question, alongside the standard resume.
// Goes into the private `applicant-docs` bucket; returns the storage path,
// which the answer row stores and /api/files/application-answer/[id] serves.
export async function uploadApplicationFile(studentId: string, file: File) {
  const ext = file.name.split('.').pop();
  const path = `application-files/${studentId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('applicant-docs').upload(path, file, { upsert: false });
  if (error) throw error;
  return path;
}

// ---- Messages ----

export async function getConversations(userId: string) {
  // Get all messages where user is sender or receiver, grouped by the other party
  const { data, error } = await supabase
    .from('messages')
    .select('*, sender:profiles!messages_sender_id_fkey(full_name, avatar_url, role), receiver:profiles!messages_receiver_id_fkey(full_name, avatar_url, role)')
    .or(`sender_id.eq.${userId},receiver_id.eq.${userId}`)
    .order('sent_at', { ascending: false });
  if (error || !data) return [];
  // Group by the other user
  const convMap = new Map<string, { otherUserId: string; otherName: string; otherAvatar: string | null; otherRole: string; lastMessage: string; lastSentAt: string; unreadCount: number }>();
  for (const msg of data) {
    const otherUserId = msg.sender_id === userId ? msg.receiver_id : msg.sender_id;
    const other = msg.sender_id === userId ? msg.receiver : msg.sender;
    if (!convMap.has(otherUserId)) {
      convMap.set(otherUserId, {
        otherUserId,
        otherName: other?.full_name || 'Unknown',
        otherAvatar: other?.avatar_url || null,
        otherRole: other?.role || '',
        lastMessage: msg.body,
        lastSentAt: msg.sent_at,
        unreadCount: 0,
      });
    }
    if (msg.receiver_id === userId && !msg.read) {
      const conv = convMap.get(otherUserId)!;
      conv.unreadCount++;
    }
  }
  return Array.from(convMap.values());
}

export async function getMessagesWith(userId: string, otherUserId: string) {
  const { data, error } = await supabase
    .from('messages')
    .select('*, sender:profiles!messages_sender_id_fkey(full_name, avatar_url)')
    .or(`and(sender_id.eq.${userId},receiver_id.eq.${otherUserId}),and(sender_id.eq.${otherUserId},receiver_id.eq.${userId})`)
    .order('sent_at', { ascending: true });
  if (error) return [];
  return data ?? [];
}

export async function sendMessage(
  _senderId: string,
  receiverId: string,
  body: string,
  // Attaching an offer makes the Inbox render a card instead of a bubble.
  opts: { offerId?: string } = {},
) {
  const res = await fetch('/api/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ receiverId, body, offerId: opts.offerId }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to send message');
  }
  return res.json();
}

export async function markMessagesAsRead(userId: string, otherUserId: string) {
  const { count } = await supabase
    .from('messages')
    .update({ read: true }, { count: 'exact' })
    .eq('receiver_id', userId)
    .eq('sender_id', otherUserId)
    .eq('read', false);
  return count ?? 0;
}

export async function getUnreadCount(userId: string) {
  const { count, error } = await supabase
    .from('messages')
    .select('*', { count: 'exact', head: true })
    .eq('receiver_id', userId)
    .eq('read', false);
  if (error) return 0;
  return count ?? 0;
}

export async function getEmployerUserIdByListingId(listingId: string) {
  const { data, error } = await supabase
    .from('internship_listings')
    .select('employers(user_id)')
    .eq('id', listingId)
    .single();
  if (error || !data) return null;
  return (data as any).employers?.user_id as string | null;
}

export async function getStudentByUserId(userId: string) {
  const { data, error } = await supabase
    .from('students')
    .select('*')
    .eq('user_id', userId)
    .single();
  if (error || !data) return null;
  return data;
}

// Full candidate profile for the employer-facing student page. Skills,
// experiences and organizations are gated by RLS to approved employers who
// actually have an application from this student, so an employer who guesses a
// student id gets the name and major and nothing else.
export async function getStudentProfileForEmployer(studentId: string) {
  const { data: student, error } = await supabase
    .from('students')
    .select('*, profile:profiles!students_user_id_fkey(full_name, email, avatar_url)')
    .eq('id', studentId)
    .single();
  if (error || !student) return null;

  const [skills, experiences, organizations, certifications] = await Promise.all([
    getStudentSkills(studentId),
    getStudentExperiences(studentId),
    getStudentOrganizations(studentId),
    getStudentCertifications(studentId),
  ]);

  const profile = Array.isArray(student.profile) ? student.profile[0] : student.profile;
  return { ...student, profile, skills, experiences, organizations, certifications };
}

// Notifies the listing's employer that a new student applied. Best-effort.
//
// The link goes straight to the candidate's card on that listing's pipeline
// board — the place the employer can actually act on the applicant — rather
// than to the generic applications list, which drops them into every listing's
// applicants at once and makes them hunt for the person the alert named.
async function notifyEmployerOfApplication(listingId: string, applicationId: string) {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const [employerUserId, listingRes, me] = await Promise.all([
      getEmployerUserIdByListingId(listingId),
      supabase.from('internship_listings').select('title').eq('id', listingId).single(),
      getProfile(user.id),
    ]);
    if (!employerUserId) return;
    const listingTitle = (listingRes.data as any)?.title as string | undefined;
    await createNotification({
      userId: employerUserId,
      actorId: user.id,
      type: 'new_application',
      title: 'New applicant',
      body: `${me?.full_name ?? 'A student'} applied to "${listingTitle ?? 'your listing'}".`,
      link: `/dashboard/employer/pipeline?listing=${listingId}&application=${applicationId}`,
    });
  } catch (e) {
    console.error('[notifyEmployerOfApplication] failed', e);
  }
}

// Everything the match score reads about one student, loaded with the
// student's own session (RLS lets a student read all of it; an employer could
// not read the survey). Equal-opportunity answers are deliberately not loaded.
async function loadMatchStudent(studentId: string): Promise<MatchStudentInput> {
  const [studentRes, skillsRes, expRes, orgRes, certRes, resumeRes, surveyRes] = await Promise.all([
    supabase
      .from('students')
      .select('major, bio, graduation_year, school_id, school_name, school_state')
      .eq('id', studentId)
      .single(),
    supabase.from('student_skills').select('name').eq('student_id', studentId),
    supabase
      .from('student_experiences')
      .select('type, title, organization, description, technologies')
      .eq('student_id', studentId),
    supabase.from('student_organizations').select('name, role, description').eq('student_id', studentId),
    supabase.from('student_certifications').select('name').eq('student_id', studentId),
    supabase.from('student_resumes').select('id', { count: 'exact', head: true }).eq('student_id', studentId),
    supabase
      .from('career_survey_responses')
      .select('industries, work_environments, preferred_durations, work_environment, preferred_duration, skills')
      .eq('student_id', studentId)
      .maybeSingle(),
  ]);

  const survey = surveyRes.data ?? null;
  const listed = (skillsRes.data ?? []).map((row) => row.name as string);
  return {
    major: studentRes.data?.major ?? null,
    bio: studentRes.data?.bio ?? null,
    graduation_year: studentRes.data?.graduation_year ?? null,
    school_id: studentRes.data?.school_id ?? null,
    school_name: studentRes.data?.school_name ?? null,
    school_state: studentRes.data?.school_state ?? null,
    skills: [...new Set([...listed, ...((survey?.skills ?? []) as string[])])],
    listed_skills: listed,
    experiences: expRes.data ?? [],
    organizations: orgRes.data ?? [],
    certifications: certRes.data ?? [],
    has_resume: (resumeRes.count ?? 0) > 0,
    survey,
  };
}

// Runs the scorer in src/lib/matching.ts for one student and listing. Returns
// null if the listing can't be loaded. The scorer (and the skills catalog it
// reads) is imported on demand so it stays out of every other page's bundle.
async function computeMatchForApplication(studentId: string, listingId: string): Promise<MatchResult | null> {
  try {
    const [{ computeMatch }, listingRes, student] = await Promise.all([
      import('@/lib/matching'),
      supabase
        .from('internship_listings')
        .select('title, description, requirements, key_responsibilities, industry, is_remote, is_hybrid, duration, preferred_skills, city, state, location')
        .eq('id', listingId)
        .single(),
      loadMatchStudent(studentId),
    ]);
    if (listingRes.error || !listingRes.data) return null;
    return computeMatch(student, listingRes.data);
  } catch (e) {
    console.error('[computeMatchForApplication] failed', e);
    return null;
  }
}

// The match columns for a new application row: the score, and the breakdown
// behind it once the database has somewhere to keep it.
async function matchColumnsForApplication(studentId: string, listingId: string) {
  const [match, hasBreakdown] = await Promise.all([
    computeMatchForApplication(studentId, listingId),
    applicationsHaveMatchBreakdown(),
  ]);
  return {
    match_score: match?.total ?? null,
    ...(hasBreakdown && match ? { match_breakdown: match } : {}),
  };
}

// The six-section completeness behind the dashboard's "Complete your profile
// for better matching" notice. Uses the same function as the match score.
export async function getProfileCompleteness(studentId: string): Promise<ProfileCompleteness> {
  const student = await loadMatchStudent(studentId);
  return profileCompleteness({
    school_name: student.school_name,
    major: student.major,
    graduation_year: student.graduation_year,
    bio: student.bio,
    listedSkillCount: (student.listed_skills ?? []).length,
    experiences: student.experiences,
    hasResume: Boolean(student.has_resume),
    survey: student.survey,
  });
}

export async function applyToListing(studentId: string, listingId: string) {
  const match = await matchColumnsForApplication(studentId, listingId);
  const { data, error } = await supabase
    .from('applications')
    .insert({ student_id: studentId, listing_id: listingId, ...match })
    .select()
    .single();
  if (error) throw error;
  await notifyEmployerOfApplication(listingId, data.id);
  return data;
}

export async function getEmployerApplications(employerId: string) {
  const { data, error } = await supabase
    .from('applications')
    .select(`
      id,
      status,
      stage_id,
      match_score,
      flagged_knockout,
      applied_at,
      updated_at,
      resume_id,
      resume:student_resumes(id, name),
      answers:application_answers(
        id,
        answer_text,
        answer_options,
        storage_path,
        question:listing_questions(id, prompt, question_type, position)
      ),
      listing:internship_listings!inner(id, title, employer_id),
      stage:pipeline_stages!applications_stage_id_fkey(id, label, color_bg, color_text, position, stage_type),
      student:students!inner(
        id,
        major,
        graduation_year,
        bio,
        user_id,
        profile:profiles!students_user_id_fkey(full_name, email, avatar_url)
      )
    `)
    .eq('listing.employer_id', employerId)
    .order('applied_at', { ascending: false });
  if (error) {
    console.error('[getEmployerApplications] Error:', error.message, error);
    return [];
  }
  return data ?? [];
}

export async function updateApplicationStatus(applicationId: string, status: string) {
  const { data, error } = await supabase
    .from('applications')
    .update({ status })
    .eq('id', applicationId)
    .select('*, student:students!inner(user_id), listing:internship_listings!inner(title)')
    .single();
  if (error) throw error;

  // Notify the student that their application moved to a new stage.
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const studentUserId = (data as any).student?.user_id as string | undefined;
    const listingTitle = (data as any).listing?.title as string | undefined;
    const label = APPLICATION_STATUS_LABELS[status] ?? status;
    if (user && studentUserId) {
      await createNotification({
        userId: studentUserId,
        actorId: user.id,
        type: 'application_status',
        title: `Application update: ${label}`,
        body: listingTitle
          ? `Your application for "${listingTitle}" is now ${label}.`
          : `Your application is now ${label}.`,
        link: '/dashboard/student/applications',
      });
    }
  } catch (e) {
    console.error('[updateApplicationStatus] notification failed', e);
  }

  return data;
}

export async function getEmployerStats(employerId: string) {
  // Get all listing IDs for this employer
  const { data: listings } = await supabase
    .from('internship_listings')
    .select('id')
    .eq('employer_id', employerId);
  if (!listings || listings.length === 0) return { totalApplicants: 0, interviewing: 0, offered: 0 };

  const listingIds = listings.map(l => l.id);
  const { data: apps } = await supabase
    .from('applications')
    .select('stage:pipeline_stages!applications_stage_id_fkey(stage_type)')
    .in('listing_id', listingIds);
  if (!apps) return { totalApplicants: 0, interviewing: 0, offered: 0 };

  const stageType = (a: any) =>
    Array.isArray(a.stage) ? a.stage[0]?.stage_type : a.stage?.stage_type;

  return {
    totalApplicants: apps.length,
    interviewing: apps.filter(a => stageType(a) === 'interviewing').length,
    offered: apps.filter(a => stageType(a) === 'offered').length,
  };
}

// ---- Pipeline Stages (per-listing kanban columns) ----

export type PipelineStage = {
  id: string;
  listing_id: string;
  label: string;
  color_bg: string;
  color_text: string;
  position: number;
  stage_type: 'applied' | 'reviewing' | 'screening' | 'interviewing' | 'offered' | 'rejected';
  locked: boolean;
};

export async function getListingStages(listingId: string): Promise<PipelineStage[]> {
  const { data, error } = await supabase
    .from('pipeline_stages')
    .select('*')
    .eq('listing_id', listingId)
    .order('position', { ascending: true });
  if (error) {
    console.error('[getListingStages] Error:', error.message);
    return [];
  }
  return (data ?? []) as PipelineStage[];
}

// Stages for several listings at once, grouped by listing_id. Students can
// read stages for listings they've applied to (RLS policy "Students read
// stages for own applications"), so the student dashboard uses this to draw
// each application's progress against the employer's real columns instead of
// a hardcoded five-step track.
export async function getStagesForListings(
  listingIds: string[],
): Promise<Record<string, PipelineStage[]>> {
  if (listingIds.length === 0) return {};
  const { data, error } = await supabase
    .from('pipeline_stages')
    .select('*')
    .in('listing_id', listingIds)
    .order('position', { ascending: true });
  if (error) {
    console.error('[getStagesForListings] Error:', error.message);
    return {};
  }
  const byListing: Record<string, PipelineStage[]> = {};
  for (const stage of (data ?? []) as PipelineStage[]) {
    (byListing[stage.listing_id] ??= []).push(stage);
  }
  return byListing;
}

export async function createStage(opts: {
  listingId: string;
  label: string;
  colorBg?: string;
  colorText?: string;
  // Which canonical bucket the new column belongs to. Comes from the stage
  // preset the employer picked (PIPELINE_STAGE_PRESETS) so the dashboard stats
  // and the interview sync triggers, which key off stage_type rather than the
  // label, keep working on custom columns.
  stageType?: PipelineStage['stage_type'];
}) {
  // Insert just before the "Offered" anchor: take the max position among
  // stages that aren't Offered or Rejected (both seeded at the end of the
  // board) and add one.
  const { data: existing } = await supabase
    .from('pipeline_stages')
    .select('position')
    .eq('listing_id', opts.listingId)
    .not('stage_type', 'in', '("offered","rejected")')
    .order('position', { ascending: false })
    .limit(1);
  const nextPosition = existing && existing.length > 0 ? existing[0].position + 1 : 1;

  const insert = (stageType: PipelineStage['stage_type']) => supabase
    .from('pipeline_stages')
    .insert({
      listing_id: opts.listingId,
      label: opts.label,
      color_bg: opts.colorBg ?? '#e0e7ff',
      color_text: opts.colorText ?? '#3730a3',
      position: nextPosition,
      stage_type: stageType,
      locked: false,
    })
    .select('*')
    .single();

  let { data, error } = await insert(opts.stageType ?? 'reviewing');
  // 'screening' arrives with migrations/20261009_employer_proposed_interview_slots.sql.
  // Before then the check constraint rejects it (23514); bucket the column as
  // 'reviewing' like it always was — meetingTypeForStage still recognises a
  // "...Screening" label as a Screening category.
  if (error?.code === '23514' && opts.stageType === 'screening') {
    ({ data, error } = await insert('reviewing'));
  }
  if (error) throw error;
  return data as PipelineStage;
}

export async function updateStage(stageId: string, patch: Partial<{
  label: string;
  color_bg: string;
  color_text: string;
  position: number;
  stage_type: PipelineStage['stage_type'];
}>) {
  const { data, error } = await supabase
    .from('pipeline_stages')
    .update(patch)
    .eq('id', stageId)
    .select('*')
    .single();
  if (error) throw error;
  return data as PipelineStage;
}

// Reassign every application in `stageId` to `reassignToStageId`, then
// delete the stage. If `reassignToStageId` is null, the applications in
// that stage are deleted along with it.
export async function deleteStage(stageId: string, reassignToStageId: string | null) {
  if (reassignToStageId) {
    const { error: moveErr } = await supabase
      .from('applications')
      .update({ stage_id: reassignToStageId })
      .eq('stage_id', stageId);
    if (moveErr) throw moveErr;
  } else {
    const { error: delAppsErr } = await supabase
      .from('applications')
      .delete()
      .eq('stage_id', stageId);
    if (delAppsErr) throw delAppsErr;
  }
  const { error } = await supabase
    .from('pipeline_stages')
    .delete()
    .eq('id', stageId);
  if (error) throw error;
}

export async function reorderStages(orderedStageIds: string[]) {
  const updates = orderedStageIds.map((id, position) =>
    supabase.from('pipeline_stages').update({ position }).eq('id', id)
  );
  await Promise.all(updates);
}

// Move an application to a new stage. The DB trigger keeps
// applications.status in sync with the new stage's label.
// `notify: false` suppresses the generic "Application update: <stage>" bell
// entry for callers that send the student something better. The offer flow
// uses it — being told twice, once vaguely, undersells the news.
export async function updateApplicationStage(
  applicationId: string,
  stageId: string,
  opts: { notify?: boolean } = {},
) {
  const { data, error } = await supabase
    .from('applications')
    .update({ stage_id: stageId })
    .eq('id', applicationId)
    .select('*, student:students!inner(user_id), listing:internship_listings!inner(title), stage:pipeline_stages!applications_stage_id_fkey(label)')
    .single();
  if (error) throw error;
  if (opts.notify === false) return data;

  try {
    const { data: { user } } = await supabase.auth.getUser();
    const studentUserId = (data as any).student?.user_id as string | undefined;
    const listingTitle = (data as any).listing?.title as string | undefined;
    const stageRow = (data as any).stage;
    const label = (Array.isArray(stageRow) ? stageRow[0]?.label : stageRow?.label) ?? 'Updated';
    if (user && studentUserId) {
      await createNotification({
        userId: studentUserId,
        actorId: user.id,
        type: 'application_status',
        title: `Application update: ${label}`,
        body: listingTitle
          ? `Your application for "${listingTitle}" is now ${label}.`
          : `Your application is now ${label}.`,
        link: '/dashboard/student/applications',
      });
    }
  } catch (e) {
    console.error('[updateApplicationStage] notification failed', e);
  }

  return data;
}

// Permanently remove an application. Cascades take out its answers, EEO row
// and interview invites; messages keep their history (application_id is set
// null) and the PPA charge survives (see
// migrations/20260802_pipeline_remove_candidate.sql) so an employer can't
// clear their bill by clearing the board.
//
// RLS makes a forbidden delete a silent zero-row no-op rather than an error,
// so the returned rows are the only proof it actually happened.
export async function deleteApplication(applicationId: string) {
  const { data, error } = await supabase
    .from('applications')
    .delete()
    .eq('id', applicationId)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) {
    throw new Error('Application was not removed — you may not have permission to delete it.');
  }
}

// The student's *current* application to a listing. A posting that was
// archived and then unarchived detaches its old applications (detached_at), and
// once it is reopened the student may apply again — so there can be one
// detached row plus one live row, and only the live one counts here. `*` rather
// than naming detached_at keeps this working on a database the
// 20261009_listing_archive_end_hiring migration hasn't reached yet.
export async function getApplicationStatus(studentId: string, listingId: string) {
  const { data, error } = await supabase
    .from('applications')
    .select('*')
    .eq('student_id', studentId)
    .eq('listing_id', listingId);
  if (error || !data) return null;
  const live = data.find((row) => row.detached_at == null);
  return live ? (live.status as string) : null;
}

// ---- Student Resumes ----

export async function uploadResume(studentId: string, file: File, displayName: string) {
  const ext = file.name.split('.').pop();
  const path = `resumes/${studentId}/${Date.now()}.${ext}`;
  // Private bucket — the file is only reachable through /api/files/resume/[id].
  const { error: uploadError } = await supabase.storage
    .from('applicant-docs')
    .upload(path, file, { upsert: false });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from('student_resumes')
    .insert({ student_id: studentId, name: displayName, storage_path: path })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function getStudentResumes(studentId: string) {
  const { data, error } = await supabase
    .from('student_resumes')
    .select('*')
    .eq('student_id', studentId)
    .order('uploaded_at', { ascending: false });
  if (error) return [];
  return data ?? [];
}

export async function deleteResume(resumeId: string) {
  const { error } = await supabase
    .from('student_resumes')
    .delete()
    .eq('id', resumeId);
  if (error) throw error;
}

// ---- Student Certifications ----
// Same storage pattern as resumes: the PDF goes to the private `applicant-docs`
// bucket and the row keeps only its storage_path, so the file is reachable
// solely through /api/files/certification/[id]. The credential's number sits
// alongside it — that's what an employer checks against the issuer.

export type StudentCertification = {
  id: string;
  student_id: string;
  name: string;
  certification_number: string | null;
  storage_path: string | null;
  file_url: string | null;   // legacy: public-bucket URLs from before the move
  uploaded_at: string;
};

export async function uploadCertification(
  studentId: string,
  file: File,
  name: string,
  certificationNumber: string,
): Promise<StudentCertification> {
  // PDF only. A certificate is a document an employer opens to verify a
  // credential, and the accept="" filter on the input is trivially bypassed,
  // so the rule is enforced here too.
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) throw new Error('Certifications must be uploaded as a PDF.');

  const path = `certifications/${studentId}/${Date.now()}.pdf`;
  // Private bucket — the file is only reachable through
  // /api/files/certification/[id], which signs it for 60 seconds after the
  // table's RLS has cleared the caller.
  const { error: uploadError } = await supabase.storage
    .from('applicant-docs')
    .upload(path, file, { upsert: false, contentType: 'application/pdf' });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase
    .from('student_certifications')
    .insert({
      student_id: studentId,
      name,
      certification_number: certificationNumber || null,
      storage_path: path,
    })
    .select()
    .single();
  if (error) throw error;
  return data as StudentCertification;
}

export async function getStudentCertifications(studentId: string): Promise<StudentCertification[]> {
  const { data, error } = await supabase
    .from('student_certifications')
    .select('*')
    .eq('student_id', studentId)
    .order('uploaded_at', { ascending: false });
  if (error) return [];
  return (data ?? []) as StudentCertification[];
}

export async function deleteCertification(certificationId: string) {
  const { error } = await supabase
    .from('student_certifications')
    .delete()
    .eq('id', certificationId);
  if (error) throw error;
}

// ---- Student Applications ----

// The stage embed must name applications_stage_id_fkey. `applications` has two
// foreign keys into pipeline_stages — stage_id and previous_stage_id — so a
// bare `pipeline_stages(...)` is ambiguous and PostgREST rejects the whole
// request with PGRST201 (HTTP 300) instead of returning rows.
export async function getStudentApplications(studentId: string) {
  const { data, error } = await supabase
    .from('applications')
    .select(cardSelect(`
      id,
      status,
      stage_id,
      applied_at,
      updated_at,
      resume_id,
      stage:pipeline_stages!applications_stage_id_fkey(label, color_bg, color_text, stage_type),
      listing:internship_listings!inner(
        id, title, location, is_remote, is_hybrid, compensation, industry, application_deadline,
        employers:employers!inner(${await employerCardColumns()})
      )
    `))
    .eq('student_id', studentId)
    .order('applied_at', { ascending: false });
  // Logged, not silent: this returning [] on error is what made a hard schema
  // rejection look like "you haven't applied to anything yet".
  if (error) {
    console.error('[getStudentApplications] Error:', error.message, error);
    return [];
  }
  return data ?? [];
}

// ---- Student application archive ----
// The student's private filing for My Applications. Lives in
// student_application_archives, never on the application row, so archiving
// can't change hiring status and employers never see it. See
// supabase/migrations/20261009_student_application_archive.sql and
// lib/application-tabs.ts for how it maps onto the Open / Rejected / Archive tabs.

// application_id -> archived_at for every application this student archived.
// Throws on failure: the caller has to say "couldn't load your archive" rather
// than quietly showing archived applications as open.
export async function getArchivedApplications(studentId: string): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from('student_application_archives')
    .select('application_id, archived_at')
    .eq('student_id', studentId);
  if (error) {
    console.error('[getArchivedApplications] Error:', error.message, error);
    throw new Error('We couldn’t load your archived applications.');
  }
  const map: Record<string, string> = {};
  for (const row of data ?? []) map[row.application_id as string] = row.archived_at as string;
  return map;
}

// Idempotent: archiving something already archived resolves with the existing
// timestamp instead of failing, so a retried request can't surface an error
// for an action that actually succeeded.
export async function archiveApplication(studentId: string, applicationId: string): Promise<string> {
  const { data, error } = await supabase
    .from('student_application_archives')
    .insert({ student_id: studentId, application_id: applicationId })
    .select('archived_at')
    .single();
  if (!error && data) return data.archived_at as string;
  if (error?.code === '23505') {
    const { data: existing } = await supabase
      .from('student_application_archives')
      .select('archived_at')
      .eq('application_id', applicationId)
      .maybeSingle();
    if (existing) return existing.archived_at as string;
  }
  console.error('[archiveApplication] Error:', error?.message, error);
  throw new Error('We couldn’t archive this application. Please try again.');
}

// Also idempotent — restoring something that isn't archived is a no-op.
export async function restoreApplication(applicationId: string): Promise<void> {
  const { error } = await supabase
    .from('student_application_archives')
    .delete()
    .eq('application_id', applicationId);
  if (error) {
    console.error('[restoreApplication] Error:', error.message, error);
    throw new Error('We couldn’t restore this application. Please try again.');
  }
}

// Listing IDs this student has already applied to. Kept separate from
// getStudentApplications so the browse page can render "Applied" on a card
// without pulling every joined listing and employer row it doesn't show.
// Detached applications (from a posting that was archived and then
// unarchived) don't count: the student may apply to the reopened posting.
export async function getAppliedListingIds(studentId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('applications')
    .select('*')
    .eq('student_id', studentId);
  if (error) return [];
  return (data ?? [])
    .filter((r) => r.detached_at == null)
    .map((r) => r.listing_id as string);
}

export async function getStudentStats(studentId: string) {
  // Offers come off the pipeline stage, not the status text: status mirrors
  // the employer's column label ("Offered", or whatever they renamed it to),
  // so the old `status === 'offered'` test counted zero on every custom board.
  const { data, error } = await supabase
    .from('applications')
    .select('status, stage:pipeline_stages!applications_stage_id_fkey(stage_type)')
    .eq('student_id', studentId);
  if (error || !data) return { total: 0, offers: 0 };
  const stageType = (a: any) =>
    Array.isArray(a.stage) ? a.stage[0]?.stage_type : a.stage?.stage_type;
  return {
    total: data.length,
    offers: data.filter(a => stageType(a) === 'offered' || a.status === 'offered').length,
  };
}

// ---- Update student profile ----

// ---- Outbound recruitment: the student's side ----
// "Ability to receive inbound recruitment messages". Off by default; turning it
// on is consent for matched employers to view the resume and send a listing.
// Eligibility also needs a current resume — that is checked live by the
// outbound routes, so deleting the last resume ends eligibility at once.
// See lib/outbound-recruitment.ts and migrations/20261201_outbound_recruitment.sql.

export type OutboundSettings = {
  optIn: boolean;
  noticeDismissed: boolean;
  resumeCount: number;
};

export async function getOutboundSettings(studentId: string): Promise<OutboundSettings | null> {
  const [{ data, error }, { count }] = await Promise.all([
    supabase
      .from('students')
      .select('outbound_opt_in, outbound_notice_dismissed_at')
      .eq('id', studentId)
      .maybeSingle(),
    supabase
      .from('student_resumes')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', studentId)
      .not('storage_path', 'is', null),
  ]);
  // Before the 20261201 migration the columns don't exist: hide the feature.
  if (error || !data) return null;
  return {
    optIn: !!data.outbound_opt_in,
    noticeDismissed: !!data.outbound_notice_dismissed_at,
    resumeCount: count ?? 0,
  };
}

export async function setOutboundOptIn(studentId: string, optIn: boolean) {
  const { error } = await supabase
    .from('students')
    .update({ outbound_opt_in: optIn, outbound_opt_in_at: optIn ? new Date().toISOString() : null })
    .eq('id', studentId);
  if (error) throw error;
}

// Opening or dismissing the one-time notice records that it was seen. It never
// grants consent.
export async function dismissOutboundNotice(studentId: string) {
  const { error } = await supabase
    .from('students')
    .update({ outbound_notice_dismissed_at: new Date().toISOString() })
    .eq('id', studentId);
  if (error) throw error;
}

export async function updateStudent(studentId: string, fields: {
  major?: string;
  graduation_year?: number;
  bio?: string;
  // Always written as a set — clearing a school nulls all three.
  school_id?: number | null;
  school_name?: string | null;
  school_state?: string | null;
}) {
  const { data, error } = await supabase
    .from('students')
    .update(fields)
    .eq('id', studentId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateProfile(userId: string, fields: {
  full_name?: string;
  phone?: string;
  avatar_url?: string;
}) {
  const { data, error } = await supabase
    .from('profiles')
    .update(fields)
    .eq('user_id', userId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---- Apply with resume ----

// ---- Listing Analytics ----

export async function getListingViewCounts(employerId: string) {
  const { data: listings } = await supabase
    .from('internship_listings')
    .select('id')
    .eq('employer_id', employerId);
  if (!listings || listings.length === 0) return {};

  const listingIds = listings.map(l => l.id);
  const { data: views } = await supabase
    .from('listing_views')
    .select('listing_id')
    .in('listing_id', listingIds);
  if (!views) return {};

  const counts: Record<string, number> = {};
  for (const v of views) {
    counts[v.listing_id] = (counts[v.listing_id] || 0) + 1;
  }
  return counts;
}

// One view per account per listing — repeat visits are no-ops. The unique index
// on (listing_id, viewer_id) enforces that; record_listing_view names the same
// conflict target and takes the viewer from auth.uid() rather than trusting the
// caller. Errors are logged rather than swallowed: this previously ran as a
// client-side upsert inside an empty .catch(), which is how view counts sat at
// zero without anything surfacing. See
// supabase/migrations/20260802_fix_application_stage_and_views.sql.
export async function trackListingView(listingId: string) {
  trackProductEvent('listing_viewed', { listingId });
  const { error } = await supabase.rpc('record_listing_view', {
    p_listing_id: listingId,
  });
  if (error) console.error('[trackListingView] failed:', error.message, error);
}

// ---- Employer Listings with full details ----

export async function getEmployerListingsWithStats(employerId: string) {
  const { data: listings, error } = await supabase
    .from('internship_listings')
    .select('*')
    .eq('employer_id', employerId)
    .order('created_at', { ascending: false });
  if (error || !listings) return [];

  const listingIds = listings.map(l => l.id);
  if (listingIds.length === 0) return listings.map(l => ({ ...l, applicant_count: 0, view_count: 0 }));

  const [{ data: apps }, { data: views }] = await Promise.all([
    supabase.from('applications').select('listing_id').in('listing_id', listingIds),
    supabase.from('listing_views').select('listing_id').in('listing_id', listingIds),
  ]);

  const appCounts: Record<string, number> = {};
  for (const a of apps || []) {
    appCounts[a.listing_id] = (appCounts[a.listing_id] || 0) + 1;
  }
  const viewCounts: Record<string, number> = {};
  for (const v of views || []) {
    viewCounts[v.listing_id] = (viewCounts[v.listing_id] || 0) + 1;
  }

  return listings.map(l => ({
    ...l,
    applicant_count: appCounts[l.id] || 0,
    view_count: viewCounts[l.id] || 0,
  }));
}

export async function applyToListingWithResume(
  studentId: string,
  listingId: string,
  resumeId: string | null,
  answers: ApplicationAnswerInput[] = []
) {
  const match = await matchColumnsForApplication(studentId, listingId);
  const row: any = { student_id: studentId, listing_id: listingId, ...match };
  if (resumeId) row.resume_id = resumeId;
  const { data, error } = await supabase
    .from('applications')
    .insert(row)
    .select()
    .single();
  if (error) throw error;

  // Answers go in before the employer is notified so the knockout trigger has
  // already run by the time they open the application.
  await submitApplicationAnswers(data.id, answers);

  await notifyEmployerOfApplication(listingId, data.id);
  return data;
}

// ---- Listing Management (Edit/Close) ----

// ---- Student Skills ----

export async function getStudentSkills(studentId: string) {
  const { data, error } = await supabase
    .from('student_skills')
    .select('*')
    .eq('student_id', studentId)
    .order('name', { ascending: true });
  if (error) return [];
  return data ?? [];
}

export async function addStudentSkill(studentId: string, name: string) {
  // Enforce the skill cap client-side for a clear error; the DB trigger
  // (enforce_skill_limit) is the authoritative guard.
  const { count } = await supabase
    .from('student_skills')
    .select('*', { count: 'exact', head: true })
    .eq('student_id', studentId);
  if ((count ?? 0) >= MAX_STUDENT_SKILLS) {
    throw new Error(`You can add at most ${MAX_STUDENT_SKILLS} skills.`);
  }

  const { data, error } = await supabase
    .from('student_skills')
    .insert({ student_id: studentId, name })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function removeStudentSkill(skillId: string) {
  const { error } = await supabase
    .from('student_skills')
    .delete()
    .eq('id', skillId);
  if (error) throw error;
}

// ---- Student Experiences ----

export async function getStudentExperiences(studentId: string, type?: string) {
  let query = supabase
    .from('student_experiences')
    .select('*')
    .eq('student_id', studentId);
  if (type) query = query.eq('type', type);
  const { data, error } = await query.order('start_date', { ascending: false });
  if (error) return [];
  return data ?? [];
}

// Postgres `date` columns reject empty strings ('') — normalize blank dates to null.
function normalizeDates<T extends Record<string, unknown>>(fields: T, keys: string[]): T {
  const out = { ...fields };
  for (const key of keys) {
    if (out[key] === '') (out as Record<string, unknown>)[key] = null;
  }
  return out;
}

export async function addStudentExperience(studentId: string, experience: {
  type: string;
  title: string;
  organization?: string;
  location?: string;
  description?: string;
  technologies?: string;
  link?: string;
  start_date?: string;
  end_date?: string;
  is_current?: boolean;
}) {
  const { data, error } = await supabase
    .from('student_experiences')
    .insert({ student_id: studentId, ...normalizeDates(experience, ['start_date', 'end_date']) })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateStudentExperience(experienceId: string, fields: {
  title?: string;
  organization?: string;
  location?: string;
  description?: string;
  technologies?: string;
  link?: string;
  start_date?: string;
  end_date?: string | null;
  is_current?: boolean;
}) {
  const { data, error } = await supabase
    .from('student_experiences')
    .update(normalizeDates(fields, ['start_date', 'end_date']))
    .eq('id', experienceId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteStudentExperience(experienceId: string) {
  const { error } = await supabase
    .from('student_experiences')
    .delete()
    .eq('id', experienceId);
  if (error) throw error;
}

// ---- Student Organizations ----

export async function getStudentOrganizations(studentId: string, type?: string) {
  let query = supabase
    .from('student_organizations')
    .select('*')
    .eq('student_id', studentId);
  if (type) query = query.eq('type', type);
  const { data, error } = await query.order('join_date', { ascending: false });
  if (error) return [];
  return data ?? [];
}

export async function addStudentOrganization(studentId: string, org: {
  type: string;
  name: string;
  chapter?: string;
  role?: string;
  description?: string;
  join_date?: string;
  end_date?: string | null;
  is_current?: boolean;
}) {
  const { data, error } = await supabase
    .from('student_organizations')
    .insert({ student_id: studentId, ...normalizeDates(org, ['join_date', 'end_date']) })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateStudentOrganization(orgId: string, fields: {
  type?: string;
  name?: string;
  chapter?: string;
  role?: string;
  description?: string;
  join_date?: string;
  end_date?: string | null;
  is_current?: boolean;
}) {
  const { data, error } = await supabase
    .from('student_organizations')
    .update(normalizeDates(fields, ['join_date', 'end_date']))
    .eq('id', orgId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteStudentOrganization(orgId: string) {
  const { error } = await supabase
    .from('student_organizations')
    .delete()
    .eq('id', orgId);
  if (error) throw error;
}

// ---- Career Survey ----

export type CareerSurveyData = {
  industries: string[];
  // Ranked, strongest preference first. The scalar mirrors below are maintained
  // by a DB trigger; they're kept in the type because legacy readers still use
  // them and because the columns are NOT NULL.
  work_environments: string[];
  preferred_durations: string[];
  work_environment: string;
  preferred_duration: string;
  skills: string[];
  career_goals: string;
};

export async function getCareerSurvey(studentId: string): Promise<(CareerSurveyData & { completed_at: string; updated_at: string }) | null> {
  const { data, error } = await supabase
    .from('career_survey_responses')
    .select('industries, work_environments, preferred_durations, work_environment, preferred_duration, skills, career_goals, completed_at, updated_at')
    .eq('student_id', studentId)
    .single();
  if (error || !data) return null;
  // Rows written before the arrays existed still only have the scalars.
  return {
    ...data,
    work_environments: data.work_environments?.length ? data.work_environments : [data.work_environment].filter(Boolean),
    preferred_durations: data.preferred_durations?.length ? data.preferred_durations : [data.preferred_duration].filter(Boolean),
  };
}

export async function upsertCareerSurvey(studentId: string, data: CareerSurveyData) {
  const environments = data.work_environments?.length ? data.work_environments : [data.work_environment].filter(Boolean);
  const durations = data.preferred_durations?.length ? data.preferred_durations : [data.preferred_duration].filter(Boolean);
  const { error } = await supabase
    .from('career_survey_responses')
    .upsert(
      {
        student_id: studentId,
        industries: data.industries,
        work_environments: environments,
        preferred_durations: durations,
        // Sent explicitly as well as by the trigger: the columns are NOT NULL,
        // so an insert has to carry a value of its own.
        work_environment: environments[0] ?? '',
        preferred_duration: durations[0] ?? '',
        skills: data.skills,
        career_goals: data.career_goals,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'student_id' }
    );
  if (error) throw error;
}

// ---- Student EEO / Voluntary Self-Identification ----
//
// IMPORTANT: This data is intentionally not exposed to employers. The
// student_eeo table has no employer SELECT policy in RLS, so even if a
// future code path joined against it, employers would not be able to read
// the rows. Keep it that way.

export type StudentEeoData = {
  ethnicity_hispanic_latino: 'yes' | 'no' | 'declined' | null;
  race: string[];
  race_declined: boolean;
  gender: 'male' | 'female' | 'non_binary' | 'self_describe' | 'declined' | null;
  gender_self_describe: string | null;
  veteran_status: 'protected_veteran' | 'not_veteran' | 'declined' | null;
  disability_status: 'yes' | 'no' | 'declined' | null;
  work_authorized_us: 'yes' | 'no' | null;
  requires_sponsorship: 'yes' | 'no' | null;
};

export async function getStudentEeo(
  studentId: string
): Promise<(StudentEeoData & { completed_at: string; updated_at: string }) | null> {
  const { data, error } = await supabase
    .from('student_eeo')
    .select(
      'ethnicity_hispanic_latino, race, race_declined, gender, gender_self_describe, veteran_status, disability_status, work_authorized_us, requires_sponsorship, completed_at, updated_at'
    )
    .eq('student_id', studentId)
    .maybeSingle();
  if (error || !data) return null;
  return data as StudentEeoData & { completed_at: string; updated_at: string };
}

export async function upsertStudentEeo(studentId: string, data: StudentEeoData) {
  const { error } = await supabase
    .from('student_eeo')
    .upsert(
      {
        student_id: studentId,
        ethnicity_hispanic_latino: data.ethnicity_hispanic_latino,
        race: data.race,
        race_declined: data.race_declined,
        gender: data.gender,
        gender_self_describe: data.gender_self_describe,
        veteran_status: data.veteran_status,
        disability_status: data.disability_status,
        work_authorized_us: data.work_authorized_us,
        requires_sponsorship: data.requires_sponsorship,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'student_id' }
    );
  if (error) throw error;
}

// Snapshot the EEO answers the student confirmed for this specific
// application. student_eeo stays the editable default that prefills the form;
// this row is the immutable record of what was actually submitted, so later
// edits in settings don't rewrite history on applications already sent.
//
// Like student_eeo, application_eeo has no employer select policy. These
// answers are for compliance reporting and must never reach a hiring decision.
export async function saveApplicationEeo(applicationId: string, data: StudentEeoData) {
  const { error } = await supabase.from('application_eeo').insert({
    application_id: applicationId,
    ethnicity_hispanic_latino: data.ethnicity_hispanic_latino,
    race: data.race,
    race_declined: data.race_declined,
    gender: data.gender,
    gender_self_describe: data.gender_self_describe,
    veteran_status: data.veteran_status,
    disability_status: data.disability_status,
    work_authorized_us: data.work_authorized_us,
    requires_sponsorship: data.requires_sponsorship,
  });
  if (error) throw error;
}

// ---- Events ----

export async function getEventById(eventId: string) {
  const { data, error } = await supabase
    .from('university_events')
    .select('*, university:universities(name, logo_url)')
    .eq('id', eventId)
    .single();
  if (error || !data) return null;
  return data;
}

export async function getEventRegistrationCount(eventId: string) {
  const { count, error } = await supabase
    .from('event_registrations')
    .select('*', { count: 'exact', head: true })
    .eq('event_id', eventId);
  if (error) return 0;
  return count ?? 0;
}

export async function registerForEvent(eventId: string, studentId: string) {
  const { data, error } = await supabase
    .from('event_registrations')
    .insert({ event_id: eventId, student_id: studentId })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function unregisterFromEvent(eventId: string, studentId: string) {
  const { error } = await supabase
    .from('event_registrations')
    .delete()
    .eq('event_id', eventId)
    .eq('student_id', studentId);
  if (error) throw error;
}

export async function isRegisteredForEvent(eventId: string, studentId: string) {
  const { data, error } = await supabase
    .from('event_registrations')
    .select('id')
    .eq('event_id', eventId)
    .eq('student_id', studentId)
    .maybeSingle();
  if (error) return false;
  return !!data;
}

// ---- University Partner Listings ----

export async function getUniversityPartnerListings(
  universityId: string,
  page = 1,
  pageSize = 20,
  industry?: string
) {
  const { data: partnerships } = await supabase
    .from('university_employer_partnerships')
    .select('employer_id')
    .eq('university_id', universityId)
    .eq('status', 'active');

  if (!partnerships || partnerships.length === 0) {
    return { data: [], totalCount: 0 };
  }

  const employerIds = partnerships.map(p => p.employer_id);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('internship_listings')
    .select(cardSelect(`*, employers(${await employerCardColumns()})`), { count: 'exact' })
    .eq('status', 'active')
    .in('employer_id', employerIds);

  if (industry) {
    query = query.eq('industry', industry);
  }

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error) return { data: [], totalCount: 0 };
  return { data: data ?? [], totalCount: count ?? 0 };
}

export async function updateListing(listingId: string, fields: {
  title?: string;
  description?: string;
  location?: string | null;
  city?: string | null;
  state?: string | null;
  lat?: number | null;
  lng?: number | null;
  is_remote?: boolean;
  is_hybrid?: boolean;
  compensation?: string;
  requirements?: string;
  key_responsibilities?: string;
  industry?: string;
  status?: string;
  application_deadline?: string | null;
  duration?: string | null;
  comp_type?: CompType | null;
  comp_min_cents?: number | null;
  comp_max_cents?: number | null;
  comp_note?: string | null;
  role_tags?: string[];
  banner_url?: string | null;
  accent_color?: string | null;
  section_order?: string[];
  preferred_skills?: string[];
  // Publishing a draft or scheduled listing sets status, clears publish_at,
  // and starts the posting window — see handlePublishNow on posted-jobs.
  publish_at?: string | null;
  expires_at?: string | null;
  inbound_enabled?: boolean;
  outbound_enabled?: boolean;
}) {
  const { data, error } = await supabase
    .from('internship_listings')
    .update(fields)
    .eq('id', listingId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ---- Archive/End Hiring and Unarchive (Posted Jobs) ----
// Each is one Postgres transaction (supabase/migrations/
// 20261009_listing_archive_end_hiring.sql): it either fully happens or nothing
// changes, so the caller only ever shows success after the RPC returns. The
// rules are mirrored and tested in lib/listing-archive.ts.

export type ArchiveListingResult = {
  listing_id: string;
  archived_at: string;
  already_archived: boolean;
  rejected: number;
  kept_offered: number;
  already_rejected: number;
};

// Closes + archives the posting and moves every applicant outside Offered to
// Rejected. Restricted in the database to members whose role can manage
// listings (master_admin, recruiting_lead).
export async function archiveListingAndEndHiring(listingId: string): Promise<ArchiveListingResult> {
  const { data, error } = await supabase.rpc('archive_listing_and_end_hiring', { p_listing_id: listingId });
  if (error || !data) {
    console.error('[archiveListingAndEndHiring] failed:', error?.message, error);
    throw new Error(archiveErrorMessage(error, 'archive'));
  }
  return data as ArchiveListingResult;
}

export type UnarchiveListingResult = {
  listing_id: string;
  status: string;
  already_unarchived: boolean;
  detached: number;
};

// Returns the posting to Posted Jobs as closed and detaches every application
// on it from the employer's view (the students keep theirs).
export async function unarchiveListing(listingId: string): Promise<UnarchiveListingResult> {
  const { data, error } = await supabase.rpc('unarchive_listing', { p_listing_id: listingId });
  if (error || !data) {
    console.error('[unarchiveListing] failed:', error?.message, error);
    throw new Error(archiveErrorMessage(error, 'unarchive'));
  }
  return data as UnarchiveListingResult;
}

// Billing helpers (getEmployerBilling / getEmployerPayments / getListingUsage)
// were removed with the rest of the payment code for the pilot. The
// employer_billing and listing_payments tables still exist and are untouched;
// the readers live on the `payments-parked` branch.

// ---- Interview Schedules ----

export type InterviewStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'reschedule_requested'
  | 'cancelled'
  | 'completed';

export async function createInterview(opts: {
  applicationId: string;
  employerId: string;
  studentId: string;
  listingId: string;
  scheduledAt: string;
  durationMinutes: number;
  notes?: string;
  format?: InterviewFormat;
  meetingUrl?: string | null;
  timeZone?: string;
}) {
  const res = await fetch('/api/interviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to create interview');
  }
  return res.json();
}

export async function getEmployerInterviews(employerId: string) {
  const { data, error } = await supabase
    .from('interview_schedules')
    .select(`
      *,
      application:applications(id, status),
      listing:internship_listings(id, title),
      student:students(
        id, major, graduation_year, user_id,
        profile:profiles!inner(full_name, email, avatar_url)
      )
    `)
    .eq('employer_id', employerId)
    .order('scheduled_at', { ascending: true });
  if (error) return [];
  return data ?? [];
}

export async function getStudentInterviews(studentId: string) {
  const { data, error } = await supabase
    .from('interview_schedules')
    .select(cardSelect(`
      *,
      application:applications(id, status),
      listing:internship_listings(id, title),
      employer:employers(${await employerCardColumns(supabase, ['id', 'user_id'])})
    `))
    .eq('student_id', studentId)
    .order('scheduled_at', { ascending: true });
  if (error) return [];
  return data ?? [];
}

export async function getInterviewById(interviewId: string) {
  const { data, error } = await supabase
    .from('interview_schedules')
    .select(cardSelect(`
      *,
      application:applications(id, status),
      listing:internship_listings(id, title),
      employer:employers(${await employerCardColumns(supabase, ['id', 'user_id'])}),
      student:students(
        id, major, graduation_year, user_id,
        profile:profiles!inner(full_name, email, avatar_url)
      )
    `))
    .eq('id', interviewId)
    .single();
  if (error) return null;
  return data;
}

export async function respondToInterview(
  interviewId: string,
  action: 'accept' | 'decline' | 'reschedule',
) {
  const newStatus: InterviewStatus =
    action === 'accept' ? 'accepted'
    : action === 'decline' ? 'declined'
    : 'reschedule_requested';

  const { data, error } = await supabase
    .from('interview_schedules')
    .update({ status: newStatus })
    .eq('id', interviewId)
    .select(`*, application_id`)
    .single();
  if (error) throw error;

  // Responding does not move the candidate on the board. The employer owns
  // that decision (migrations/20260803_manual_pipeline_movement.sql), and a
  // student has no RLS write access to applications anyway. Writing
  // applications.status directly (as this used to) also never showed up:
  // status is a denormalized mirror of the stage label. The employer learns
  // the outcome from the notification below.

  // Notify the employer how the candidate responded.
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const recipient = await employerUserId((data as any).employer_id);
    const titleByAction = {
      accept: 'Interview accepted',
      decline: 'Interview declined',
      reschedule: 'Reschedule requested',
    } as const;
    if (user && recipient) {
      await createNotification({
        userId: recipient,
        actorId: user.id,
        type: 'interview',
        title: titleByAction[action],
        body:
          action === 'accept' ? 'A candidate accepted the interview invitation.'
          : action === 'decline' ? 'A candidate declined the interview invitation.'
          : 'A candidate requested a different interview time.',
        link: '/dashboard/employer/applications',
      });
    }
  } catch (e) {
    console.error('[respondToInterview] notification failed', e);
  }

  return data;
}

export async function cancelInterview(interviewId: string, cancelledBy: 'employer' | 'student') {
  const { data, error } = await supabase
    .from('interview_schedules')
    .update({
      status: 'cancelled',
      cancelled_by: cancelledBy,
      cancelled_at: new Date().toISOString(),
    })
    .eq('id', interviewId)
    .select()
    .single();
  if (error) throw error;

  // Notify the other party that the interview was cancelled.
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const notifyEmployer = cancelledBy === 'student';
    const recipient = notifyEmployer
      ? await employerUserId((data as any).employer_id)
      : await studentUserId((data as any).student_id);
    if (user && recipient) {
      await createNotification({
        userId: recipient,
        actorId: user.id,
        type: 'interview',
        title: 'Interview cancelled',
        body: `Your interview was cancelled by the ${cancelledBy}.`,
        link: notifyEmployer
          ? '/dashboard/employer/applications'
          : `/dashboard/student/interviews/${(data as any).id}`,
      });
    }
  } catch (e) {
    console.error('[cancelInterview] notification failed', e);
  }

  return data;
}

export async function rescheduleInterview(
  interviewId: string,
  fields: {
    scheduledAt: string;
    durationMinutes: number;
    notes?: string;
    format?: InterviewFormat;
    meetingUrl?: string | null;
    timeZone?: string;
  },
) {
  const res = await fetch(`/api/interviews/${interviewId}/reschedule`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to reschedule interview');
  }
  return res.json();
}

export async function sendRescheduleRequestMessage(opts: {
  senderUserId: string;
  receiverUserId: string;
  applicationId: string;
  body: string;
}) {
  const { error } = await supabase.from('messages').insert({
    sender_id: opts.senderUserId,
    receiver_id: opts.receiverUserId,
    application_id: opts.applicationId,
    body: opts.body,
  });
  if (error) throw error;
}

// ---- Interview scheduling handshake ----
// The employer proposes exact slots, the student picks one (tentative), the
// employer confirms it. Every write goes through /api/interviews/availability
// so the state machine in lib/interview-availability.ts is enforced in one
// place; the reads below are plain RLS-scoped selects.

// Step 1 — employer proposes time slots to a candidate.
export async function requestInterviewTimes(opts: {
  applicationId: string;
  windowStart: string;
  windowEnd: string;
  durationMinutes?: number;
  slots: AvailabilitySlot[];
  note?: string;
}) {
  const res = await fetch('/api/interviews/availability', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    // The employer's local day and zone — the server judges "not in the past"
    // in the employer's zone, and writes messages in it.
    body: JSON.stringify({
      ...opts,
      today: localToday(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to request a time');
  }
  return res.json() as Promise<AvailabilityRequest>;
}

// Step 2 — student picks one offered slot, or reports that none work.
export async function selectInterviewSlot(
  requestId: string,
  opts: { slotId?: string; note?: string; noneWork?: boolean },
) {
  const res = await fetch(`/api/interviews/availability/${requestId}/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...opts,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to save your pick');
  }
  return res.json() as Promise<AvailabilityRequest>;
}

// Step 3 — employer confirms the time the student selected.
export async function confirmInterviewTime(
  requestId: string,
  opts: {
    notes?: string;
    format?: InterviewFormat;
    meetingUrl?: string | null;
    timeZone?: string;
    meetingType?: MeetingType;
  },
) {
  const res = await fetch(`/api/interviews/availability/${requestId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to confirm the meeting');
  }
  return res.json() as Promise<AvailabilityRequest & { interview_id: string }>;
}

// Off-ramp — withdraw so a different window can be requested.
export async function withdrawInterviewRequest(requestId: string) {
  const res = await fetch(`/api/interviews/availability/${requestId}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error ?? 'Failed to withdraw the interview request');
  }
  return res.json() as Promise<AvailabilityRequest>;
}

// Every request this employer has open or closed, with the student's offered
// frames inlined so the board can render the picker without a second round trip.
export async function getEmployerAvailabilityRequests(employerId: string) {
  const { data, error } = await supabase
    .from('interview_availability_requests')
    .select('*, slots:interview_availability_slots(*)')
    .eq('employer_id', employerId)
    .order('requested_at', { ascending: false });
  if (error) return [];
  return (data ?? []) as AvailabilityRequest[];
}

// Everything the expanded candidate modal shows about scheduling for one
// application: the newest time request (with its slots) and the live interview.
export async function getApplicationScheduling(applicationId: string) {
  const [requestRes, interviewRes] = await Promise.all([
    supabase
      .from('interview_availability_requests')
      .select('*, slots:interview_availability_slots(*)')
      .eq('application_id', applicationId)
      .order('requested_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('interview_schedules')
      .select('*')
      .eq('application_id', applicationId)
      .in('status', ['pending', 'accepted', 'reschedule_requested'])
      .order('scheduled_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  return {
    request: (requestRes.data as AvailabilityRequest | null) ?? null,
    interview: (interviewRes.data as Record<string, unknown> | null) ?? null,
  };
}

// One application with everything an employer reviews in the expanded modal:
// the application itself (answers, resume, stage, listing) plus the
// candidate's profile, education, experience, skills and certifications.
export async function getApplicationForReview(applicationId: string) {
  const breakdown = (await applicationsHaveMatchBreakdown()) ? 'match_breakdown,' : '';
  const { data, error } = await supabase
    .from('applications')
    .select(cardSelect(`
      id, status, stage_id, match_score, ${breakdown} flagged_knockout, applied_at, updated_at,
      resume:student_resumes(id, name),
      answers:application_answers(
        id, answer_text, answer_options, storage_path,
        question:listing_questions(id, prompt, question_type, position)
      ),
      listing:internship_listings!inner(id, title, employer_id, industry, preferred_skills),
      stage:pipeline_stages!applications_stage_id_fkey(id, label, color_bg, color_text, position, stage_type),
      student:students!inner(id, user_id)
    `))
    .eq('id', applicationId)
    .maybeSingle();
  if (error || !data) return null;

  const one = <T,>(v: unknown): T => (Array.isArray(v) ? v[0] : v) as T;
  const row = data as Record<string, unknown>;
  const student = one<{ id: string; user_id: string }>(row.student);
  const profile = student ? await getStudentProfileForEmployer(student.id) : null;

  return {
    ...(row as { id: string; status: string; stage_id: string | null; match_score: number | null; flagged_knockout: boolean | null; applied_at: string; updated_at: string }),
    // The breakdown behind match_score, saved when the student applied. Null
    // on applications scored before the Nov 2026 formula.
    match_breakdown: ((row.match_breakdown as MatchResult | null | undefined)?.version === 2
      ? (row.match_breakdown as MatchResult)
      : null),
    resume: one<{ id: string; name: string } | null>(row.resume) ?? null,
    answers: ((row.answers ?? []) as Record<string, unknown>[])
      .map(a => ({ ...a, question: one(a.question) ?? null }))
      .sort((x, y) =>
        ((x.question as { position?: number } | null)?.position ?? 0)
        - ((y.question as { position?: number } | null)?.position ?? 0)) as Array<{
          id: string;
          answer_text: string | null;
          answer_options: string[] | null;
          storage_path: string | null;
          question: { id: string; prompt: string; question_type: string; position: number } | null;
        }>,
    listing: one<{ id: string; title: string; employer_id: string; industry: string | null; preferred_skills: string[] | null }>(row.listing),
    stage: one<PipelineStage | null>(row.stage) ?? null,
    student: student ? { id: student.id, user_id: student.user_id } : null,
    profile,
  };
}

export type ApplicationForReview = NonNullable<Awaited<ReturnType<typeof getApplicationForReview>>>;

// Every confirmed screening and interview — upcoming and past — for the
// Interviews page, which splits them by time with splitInterviewsByTime in
// lib/interview-join. 'completed' is a meeting the system has closed out; it
// belongs with the past ones.
const CONFIRMED_INTERVIEW_STATUSES = ['accepted', 'completed'];

// Employer side: the meetings this teammate owns (organizer_user_id). On a
// database without migrations/20261009_employer_proposed_interview_slots.sql
// that column doesn't exist, so fall back to every meeting the company has.
export async function getEmployerConfirmedInterviews(employerId: string, userId: string) {
  const select = `
    *,
    listing:internship_listings(id, title),
    student:students(id, user_id, profile:profiles!students_user_id_fkey(full_name, avatar_url))
  `;
  const base = () => supabase
    .from('interview_schedules')
    .select(select)
    .eq('employer_id', employerId)
    .in('status', CONFIRMED_INTERVIEW_STATUSES)
    .order('scheduled_at', { ascending: true });

  const mine = await base().eq('organizer_user_id', userId);
  const rows = mine.error ? (await base()).data : mine.data;
  return (rows ?? []) as Record<string, unknown>[];
}

// Student side: every confirmed meeting, upcoming and past.
export async function getStudentConfirmedInterviews(studentId: string) {
  const { data, error } = await supabase
    .from('interview_schedules')
    .select(cardSelect(`
      *,
      listing:internship_listings(id, title),
      employer:employers(${await employerCardColumns(supabase, ['id', 'user_id'])})
    `))
    .eq('student_id', studentId)
    .in('status', CONFIRMED_INTERVIEW_STATUSES)
    .order('scheduled_at', { ascending: true });
  if (error) return [];
  return (data ?? []) as Record<string, unknown>[];
}

// ---- Offers ----
// The record behind an "Offered" column. Created only by the pipeline's
// two-step confirmation, and moved to accepted/declined by the student.

export type OfferStatus = 'extended' | 'accepted' | 'declined' | 'withdrawn';

export type Offer = {
  id: string;
  application_id: string;
  employer_id: string;
  student_id: string;
  listing_id: string;
  status: OfferStatus;
  storage_path: string | null;
  note: string | null;
  extended_at: string;
  responded_at: string | null;
};

// An offer the student can still act on. Withdrawn and declined rows are
// history; 'accepted' stays live because both sides keep reading the letter.
export function isLiveOffer(status: OfferStatus) {
  return status === 'extended' || status === 'accepted';
}

// Employer step 2 of 2: the letter (optional) goes to the private bucket
// first, so a failed upload can't leave an offer row promising a document
// that isn't there. The caller moves the pipeline stage separately — the row
// records the offer, the column records where the employer filed them.
export async function extendOffer(opts: {
  applicationId: string;
  employerId: string;
  studentId: string;
  listingId: string;
  letter?: File | null;
  note?: string;
}): Promise<Offer> {
  let storagePath: string | null = null;
  if (opts.letter) {
    const isPdf = opts.letter.type === 'application/pdf'
      || opts.letter.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) throw new Error('The offer letter must be a PDF.');
    const path = `offer-letters/${opts.applicationId}/${Date.now()}.pdf`;
    const { error: uploadError } = await supabase.storage
      .from('applicant-docs')
      .upload(path, opts.letter, { upsert: false, contentType: 'application/pdf' });
    if (uploadError) throw uploadError;
    storagePath = path;
  }

  const { data, error } = await supabase
    .from('offers')
    .insert({
      application_id: opts.applicationId,
      employer_id: opts.employerId,
      student_id: opts.studentId,
      listing_id: opts.listingId,
      storage_path: storagePath,
      note: opts.note?.trim() || null,
      status: 'extended',
    })
    .select()
    .single();
  if (error) throw error;

  const offer = data as Offer;

  // Tell the student in the same breath, two ways. The bell is the alert; the
  // inbox message is the durable copy — it stays in the thread with this
  // employer, can be replied to, and is where a student will go looking for
  // the offer a week later. Both are best-effort: a failed notification must
  // not undo a real offer.
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const [recipient, listingRes] = await Promise.all([
      studentUserId(opts.studentId),
      supabase.from('internship_listings').select('title').eq('id', opts.listingId).single(),
    ]);
    const listingTitle = listingRes.data?.title as string | undefined;
    if (user && recipient) {
      await createNotification({
        userId: recipient,
        actorId: user.id,
        type: 'offer',
        title: 'You have an offer',
        body: listingTitle
          ? `You're receiving an offer for "${listingTitle}". Review it and let them know.`
          : `You're receiving an offer. Review it and let them know.`,
        link: `/dashboard/student/applications?offer=${offer.id}`,
      });

      // The Inbox renders this as an offer card (messages.offer_id). The body
      // is the readable fallback the email notification sends, so it has to
      // stand on its own without the card.
      const noteLine = opts.note?.trim() ? `\n\n${opts.note.trim()}` : '';
      await sendMessage(
        user.id,
        recipient,
        `We'd like to offer you the ${listingTitle ? `${listingTitle} ` : ''}role. `
          + `You can review the offer and accept or decline it from your applications page.${noteLine}`,
        { offerId: offer.id },
      );
    }
  } catch (e) {
    console.error('[extendOffer] notification failed', e);
  }

  return offer;
}

// One offer with the company and role inlined — what the inbox card renders.
// RLS decides who gets a row back: the student it was made to, and the
// employer's team. Anyone else gets null.
export async function getOfferById(offerId: string) {
  const { data, error } = await supabase
    .from('offers')
    .select(cardSelect(`*, listing:internship_listings(id, title), employer:employers(${await employerCardColumns(supabase, ['id'])})`))
    .eq('id', offerId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const one = <T,>(v: unknown): T => (Array.isArray(v) ? v[0] : v) as T;
  return {
    ...(row as unknown as Offer),
    listing: one<{ id: string; title: string } | null>(row.listing) ?? null,
    employer: one<{ id: string; company_name: string; logo_url: string | null; icon_url?: string | null } | null>(row.employer) ?? null,
  };
}

export async function getEmployerOffers(employerId: string): Promise<Offer[]> {
  const { data, error } = await supabase
    .from('offers')
    .select('*')
    .eq('employer_id', employerId)
    .order('extended_at', { ascending: false });
  if (error) return [];
  return (data ?? []) as Offer[];
}

// Offers on this student's applications, with the company and role inlined so
// the applications page can render the card without a second round trip.
export async function getStudentOffers(studentId: string) {
  const { data, error } = await supabase
    .from('offers')
    .select(cardSelect(`*, listing:internship_listings(id, title), employer:employers(${await employerCardColumns(supabase, ['id'])})`))
    .eq('student_id', studentId)
    .order('extended_at', { ascending: false });
  if (error) return [];
  return (data ?? []).map((o) => {
    const row = o as Record<string, unknown>;
    const one = <T,>(v: unknown): T => (Array.isArray(v) ? v[0] : v) as T;
    return {
      ...(row as unknown as Offer),
      listing: one<{ id: string; title: string } | null>(row.listing) ?? null,
      employer: one<{ id: string; company_name: string; logo_url: string | null; icon_url?: string | null } | null>(row.employer) ?? null,
    };
  });
}

export type StudentOffer = Awaited<ReturnType<typeof getStudentOffers>>[number];

// The student's answer. RLS pins them to these two statuses, so a bad value
// comes back as zero rows rather than a silent success.
export async function respondToOffer(offerId: string, action: 'accept' | 'decline') {
  const status: OfferStatus = action === 'accept' ? 'accepted' : 'declined';
  const { data, error } = await supabase
    .from('offers')
    .update({ status, responded_at: new Date().toISOString() })
    .eq('id', offerId)
    .select('*, listing:internship_listings(title)')
    .single();
  if (error) throw error;

  // Send the employer back to the candidate's card, the same deep link the
  // new-applicant notification uses.
  try {
    const { data: { user } } = await supabase.auth.getUser();
    const recipient = await employerUserId((data as any).employer_id);
    const listingRow = (data as any).listing;
    const listingTitle = (Array.isArray(listingRow) ? listingRow[0]?.title : listingRow?.title) as string | undefined;
    const me = user ? await getProfile(user.id) : null;
    if (user && recipient) {
      await createNotification({
        userId: recipient,
        actorId: user.id,
        type: 'offer',
        title: action === 'accept' ? 'Offer accepted' : 'Offer declined',
        body: `${me?.full_name ?? 'A candidate'} ${action === 'accept' ? 'accepted' : 'declined'} your offer${listingTitle ? ` for "${listingTitle}"` : ''}.`,
        link: `/dashboard/employer/pipeline?listing=${(data as any).listing_id}&application=${(data as any).application_id}`,
      });
    }
  } catch (e) {
    console.error('[respondToOffer] notification failed', e);
  }

  return data as Offer;
}

// The request behind an inbox message. Returns null once it's been withdrawn
// out from under the student, so the card can say so instead of 409-ing.
export async function getAvailabilityRequest(requestId: string) {
  const { data, error } = await supabase
    .from('interview_availability_requests')
    .select(cardSelect(`
      *,
      slots:interview_availability_slots(*),
      listing:internship_listings(id, title),
      employer:employers(${await employerCardColumns(supabase, ['id'])})
    `))
    .eq('id', requestId)
    .maybeSingle();
  if (error || !data) return null;
  return data as AvailabilityRequest & {
    listing: { id: string; title: string } | null;
    employer: { id: string; company_name: string; logo_url: string | null; icon_url?: string | null } | null;
  };
}

// ---- Notifications ----

export type NotificationType =
  | 'message'
  | 'application_status'
  | 'new_application'
  | 'interview'
  | 'offer'
  | 'career_event';

export type NotificationRow = {
  id: string;
  user_id: string;
  actor_id: string | null;
  type: NotificationType;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: string;
  actor?: { full_name: string | null; avatar_url: string | null } | null;
};

// Human-readable labels for application statuses, used in notification copy.
export const APPLICATION_STATUS_LABELS: Record<string, string> = {
  applied: 'Applied',
  reviewed: 'Under Review',
  interviewing: 'Interviewing',
  offered: 'Offered',
  rejected: 'Not Selected',
};

// Creates a notification for `userId`, with the current user as the actor.
// Failures are logged but never thrown — a notification should never break
// the underlying action (sending a message, moving a pipeline card, etc.).
async function createNotification(opts: {
  userId: string;
  actorId: string;
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
}) {
  if (!opts.userId || opts.userId === opts.actorId) return;
  const { error } = await supabase.from('notifications').insert({
    user_id: opts.userId,
    actor_id: opts.actorId,
    type: opts.type,
    title: opts.title,
    body: opts.body ?? null,
    link: opts.link ?? null,
  });
  if (error) console.error('[createNotification]', error.message);
}

export async function getNotifications(userId: string, limit = 20): Promise<NotificationRow[]> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*, actor:profiles!notifications_actor_id_fkey(full_name, avatar_url)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return [];
  return (data ?? []) as NotificationRow[];
}

export async function getUnreadNotificationCount(userId: string) {
  const { count, error } = await supabase
    .from('notifications')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('read', false);
  if (error) return 0;
  return count ?? 0;
}

export async function markNotificationRead(notificationId: string) {
  await supabase.from('notifications').update({ read: true }).eq('id', notificationId);
}

export async function markAllNotificationsRead(userId: string) {
  await supabase
    .from('notifications')
    .update({ read: true })
    .eq('user_id', userId)
    .eq('read', false);
}

export async function joinWaitlist(opts: {
  email: string;
  fullName: string;
  role: 'student' | 'employer' | 'other';
}) {
  const { error } = await supabase.from('waitlist').insert({
    email: opts.email.trim().toLowerCase(),
    full_name: opts.fullName.trim(),
    role: opts.role,
  });
  return { error };
}

// The homepage "Get internship alerts" form. Same table as the waitlist — these
// are the same people, an address given so we can tell them when relevant roles
// go live — but with no name and no role, because the form asks for neither.
// Both columns are nullable; only `email` is NOT NULL and unique.
//
// A repeat address is a success, not an error: the person asked to hear from us
// and they already will. 23505 is Postgres' unique_violation.
export async function subscribeToInternshipAlerts(email: string) {
  const { error } = await supabase
    .from('waitlist')
    .insert({ email: email.trim().toLowerCase() });

  if (error && error.code !== '23505') return { error };
  return { error: null };
}

export type WaitlistEntry = {
  id: string;
  email: string;
  full_name: string | null;
  role: 'student' | 'employer' | 'other' | null;
  created_at: string;
};

// Reads every waitlist signup, newest first. RLS restricts this to profiles
// with role 'intern_first_admin' — non-admins get an empty result.
export async function getWaitlist(): Promise<WaitlistEntry[]> {
  const { data, error } = await supabase
    .from('waitlist')
    .select('id, email, full_name, role, created_at')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load waitlist:', error);
    return [];
  }
  return (data as WaitlistEntry[]) || [];
}

async function employerUserId(employerId: string): Promise<string | undefined> {
  const { data } = await supabase.from('employers').select('user_id').eq('id', employerId).single();
  return (data as any)?.user_id;
}

async function studentUserId(studentId: string): Promise<string | undefined> {
  const { data } = await supabase.from('students').select('user_id').eq('id', studentId).single();
  return (data as any)?.user_id;
}

// ---- Feedback (admin-only queue) ----
//
// Submitted via /api/feedback, reviewed at /dashboard/admin/feedback. RLS
// restricts SELECT/UPDATE to intern_first_admin, so these helpers return
// nothing useful for any other role.

export type FeedbackSubmission = {
  id: string;
  user_id: string | null;
  submitter_email: string | null;
  submitter_name: string | null;
  submitter_role: string | null;
  category: 'bug' | 'idea' | 'other';
  message: string;
  page_path: string | null;
  status: 'new' | 'reviewed' | 'resolved';
  admin_note: string | null;
  created_at: string;
  resolved_at: string | null;
};

export async function getFeedbackSubmissions(): Promise<FeedbackSubmission[]> {
  const { data, error } = await supabase
    .from('feedback_submissions')
    .select('id, user_id, submitter_email, submitter_name, submitter_role, category, message, page_path, status, admin_note, created_at, resolved_at')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load feedback:', error);
    return [];
  }
  return (data as FeedbackSubmission[]) || [];
}

export async function updateFeedbackStatus(
  id: string,
  status: 'new' | 'reviewed' | 'resolved',
) {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('feedback_submissions')
    .update({
      status,
      // Stamp who closed it and when, cleared if it's reopened.
      resolved_at: status === 'resolved' ? new Date().toISOString() : null,
      resolved_by: status === 'resolved' ? user?.id ?? null : null,
    })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as FeedbackSubmission;
}

// ----- GEO content engine (admin reads; writes go through /api/content/*) -----
// Admin-only RLS on both tables (migrations/20261111_content_articles.sql), so
// these simply return nothing for anyone else. Article edits and publishing
// go through PATCH /api/content/articles/[id] so the public pages revalidate.

export type { ContentArticle, ContentTopic };

export async function getContentTopics(): Promise<ContentTopic[]> {
  const { data, error } = await supabase
    .from('content_topics')
    .select('id, topic, target_query, audience, notes, status, last_error, created_at, updated_at')
    .order('created_at', { ascending: false });
  if (error) {
    console.error('Failed to load content topics:', error);
    return [];
  }
  return (data as ContentTopic[]) || [];
}

export async function addContentTopic(input: {
  topic: string;
  target_query?: string | null;
  audience: ContentAudience;
  notes?: string | null;
}): Promise<ContentTopic> {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('content_topics')
    .insert({
      topic: input.topic.trim(),
      target_query: input.target_query?.trim() || null,
      audience: input.audience,
      notes: input.notes?.trim() || null,
      created_by: user?.id ?? null,
    })
    .select('id, topic, target_query, audience, notes, status, last_error, created_at, updated_at')
    .single();
  if (error) throw new Error(error.message);
  return data as ContentTopic;
}

export async function setContentTopicStatus(id: string, status: 'queued' | 'skipped'): Promise<void> {
  const { error } = await supabase.from('content_topics').update({ status, last_error: null }).eq('id', id);
  if (error) throw new Error(error.message);
}

export async function deleteContentTopic(id: string): Promise<void> {
  const { error } = await supabase.from('content_topics').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function getContentArticles(): Promise<ContentArticle[]> {
  const { data, error } = await supabase
    .from('content_articles')
    .select(ARTICLE_COLUMNS)
    .order('updated_at', { ascending: false });
  if (error) {
    console.error('Failed to load content articles:', error);
    return [];
  }
  return (data as unknown as ContentArticle[]) || [];
}

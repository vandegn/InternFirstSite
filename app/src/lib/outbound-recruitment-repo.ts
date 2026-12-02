// Supabase implementation of OutboundRepo. Runs with the service-role client:
// employers can't read students who haven't applied to them under RLS, and
// Outbound is exactly "show me students who haven't applied yet". So every
// method here is only reached after outbound-recruitment-service.ts has checked
// the caller's company, role and listing, and it returns only what the match
// table needs — never a student's email.

import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  InviteRecipient,
  OutboundActor,
  OutboundCandidate,
  OutboundListing,
  OutboundRepo,
  SendRpcResult,
} from './outbound-recruitment-service';

const one = <T,>(v: unknown): T => (Array.isArray(v) ? v[0] : v) as T;

const LISTING_COLUMNS =
  'id, employer_id, title, status, outbound_enabled, archived_at, expires_at, description, requirements, key_responsibilities, industry, is_remote, is_hybrid, duration, preferred_skills, city, state, location, employers(company_name)';

function toListing(row: Record<string, unknown>): OutboundListing {
  const employer = one<{ company_name?: string } | null>(row.employers);
  return { ...(row as unknown as OutboundListing), company_name: employer?.company_name ?? 'An employer' };
}

export function createOutboundRepo(admin: SupabaseClient): OutboundRepo {
  return {
    async getActor(userId): Promise<OutboundActor | null> {
      const { data } = await admin
        .from('employer_members')
        .select('employer_id, role')
        .eq('user_id', userId)
        .eq('status', 'active')
        .maybeSingle();
      return data ? { employerId: data.employer_id, role: data.role } : null;
    },

    async getListing(listingId) {
      const { data } = await admin.from('internship_listings').select(LISTING_COLUMNS).eq('id', listingId).maybeSingle();
      return data ? toListing(data) : null;
    },

    async listOutboundListings(employerId) {
      const { data, error } = await admin
        .from('internship_listings')
        .select(LISTING_COLUMNS)
        .eq('employer_id', employerId)
        .eq('outbound_enabled', true)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []).map(toListing);
    },

    async countSends(listingIds) {
      if (listingIds.length === 0) return {};
      const { data, error } = await admin.from('outbound_sends').select('listing_id').in('listing_id', listingIds);
      if (error) throw new Error(error.message);
      const counts: Record<string, number> = {};
      for (const r of data ?? []) counts[r.listing_id] = (counts[r.listing_id] ?? 0) + 1;
      return counts;
    },

    async loadCandidates(listingId): Promise<OutboundCandidate[]> {
      const { data: students, error } = await admin
        .from('students')
        .select('id, major, bio, graduation_year, school_id, school_name, school_state, profile:profiles!students_user_id_fkey(full_name, avatar_url)')
        .eq('outbound_opt_in', true);
      if (error) throw new Error(error.message);
      if (!students?.length) return [];

      // Consent alone isn't enough: no current resume, no match.
      const optedIn = students.map((s) => s.id);
      const { data: resumes } = await admin
        .from('student_resumes')
        .select('student_id')
        .in('student_id', optedIn)
        .not('storage_path', 'is', null);
      const withResume = new Set((resumes ?? []).map((r) => r.student_id));
      const eligible = students.filter((s) => withResume.has(s.id));
      if (eligible.length === 0) return [];
      const ids = eligible.map((s) => s.id);

      // Everything the match score reads (lib/matching.ts). Equal-opportunity
      // answers are never loaded here.
      const [skills, experiences, organizations, certifications, surveys, applications, sends] = await Promise.all([
        admin.from('student_skills').select('student_id, name').in('student_id', ids),
        admin.from('student_experiences').select('student_id, type, title, organization, description, technologies').in('student_id', ids),
        admin.from('student_organizations').select('student_id, name, role, description').in('student_id', ids),
        admin.from('student_certifications').select('student_id, name').in('student_id', ids),
        admin
          .from('career_survey_responses')
          .select('student_id, industries, work_environments, preferred_durations, work_environment, preferred_duration, skills')
          .in('student_id', ids),
        admin.from('applications').select('student_id').eq('listing_id', listingId).is('detached_at', null).in('student_id', ids),
        admin.from('outbound_sends').select('student_id').eq('listing_id', listingId).in('student_id', ids),
      ]);

      const group = <T extends { student_id: string }>(rows: T[] | null) => {
        const m = new Map<string, T[]>();
        for (const r of rows ?? []) m.set(r.student_id, [...(m.get(r.student_id) ?? []), r]);
        return m;
      };
      const skillsBy = group(skills.data);
      const expBy = group(experiences.data);
      const orgBy = group(organizations.data);
      const certBy = group(certifications.data);
      const surveyBy = new Map((surveys.data ?? []).map((s) => [s.student_id, s]));
      const applied = new Set((applications.data ?? []).map((a) => a.student_id));
      const sent = new Set((sends.data ?? []).map((s) => s.student_id));

      return eligible.map((s) => {
        const profile = one<{ full_name?: string; avatar_url?: string | null } | null>(s.profile);
        const survey = surveyBy.get(s.id) ?? null;
        const skillNames = (skillsBy.get(s.id) ?? []).map((k) => k.name);
        return {
          studentId: s.id,
          name: profile?.full_name ?? 'Student',
          avatarUrl: profile?.avatar_url ?? null,
          schoolName: s.school_name,
          schoolState: s.school_state,
          graduationYear: s.graduation_year,
          applied: applied.has(s.id),
          alreadySent: sent.has(s.id),
          match: {
            major: s.major,
            bio: s.bio,
            graduation_year: s.graduation_year,
            school_id: s.school_id,
            school_name: s.school_name,
            school_state: s.school_state,
            skills: [...new Set([...skillNames, ...(survey?.skills ?? [])])],
            listed_skills: skillNames,
            experiences: (expBy.get(s.id) ?? []).map(({ type, title, organization, description, technologies }) => ({ type, title, organization, description, technologies })),
            organizations: (orgBy.get(s.id) ?? []).map(({ name, role, description }) => ({ name, role, description })),
            certifications: (certBy.get(s.id) ?? []).map(({ name }) => ({ name })),
            // loadCandidates only returns students with a current resume.
            has_resume: true,
            survey,
          },
        };
      });
    },

    async eligibleResumePath(studentId) {
      const { data: student } = await admin.from('students').select('outbound_opt_in').eq('id', studentId).maybeSingle();
      if (!student?.outbound_opt_in) return null;
      const { data } = await admin
        .from('student_resumes')
        .select('storage_path')
        .eq('student_id', studentId)
        .not('storage_path', 'is', null)
        .order('uploaded_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      return data?.storage_path ?? null;
    },

    async sendListing(a): Promise<SendRpcResult> {
      const { data, error } = await admin.rpc('send_outbound_listing', {
        p_listing_id: a.listingId,
        p_student_id: a.studentId,
        p_sender: a.senderId,
        p_idempotency_key: a.idempotencyKey,
        p_allowance: a.allowance,
        p_free_sends: a.freeSends,
        p_paid_price_cents: a.paidPriceCents,
        p_quoted_price_cents: a.quotedPriceCents,
        p_body: a.body,
      });
      if (error) throw new Error(error.message);
      return data as SendRpcResult;
    },

    async claimEmail(sendId) {
      const { data, error } = await admin.rpc('claim_outbound_email', { p_send_id: sendId });
      if (error) throw new Error(error.message);
      return data === true;
    },

    async markEmail(sendId, result) {
      await admin
        .from('outbound_sends')
        .update(result.ok
          ? { email_status: 'sent', email_sent_at: new Date().toISOString(), email_last_error: null }
          : { email_status: 'failed', email_last_error: result.error.slice(0, 500) })
        .eq('id', sendId);
    },

    async getInviteRecipient(sendId): Promise<InviteRecipient | null> {
      const { data } = await admin
        .from('outbound_sends')
        .select('listing_id, students(profile:profiles!students_user_id_fkey(full_name, email)), internship_listings(title, employers(company_name))')
        .eq('id', sendId)
        .maybeSingle();
      if (!data) return null;
      const student = one<{ profile: unknown } | null>(data.students);
      const profile = one<{ full_name?: string; email?: string } | null>(student?.profile);
      const listing = one<{ title?: string; employers?: unknown } | null>(data.internship_listings);
      const employer = one<{ company_name?: string } | null>(listing?.employers);
      if (!profile?.email || !listing?.title) return null;
      return {
        email: profile.email,
        name: profile.full_name ?? '',
        listingId: data.listing_id,
        listingTitle: listing.title,
        companyName: employer?.company_name ?? 'An employer',
      };
    },
  };
}

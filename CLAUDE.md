# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

InternFirstSite is a premium internship recruitment platform connecting students and employers. Built with Next.js 16, React 19, TypeScript, Tailwind CSS 4, and Supabase.

**Core principle: Closed ecosystem.** Everything happens on the platform — job listings, applications, interviews, and hiring. There are no external job links or off-platform redirects. Students apply in-platform, employers review and manage candidates in-platform, and all communication stays within InternFirst.

## Repository Structure

The Next.js application lives inside the `app/` subdirectory (not the repo root). All npm commands must be run from `app/`.

```
InternFirstSite/
├── app/                    # Next.js application root
│   ├── src/
│   │   ├── app/           # App Router pages and layouts
│   │   ├── components/    # Shared components
│   │   └── lib/           # Supabase client, helpers, and constants
│   ├── public/            # Static assets
│   ├── .env.local         # Supabase credentials
│   └── package.json
├── docs/
│   └── ROADMAP.md         # Spec alignment roadmap and deferred items
└── supabase/
    └── schema.sql         # Full database schema with RLS policies
```

## Common Commands

All commands run from `app/`:

```bash
cd app
npm run dev      # Start dev server
npm run build    # Production build
npm run start    # Production server
npm run lint     # ESLint
```

## Architecture

**Two user roles** drive the application: `student` and `employer`. Each role has its own dashboard (`/dashboard/student`, `/dashboard/employer`), role-specific registration fields, and database tables.

**Public pages:** `/about`, `/blog` (+ `/blog/[slug]` guides), `/faq`, `/career-resources`, `/contact` — marketing and informational pages outside the dashboard (`/home` 301s to `/`).

**Admin analytics:** `/dashboard/admin/analytics` reports first-party listing views, key CTA clicks, registration/application/posting funnels, daily activity, and existing-record totals. Browser events go through `/api/analytics/events`; completion events come from database triggers. Apply `migrations/20260916_product_analytics.sql` before deploying (adds `internship_listings.analytics_flow_id`). See `docs/product-analytics.md` for definitions and rollout.

**SEO / GEO:** `lib/ai-crawlers.ts` is the one place the AI-crawler policy lives (search/user bots always allowed, training bots behind `ALLOW_TRAINING_CRAWLERS`); `app/robots.ts` emits a rule per bot from it. `/llms.txt` (`app/llms.txt/route.ts`) is the llmstxt.org summary, rendered from `lib/brand-facts.ts` (the only facts the content agent may state about InternFirst — update it first when pricing/eligibility change), the FAQ (`(site)/home-faq-data.ts`, also served at `/faq` with FAQPage JSON-LD) and the published guides. **Content engine:** admins queue `content_topics` on `/dashboard/admin/content`; `POST /api/content/generate` (CRON_SECRET or admin session) runs `lib/content-generation.ts` — one Claude request per topic (`content-generation-claude.ts`, structured output against the schema in `lib/content-articles.ts`), validated, stored as a `content_articles` **draft**. Nothing publishes automatically: `PATCH /api/content/articles/[id]` is where an admin edits/publishes, and it revalidates `/blog`, `/blog/[slug]`, `/llms.txt` and the sitemap. Public pages read through the anon client, so RLS (published rows only) is the whole definition of "public". Pure rules + JSON-LD in `lib/content-articles.ts`, service seam in `content-generation.ts` (`ArticleWriter`, `ContentRepo`), repo in `-repo.ts`. Apply `migrations/20261111_content_articles.sql`; needs `ANTHROPIC_API_KEY`. See `docs/geo-seo.md`.

**Feedback:** the floating Feedback button on every student/employer dashboard page posts to `/api/feedback`, which writes a row to `feedback_submissions`. Admins review it at `/dashboard/admin/feedback` and mark items new → reviewed → resolved. Submitter email/name/role are snapshotted onto the row so feedback survives account deletion. RLS restricts reads to `intern_first_admin`; there is no recipient lookup and no email routing.

**Career events:** an auto-updating calendar at `/dashboard/student/events` (nav: "Career Events"). Admins register iCal feeds in `event_sources` on `/dashboard/admin/events`. Each feed is tagged to one school (campus events) or to a state, optionally with a city (local events). `/api/career-events/sync` pulls every active feed and upserts `career_events` by `(source_id, external_id)`. Each feed is isolated, so a broken one only sets its own `last_error`. Auth is `x-cron-secret` / `Bearer $CRON_SECRET` (hourly pg_cron in `migrations/20261009_career_events_cron.sql`) or an admin session. A student sees their own campus's events (`school_id` match), events in their school's state (no school, matching `state`), and online events (neither set). The same run sends bell notifications of type `career_event`: favorite reminders ~24h before start, and newly flagged major events. Every send claims a `career_event_notifications` row first, so nobody is notified twice. The sync never writes `is_major`. Pure logic (iCal reader, relevance, notification planning) lives in `lib/career-events.ts`, with the service/repo seam in `-service.ts`/`-repo.ts` and browser helpers in `-client.ts`. **Feed finder:** `/api/career-events/discover` (same auth; daily pg_cron in `migrations/20261117_feed_discovery_cron.sql`) takes each student school's domain from its students' `.edu` emails, tries the standard platform feed addresses (Engage, Localist, LiveWhale, The Events Calendar) and scans the school's events pages for `.ics` links and embeds (Trumba, 25Live). It **adds useful feeds as event sources itself**, tagged to the school, and pulls their events right away. There is no admin approval step. `planAutoAdd` sets the rules: whole-campus feeds (under half career-related) get the `CAREER_KEYWORDS` filter, feeds that would import nothing are skipped, and each site gets one feed. Every feed found is logged in `feed_candidates` (`approved` = added, `dismissed` = skipped, reason in `note`) and never re-added, so removing a source sticks. The student view shows the same title and start time once across a school's feeds. Pure rules in `lib/feed-discovery.ts`, flow/repo seam in `-service.ts`/`-repo.ts`. Apply `migrations/20261117_feed_discovery.sql` then `20261117_feed_discovery_auto_add.sql`. Apply `migrations/20261009_career_events.sql`. See `docs/career-events.md`.

**Route protection:** `src/app/dashboard/layout.tsx` wraps all dashboard routes with client-side auth checks. It verifies the user is logged in, has a profile, and is accessing the correct dashboard for their role. Unauthorized users get redirected to `/login`, `/register`, or their correct dashboard. There is no middleware — all checks run in a `useEffect`.

**Auth flow:** Supabase Auth (email/password + Google OAuth) → email verification required (Supabase built-in, skipped for OAuth) → `/auth/callback` server route creates profile + role data from `user_metadata` → role-based redirect to dashboard. Unverified users are redirected to `/verify-email`. `.edu` email required for students. Key auth helpers are in `src/lib/supabase.ts` (`getProfile`, `createProfileAndRoleData`, `isEduEmail`).

**Private applicant docs:** resumes and application file-answers live in the **private** `applicant-docs` Storage bucket (`resumes/<studentId>/…`, `application-files/<studentId>/…`); `student_resumes` and `application_answers` store `storage_path`, not URLs (`file_url` is legacy). All reads go through `GET /api/files/[kind]/[id]` (`kind` = `resume` | `application-answer` | `certification` | `offer`), which authorizes by selecting the row with the caller's RLS-scoped session and 302-redirects to a 60-second service-role signed URL — so a link is just `/api/files/resume/${id}`. There is intentionally no storage SELECT policy on the bucket. Logos, banners, and avatars stay in the public `images` bucket. See `docs/private-applicant-docs-plan.md`.

**Directory RLS (profiles / students / employers):** the browser queries Supabase directly with the public key, so these policies are the whole access control. Reads are decided by security-definer helpers in `migrations/20261023_tighten_directory_rls.sql`: `can_view_profile(user_id)` (own row, admins, message counterparts, applicants to your company, people at a company you applied to, teammates), `can_view_student(id)` (own, admins, employers with an attached application from that student, message counterparts) and `can_view_employer(id)` (approved companies, your own company, companies you applied to, admins). Logged-out visitors see approved employers only and only the public columns (`id, company_name, description, logo_url, icon_url, website, verification_status, verified, created_at` — a column-level grant, so never `select('*')` on employers from an anon client). Anything that needs more than that goes through a service-role route. `supabase/tests/directory_rls.sql` proves the rules on a disposable PostgreSQL database (`psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/directory_rls.sql`, fresh cluster or drop the `anon`/`authenticated` roles first). No third-party analytics or tracking SDK runs on the site; the only analytics is the first-party `/api/analytics/events`.

**Database:** Supabase PostgreSQL with RLS enabled on all tables. Core tables: `profiles`, `students`, `employers`, `internship_listings`, `applications`, `messages`, `student_skills`, `student_experiences`, `student_organizations`, `student_resumes`, `student_certifications`, `listing_views`, `saved_listings`, `student_application_archives`, `career_survey_responses`, `offers`. Schema is in `supabase/schema.sql`.

**Student profile split:** `student_experiences` is professional only (`internship`, `work`, `project`). Everything campus-side — Greek life, clubs, campus involvement — lives in `student_organizations`, which has an `is_current` flag so members don't have to invent an end date. Work experience is edited on `/dashboard/student/profile`, never in settings.

**My Applications tabs & student archive:** `/dashboard/student/applications` has three ARIA tabs — **Open** (not archived, not rejected), **Rejected** (rejected, not archived), **Archive** (everything the student archived, any status) — with per-tab totals and an Open-only status filter (`OPEN_STATUS_FILTER_OPTIONS`; the existing stage_type labels, never Rejected). Bucketing lives in the pure `lib/application-tabs.ts` (rejected = `stage.stage_type === 'rejected'`, legacy status text as fallback). Archiving is the student's private filing, stored as a row in `student_application_archives` (insert = archive, delete = restore) — never on `applications`, so students have no UPDATE on applications, archiving can't touch hiring status, employers can't see it, and an employer moving an archived application doesn't restore it. Restore lands in Open or Rejected by the *current* status. The dashboard home "My Applications" list hides archived rows and reveals an Archive action on hover/focus (always shown on touch, `.app-row` / `.app-row-action`); both views share `lib/use-application-archive.ts` (optimistic, one in-flight request per row, reverts + error toast on failure, Undo via `ArchiveToast`). `?status=<stage_type>` deep links map to tab + filter; `?tab=archive` opens a tab. Apply `migrations/20261009_student_application_archive.sql`.

**Certifications:** `student_certifications` holds one row per uploaded credential — the PDF plus the certification number an employer verifies against the issuer (Six Sigma belts, OSHA, CPR). Multiple per student, uploaded from the Certifications card on `/dashboard/student/profile` and shown to approved employers on `/dashboard/employer/students/[id]`. The file is a private applicant doc like a resume: `applicant-docs/certifications/<studentId>/…`, stored as `storage_path`, read only via `/api/files/certification/${id}`. PDF-only is enforced in `uploadCertification`, not just by the file input's `accept`.

**School selection:** students pick their institution from the Department of Education's approved list, bundled as `src/data/us-schools.json` and searched through `/api/schools` (same server-side-dataset pattern as `/api/locations`). `components/SchoolPicker.tsx` only ever commits a row from that list — typed text that wasn't selected is discarded on blur — and writes `students.school_id` / `school_name` / `school_state`. Required at student registration; editable afterwards from the profile hero. Not related to `students.university_id`, a dead FK from the removed university portal.

**Company icon on job cards:** `employers.icon_url` is the small square mark beside the company name on every posting card (student browse list and detail, My Applications, dashboard home, public `/internships`, and the employer's own previews). It is separate from `logo_url` (the full-size logo) and listing banners. `components/CompanyMark.tsx` is the one renderer: icon (centred, padded, `object-fit: contain`, never cropped) → legacy `logo_url` (cover, as before) → the company's first initial. Employers upload / replace / remove it from the "Company icon" field on `/dashboard/employer/account` (PNG, JPG, WebP, ≤2 MB, enforced in `handleIconChange`, stored in the public `images` bucket under `icons/<employerId>-<ts>.<ext>`). Cards read it through the embedded `employers(...)` select, so a change applies to every existing posting with nothing copied onto listings. The column list comes from `employerCardColumns()` (wrapped in `cardSelect()` for the type parser), which probes once per client whether `icon_url` exists and leaves it out until the migration has run — so deploying ahead of the migration only hides icons, it never breaks a job list. Registration can't take the upload (no session until the email is verified), so the field lives only on the Account page. Apply `migrations/20261023_company_icon.sql`.

**Default pipeline columns:** `seed_pipeline_stages_for_listing` seeds **Applied → Interviewing → Offered → Rejected** on every new posting (Rejected at position 1500, unlocked, same tokens as the "Rejected" preset); `migrations/20261023_default_rejected_stage.sql` also backfills a Rejected column onto existing postings that have none. `createStage` inserts new columns ahead of both Offered and Rejected.

**Listing sections:** the three core sections (Job Overview, Qualifications, Key Responsibilities) are all required, and their render order is stored in `internship_listings.section_order` (Qualifications first by default). `components/ListingCoreSections.tsx` owns both the editor and the read-only renderer — use `ListingCoreSectionsView` anywhere a listing is displayed so the employer preview can't drift from the real page.

**Employer team (multi-user employer accounts):** `employer_members` links users to a company with a role bundle from the six-role library (`master_admin`, `recruiting_lead`, `recruiter`, `hiring_manager`, `interviewer`, `approver`). The user who registers the company becomes its Master Admin (backfill + `trg_seed_master_admin`); one employer and one role per user. Master Admins invite teammates from `/dashboard/employer/team` (invites expire after 7 days, can be resent/revoked; accepted at `/join/[token]`, where the accepting login's email must match the invited email), change roles, and (de)activate members — a company must always keep one active Master Admin. Employer-side RLS resolves "my company" through `acting_employer_ids()` (active membership), not `employers.user_id`; `is_approved_employer` is membership-based too. Deactivation therefore cuts DB access immediately. Role capabilities (`ROLE_CAPABILITIES`) are enforced at the application layer, not per-role RLS. `lib/employer-team.ts` is the pure domain module (mirrors the interview-availability pattern: service seam in `-service.ts`, service-role Supabase repo in `-repo.ts`, routes under `/api/employer/team`). Every team action lands in the insert-only `employer_team_events` audit table. Billing tables stay keyed to the original account owner.

**Candidate application modal.** Employers expand a candidate into `components/CandidateApplicationModal.tsx` — a large centered, scrollable modal (match score + skill overlap, profile/education, experience, skills, resume/file answers/certifications, screening answers, category + scheduling status, actions). It's the same modal on the pipeline board (card click; `?listing=&application=` deep links open it), `/applications`, `/posted-jobs`, `/pipeline/all` and Upcoming Interviews. It loads its own data (`getApplicationForReview`, `getApplicationScheduling`); hosts add their stage control through `extraActions` (the board's "Move to" closes the modal and opens the usual move dialog, so the Offered gate still applies). Built on `components/DialogShell.tsx`, which stacks dialogs (Escape closes only the top one), ref-counts the scroll lock, and returns focus to the opener so the list position is kept.

**Interview scheduling — employer proposes, student picks, employer confirms.** Scheduling exists only for candidates whose pipeline column is a **Screening** (`stage_type = 'screening'`; the "Phone Screening" preset) or **Interview** (`'interviewing'`) category — `meetingTypeForStage` decides, with a label fallback for pre-migration "…Screening" columns stored as `reviewing`. One state, one primary action, computed by `employerSchedulingView` and shared by the modal and the card chip: **Request Time** → **Awaiting Student Selection** → "**Selected [date] at [time] [zone]**" banner + **Confirm Screening / Confirm Interview** → confirmed details. Request Time and a confirm action never show together; other categories show no scheduling actions. Step 1 (`RequestTimesModal`): the employer picks a meeting length (15/30/45/60), a date window, and availability ranges per date; each range is cut into back-to-back slots of exactly that length (`slotsForRange`: 1:00–3:00 PM at 30 min → 1:00, 1:30, 2:00, 2:30), any of which can be unticked. No Morning/Afternoon/Evening buckets. Step 2 (`AvailabilityRequestCard`, inline in `Inbox`): the student picks one slot — tentative. Step 3 (`ConfirmMeetingModal`): the employer confirms (choosing the format), which writes the `interview_schedules` row as `accepted` with `meeting_type` and `organizer_user_id` — or, if the application already has a live interview (a reschedule), **updates that row in place** so the one-active unique index is never hit. Confirming posts the final details (type, date, time + zone — plus the student's own time when it differs — duration, link/location) into the shared thread, and the meeting appears on both **Interviews** pages (`/dashboard/employer/interviews` — the logged-in teammate's meetings via `organizer_user_id`, each opening the candidate modal — and `/dashboard/student/interviews`). Each page has **Upcoming** and **Past** tabs (split client-side by `splitInterviewsByTime`), and every upcoming card carries a **Join** button — the InternFirst room, the employer's own link in a new tab, or nothing for a phone screen — built by `joinAction` in `lib/interview-join.ts`, which also owns the one join-window rule (opens 10 min before, closes 30 min after the end) that the video room and dashboards import. Every time shown carries its zone (viewer's local zone). State lives in `interview_availability_requests.status`: `requested → awaiting_student → awaiting_employer → scheduled`, with `no_availability` (none of the slots work) and `cancelled` (employer withdraws, e.g. can't make the pick) as terminal off-ramps; a partial unique index allows one live request per application. Apply `migrations/20261009_employer_proposed_interview_slots.sql` (adds the `screening` stage_type, request/interview columns, and the employer slot-insert RLS) — until then Request Time returns a "needs the 20261009 migration" error and the rest of the app keeps working. The old direct "Schedule interview" modal is gone; `/api/interviews` POST and `/api/interviews/[id]/reschedule` remain, and reschedule resolves the application's live row server-side (`lib/interview-reschedule.ts`).

**Video room.** `/dashboard/{student,employer}/interviews/[id]` (`InterviewRoom`) opens 10 minutes before `scheduled_at` and stays open until 30 minutes after the meeting's end — someone who arrives early sees "Almost time" and the page re-checks by itself (a timer set for the opening minute, then once a minute) and joins without a reload; `/api/livekit/token` enforces the same window server-side. The token route reads the interview row with no embedded joins — `employers` has two FKs into `profiles` (`user_id`, `reviewed_by`), so an embedded `profiles` join is ambiguous and PostgREST rejects the request, which used to surface as "Something went wrong / Interview not found" on both sides. Any active teammate of the hiring company (not only the account owner) can host. The student dashboard's pending-invite banner hides invitations whose proposed time has already passed.

**Interview format.** The confirm step asks how the interview happens via `InterviewFormatPicker`: `internfirst` (the LiveKit room, default), `external_link` (the employer's own URL), or `phone` (the student is asked in chat for their number). Stored on `interview_schedules.format` / `meeting_url`; rules and message wording (`buildConfirmedMeetingMessage`, `buildInterviewFormatMessage`) live in `lib/interview-format.ts`. Join buttons open the external link in a new tab and are hidden for phone screens; `InterviewRoom` shows the details instead of the video room. Requires `migrations/20261008_interview_format.sql`.

**Inbox scrolling.** The thread scrolls to the bottom once when a conversation first loads and after the user's own send — never on the 5-second poll, which used to yank students out of the slot picker.

**The pipeline board only moves by hand.** Scheduling an interview, requesting a time, a student picking one, and a student declining an invite all leave the candidate's column alone — they create the interview and its notifications, nothing more. The triggers that used to move cards (`trg_sync_stage_on_interview_created`, `trg_sync_stage_on_availability_requested`, `trg_sync_stage_on_interview_closed`) are dropped in `migrations/20260803_manual_pipeline_movement.sql`; their functions survive so recreating the triggers is the whole revert. Interview state shows on the card as a chip; where the card *sits* is the employer's statement, not a side effect.

**Offers — the two-step gate on the Offered column.** Dropping a candidate into a stage whose `stage_type` is `offered` confirms twice: the usual move dialog (its button reads "Continue"), then `ExtendOfferModal`, which is what actually sends it. The second step writes an `offers` row, optionally uploads a PDF offer letter, and notifies the student — the generic "Application update" bell entry is suppressed for this move (`updateApplicationStage(..., { notify: false })`) so the offer notification stands alone. The student sees an offer panel on `/dashboard/student/applications` with the letter and Accept/Decline (declining asks again); their answer notifies the employer, deep-linked back to the candidate's card. `offers.status` runs `extended → accepted | declined`, with `withdrawn` as the employer's off-ramp; a partial unique index allows one live offer per application, so a candidate dragged out of Offered and back is just moved, not re-offered. Letters live in `applicant-docs/offer-letters/<applicationId>/`, read through `/api/files/offer/[id]`. The stage dropdowns on `/applications`, `/posted-jobs` and `/pipeline/all` disable offered columns ("send from Pipeline") so the gate can't be walked around.

**Archive/End Hiring and Unarchive (Posted Jobs).** A posting's header on `/dashboard/employer/posted-jobs` has a third action, **Archive/End Hiring** (`.btn-danger-strong`), behind a `ConfirmActionModal` with the exact product wording (`ARCHIVE_CONFIRM` / `UNARCHIVE_CONFIRM` in `lib/listing-archive.ts`). Confirming calls the `archive_listing_and_end_hiring(listing)` RPC — one security-definer transaction that checks `can_manage_employer_listings` (active member, approved company, role `master_admin`/`recruiting_lead`, i.e. `manage_listings`), locks the posting and its applications, moves every attached applicant whose stage isn't `stage_type 'offered'` into the posting's Rejected column (created from the "Rejected" preset if missing; already-rejected stay put), cancels their upcoming interviews / open availability requests, withdraws unanswered offers, sends the usual "Application update" bell entry, and sets `status='closed'`, `archived_at`. Students see it through the same application rows; their personal archive is untouched. Archived postings leave the normal list (only the **Archived** filter chip shows them), drop off the pipeline board, are read-only, and can't be reopened directly (`internship_listings_archived_is_closed`). A trigger refuses new applications and stage moves on an archived posting (it takes `FOR SHARE` on the listing, so an application racing the archive waits and is refused), and `archived_at` can only change through the RPCs. **Unarchive** (`unarchive_listing`) returns the posting as Closed and **detaches** its applications (`applications.detached_at`): students keep the record and final status, but the employer never sees them again — employer RLS on `applications` requires `detached_at is null`, policies that reach applicant data through `applications` inherit that, and offers / interviews / availability requests check `application_is_attached()`. `unique(student_id, listing_id)` is now the partial index `applications_one_attached_per_student_listing`, so after Reopen the same student can apply fresh; student-side lookups (`getApplicationStatus`, `getAppliedListingIds`) ignore detached rows, and the service-role availability repo refuses them. Rules are mirrored and tested in `lib/listing-archive.ts`. Apply `migrations/20261009_listing_archive_end_hiring.sql` (after the student archive migration).

`lib/interview-availability.ts` is the pure domain module — state machine, window/slot validation (`validateProposedSlots`, `validateSlotChoice`), slot generation, zone-aware formatting, and the employer visibility rules (`employerSchedulingView`, `primarySchedulingAction`) — imported by the API routes *and* every UI so the rules can't drift. `lib/interview-availability-service.ts` holds the server flow (`requestAvailability`, `selectInterviewSlot`, `confirmInterviewTime`, `cancelAvailabilityRequest`) against a narrow `AvailabilityRepo` seam (Supabase implementation in `-repo.ts`), which is what makes the flow testable end to end without a database. Routes live under `/api/interviews/availability` (`/respond` = student pick, `/confirm` = employer confirm). Components: `RequestTimesModal` (step 1), `AvailabilityRequestCard` (step 2), `ConfirmMeetingModal` (step 3), all opened from `CandidateApplicationModal`.

**Tests:** Vitest + Testing Library, run with `npm test` from `app/`. Covers the scheduling flow: `lib/interview-availability.test.ts` (domain rules, slot generation, visibility rules), `lib/interview-availability-flow.test.ts` (all three steps end to end through an in-memory repo that enforces the one-live-interview index, incl. reschedule-in-place), `lib/interview-reschedule.test.ts`, `components/interview-scheduling-ui.test.tsx` (button clicks through each step and the candidate modal's visibility rules). **Gotcha:** `globals.css` must be saved as UTF-8 **without a BOM**. A BOM makes Turbopack fail every build and dev page render with `Parsing CSS source code failed`, pointing at line 2 of Tailwind's expanded output — which reads like a Tailwind bug but isn't. Check with `head -c 3 app/src/app/globals.css | xxd` if that error reappears.

**Styling:** Global CSS variables in `globals.css` (primary color `#7B61FF`), Tailwind CSS utilities, and custom component classes (`.btn-*`, `.card-*`, `.stat-card`, `.dash-*`, `.listing-card`, `.avatar-dropdown`). Font: DM Sans.

**Path alias:** `@/*` maps to `./src/*` in tsconfig.

## Dashboard Routes

**Student** (`/dashboard/student`):
- `/internships` — browse and filter active listings; `/internships/[id]` — listing detail + apply
- `/applications` — track application statuses in Open / Rejected / Archive tabs
- `/profile` — manage profile, skills, experiences, organizations
- `/inbox` — in-platform messaging with employers
- `/interviews` — Interviews: Upcoming / Past tabs of confirmed screenings and interviews; upcoming cards carry the Join button (`/interviews/[id]` is the video room)
- `/events` — career events: campus + state + online events, calendar view, favorites, notification switches
- `/resources` — career resources hub (resume guide, interview tips, career articles)
- `/settings` — account settings

**Employer** (`/dashboard/employer`):
- `/listings/new` — create a new listing; `/listings/[id]/edit` — edit existing
- `/posted-jobs` — split-view of all posted listings; Archive/End Hiring, and an Archived filter with Unarchive
- `/applications` — review and manage candidate applications
- `/pipeline` — kanban board with per-listing customizable columns for moving candidates through hiring stages. Columns are added from `PIPELINE_STAGE_PRESETS` in `constants.ts` (a preset dropdown, not free text) so every board speaks the same recruitment flow and each column carries a truthful `stage_type`; add a row there to offer a new stage. Accepts `?listing=&application=` to open one candidate's application modal — that's where the "new applicant" and "candidate selected a time" notifications point.
- `/interviews` — Interviews: Upcoming / Past tabs of confirmed meetings owned by the logged-in teammate, each with a Join button and opening the candidate's application modal (`/interviews/[id]` is the video room)
- `/inbox` — in-platform messaging with students
- `/team` — team roster; Master Admins invite teammates, assign roles, (de)activate members
- `/account` — company account page
- `/settings` — account settings

**Admin** (`/dashboard/admin`): waitlist, `/analytics`, `/employers` (verification), `/events`, `/feedback`, `/content` (GEO topic queue + draft review/publish)

## Listing Flow

Employers create listings at `/dashboard/employer/listings/new`. Compensation uses a preset dropdown (e.g. "$15-20/hr", "Unpaid", "Stipend"). Industry is a required preset dropdown.

Students browse active listings at `/dashboard/student/internships` (filterable by industry pills) and view details at `/dashboard/student/internships/[id]`. The student dashboard shows a "Recommended for You" section based on the student's major-to-industry mapping.

All applications are in-platform: student clicks "Apply Now" → creates row in `applications` table → shows status (Applied, Under Review, Interviewing, Offered, Not Selected). Students can optionally attach a resume. There are no external application links.

## Career Goals Survey

The student dashboard shows a banner prompting students to complete a 5-step career goals survey (industries, work environment, duration, skills, career goals). Answers are stored in `career_survey_responses` (one row per student, upserted on retake). The banner hides when `completed_at` exists. Students can retake the survey from the "Career Preferences" section on the settings page, which pre-fills the modal with existing answers.

"Recommended for You" on the student dashboard is driven by the survey's `industries` column — not by `MAJOR_TO_INDUSTRIES`, and not hardcoded. Survey labels use a broader vocabulary than listing industries ("Finance & Banking" vs. "Finance"), so they must be translated through `surveyIndustriesToListingIndustries` in `constants.ts` before being compared to a listing. `MAJOR_TO_INDUSTRIES` remains a secondary signal inside `lib/matching.ts`. See `docs/superpowers/specs/2026-03-28-career-survey-storage-design.md` for full design.

Work environment and internship length are **ranked multi-selects** (`work_environments`, `preferred_durations` — ordered arrays, strongest first). The legacy scalar columns are kept in sync with element 1 by a DB trigger. Match scoring discounts each successive pick by 15% (floored at 0.4), so breadth doesn't inflate a score.

**Important:** This is the platform-owned career goals survey. It is separate from the university survey builder (a future feature where universities create custom surveys with targeting, scheduling, and analytics). The two systems are intentionally decoupled.

## Key Conventions

- Pages use `"use client"` directive — currently client-side heavy with Supabase JS calls
- Shared components in `src/components/`: `Header`, `Footer`, `RoleSelector` (public/auth pages), `DashboardShell` (dashboard layout wrapper), `Calendar`, `Inbox`, `Pagination`
- Each dashboard header shows a portal label (e.g. "Student Dashboard") next to the logo and an avatar dropdown with sign-out
- Dashboard nav links are role-scoped — no cross-role navigation
- `DASHBOARD_ROUTES` in `supabase.ts` maps roles to their dashboard paths
- CSS follows a pattern of global custom properties + component-scoped class names in `globals.css`

## Supabase Helpers (src/lib/supabase.ts)

- **Auth/Profile:** `getProfile`, `createProfileAndRoleData`, `isEduEmail`, `uploadImage`, `updateProfile`
- **Employers:** `getEmployerByUserId`, `getEmployerListings`, `getEmployerListingsWithStats`, `updateEmployer`, `getEmployerApplications`, `updateApplicationStatus`, `getEmployerStats`, `getEmployerUserIdByListingId`
- **Students:** `getStudentByUserId`, `updateStudent`, `getStudentApplications`, `getStudentStats`
- **Skills/Experiences/Orgs:** `getStudentSkills`, `addStudentSkill`, `removeStudentSkill`, `getStudentExperiences`, `addStudentExperience`, `updateStudentExperience`, `deleteStudentExperience`, `getStudentOrganizations`, `addStudentOrganization`, `updateStudentOrganization`, `deleteStudentOrganization`
- **Resumes:** `uploadResume`, `getStudentResumes`, `deleteResume`
- **Certifications:** `uploadCertification`, `getStudentCertifications`, `deleteCertification`
- **Listings:** `createListing`, `updateListing`, `getActiveListings`, `getListingById`, `getRecommendedListings`, `getListingViewCounts`, `trackListingView`
- **Applications:** `applyToListing`, `applyToListingWithResume`, `getApplicationStatus`
- **Saved listings (bookmarks):** `getSavedListingIds`, `saveListing`, `unsaveListing` — private to the student; saving never creates an application. `getSavedListingIds` only returns bookmarks on listings that are still active, unexpired and visible, so the "Saved (n)" count always equals the cards the Saved filter shows
- **Career Survey:** `getCareerSurvey`, `upsertCareerSurvey`
- **Messaging:** `getConversations`, `getMessagesWith`, `sendMessage`, `markMessagesAsRead`, `getUnreadCount`
- **Constants** (`src/lib/constants.ts`): `INDUSTRIES`, `MAJORS`, `MAJOR_TO_INDUSTRIES`, `SKILLS`, `PIPELINE_STAGE_PRESETS`

## Test Accounts

| Role | Email | Password |
|------|-------|----------|
| Student | chud@htn.edu | 111111 |
| Employer | chud@htn.org | 123456 |
| University | helen@unc.edu | 111111 |

## Known Limitations & Future Work

See `docs/ROADMAP.md` for the spec alignment roadmap and deferred items. See `docs/UNIVERSITY_PORTAL_ARCHIVE.md` for documentation of the removed university portal (halted per leadership decision 2026-03-27). Key items:
- Supabase Storage bucket for image uploads needs setup (`images` bucket, public)
- Employer accounts are multi-user via `employer_members` (one user = one company, one role); custom roles, permission bundles, access scopes, and per-role RLS are future work — see the employer-team section above

## Response Style

Keep every reply as short as possible and always talk like a caveman.

-- ============================================
-- RECRUITMENT METHODS: INBOUND AND OUTBOUND
-- ============================================
-- Spec: "InternFirst recruitment methods" developer handoff (SharePoint,
-- IF Documents/Website). Employers reach students two ways:
--
--   * Inbound  -- the listing is open in the Job Portal and anyone applies.
--   * Outbound -- a recruiter sends the listing to matched students who opted
--                 in and uploaded a resume. The student gets an "Inbound
--                 Listing" message and one invitation email.
--
-- Pilot: every send is free. The allowance (3 free + paid slots by listing
-- amount) is computed in lib/outbound-recruitment.ts and passed in by the
-- server; with no listing payments during the pilot every listing gets 10.
--
-- Inbound lock: the first explicit save (draft, schedule or publish) with
-- inbound on locks it on for good. Every row write is such a save, so the
-- trigger locks whenever inbound is on, and a locked row can't turn it off.
--
-- Run in the Supabase SQL Editor. Safe to re-run.

-- ----- listings -----
alter table internship_listings
  add column if not exists inbound_enabled boolean not null default true,
  add column if not exists outbound_enabled boolean not null default false,
  add column if not exists inbound_locked boolean not null default false;

alter table internship_listings
  drop constraint if exists internship_listings_has_recruitment_method;
alter table internship_listings
  add constraint internship_listings_has_recruitment_method
  check (inbound_enabled or outbound_enabled);

-- Every existing listing was saved with direct applications open.
update internship_listings set inbound_locked = true
where inbound_enabled and not inbound_locked;

create or replace function guard_listing_recruitment_methods()
returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.inbound_locked then
    if not new.inbound_enabled then
      raise exception 'Direct applications were open when this listing was saved, so they stay on.'
        using errcode = 'P0001';
    end if;
    new.inbound_locked := true;
  end if;
  if new.inbound_enabled then
    new.inbound_locked := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_listing_recruitment_methods on internship_listings;
create trigger trg_guard_listing_recruitment_methods
  before insert or update of inbound_enabled, outbound_enabled, inbound_locked on internship_listings
  for each row execute function guard_listing_recruitment_methods();

-- ----- students: consent + one-time notice -----
alter table students
  add column if not exists outbound_opt_in boolean not null default false,
  add column if not exists outbound_opt_in_at timestamptz,
  add column if not exists outbound_notice_dismissed_at timestamptz;

-- ----- sends -----
-- One row per listing sent to one student. Rows are never deleted by the app,
-- so the lifetime count per listing (free sends, allowance) survives edits and
-- toggling outbound off and on. student_id is nulled, not cascaded, when a
-- student deletes their account, so their send still counts.
create table if not exists outbound_sends (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references internship_listings(id) on delete cascade,
  employer_id uuid not null references employers(id) on delete cascade,
  student_id uuid references students(id) on delete set null,
  sent_by uuid references profiles(user_id) on delete set null,
  idempotency_key text not null unique,
  send_number integer not null,
  is_free boolean not null,
  price_cents integer not null default 0 check (price_cents >= 0),
  email_status text not null default 'queued'
    check (email_status in ('queued', 'sending', 'sent', 'failed')),
  email_attempts integer not null default 0,
  email_claimed_at timestamptz,
  email_sent_at timestamptz,
  email_last_error text,
  created_at timestamptz not null default now(),
  unique (listing_id, student_id)
);

create index if not exists idx_outbound_sends_listing on outbound_sends (listing_id);
create index if not exists idx_outbound_sends_student on outbound_sends (student_id);

alter table outbound_sends enable row level security;

drop policy if exists "Employers view their company's outbound sends" on outbound_sends;
create policy "Employers view their company's outbound sends"
  on outbound_sends for select to authenticated
  using (employer_id in (select acting_employer_ids(auth.uid())));

drop policy if exists "Students view outbound sends to them" on outbound_sends;
create policy "Students view outbound sends to them"
  on outbound_sends for select to authenticated
  using (student_id in (select id from students where user_id = auth.uid()));
-- No insert/update/delete policies: writes go through send_outbound_listing
-- and claim_outbound_email, which only the service role can call.

-- The invitation is a real message in the thread; the Inbox renders an
-- "Inbound Listing" card when this is set. Same shape as offer_id.
alter table messages
  add column if not exists outbound_send_id uuid references outbound_sends(id) on delete set null;
create index if not exists idx_messages_outbound_send on messages (outbound_send_id);

-- ----- who can see an outbound-only listing -----
create or replace function student_invited_to_listing(p_listing_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from outbound_sends s
    join students st on st.id = s.student_id
    where s.listing_id = p_listing_id and st.user_id = auth.uid()
  );
$$;
revoke all on function student_invited_to_listing(uuid) from public, anon;
grant execute on function student_invited_to_listing(uuid) to authenticated;

-- Outbound-only listings stay out of the Job Portal; only students they were
-- sent to can open them. Employers still see their own via
-- "Employers can view own listings".
drop policy if exists "Published listings are viewable by authenticated users" on internship_listings;
create policy "Published listings are viewable by authenticated users"
  on internship_listings for select to authenticated
  using (
    status in ('active', 'paused', 'closed')
    and employer_id in (select id from employers where verification_status = 'approved')
    and (inbound_enabled or student_invited_to_listing(id))
  );

do $$
begin
  if exists (
    select 1 from pg_policy
    where polrelid = 'internship_listings'::regclass
      and polname = 'Active listings are publicly viewable'
  ) then
    drop policy "Active listings are publicly viewable" on internship_listings;
    create policy "Active listings are publicly viewable"
      on internship_listings for select to anon
      using (
        status = 'active'
        and inbound_enabled
        and employer_id in (select id from employers where verification_status = 'approved')
      );
  end if;
end $$;

-- ----- applications on an outbound-only listing -----
create or replace function guard_application_recruitment_method()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_inbound boolean;
begin
  select inbound_enabled into v_inbound from internship_listings where id = new.listing_id;
  if v_inbound is false and not exists (
    select 1 from outbound_sends
    where listing_id = new.listing_id and student_id = new.student_id
  ) then
    raise exception 'This internship is invite-only.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function guard_application_recruitment_method() from public, anon, authenticated;

drop trigger if exists trg_guard_application_recruitment_method on applications;
create trigger trg_guard_application_recruitment_method
  before insert on applications
  for each row execute function guard_application_recruitment_method();

-- ----- the send -----
-- One transaction: re-checks the listing, the sender's role, the student's
-- consent and resume, and the allowance, then writes the send row and the
-- student's message together. The listing row lock serializes sends per
-- listing, so two recruiters can't both take the last slot. A repeated
-- idempotency key, or a second send of the same listing to the same student,
-- returns the existing send and writes nothing.
create or replace function send_outbound_listing(
  p_listing_id uuid,
  p_student_id uuid,
  p_sender uuid,
  p_idempotency_key text,
  p_allowance integer,
  p_free_sends integer,
  p_paid_price_cents integer,
  p_quoted_price_cents integer,
  p_body text
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_listing record;
  v_student_user uuid;
  v_existing outbound_sends;
  v_used integer;
  v_free boolean;
  v_price integer;
  v_send outbound_sends;
begin
  select * into v_existing from outbound_sends where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('outcome', 'duplicate', 'send_id', v_existing.id,
      'price_cents', v_existing.price_cents, 'send_number', v_existing.send_number);
  end if;

  select id, employer_id, status, outbound_enabled, archived_at, expires_at
    into v_listing
  from internship_listings where id = p_listing_id
  for update;
  if not found or not v_listing.outbound_enabled or v_listing.status <> 'active'
     or v_listing.archived_at is not null
     or (v_listing.expires_at is not null and v_listing.expires_at <= now()) then
    return jsonb_build_object('outcome', 'listing_unavailable');
  end if;

  if not exists (
    select 1 from employer_members m join employers e on e.id = m.employer_id
    where m.user_id = p_sender and m.employer_id = v_listing.employer_id
      and m.status = 'active'
      and m.role in ('master_admin', 'recruiting_lead', 'recruiter')
      and e.verification_status = 'approved'
  ) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select * into v_existing from outbound_sends
  where listing_id = p_listing_id and student_id = p_student_id;
  if found then
    return jsonb_build_object('outcome', 'duplicate', 'send_id', v_existing.id,
      'price_cents', v_existing.price_cents, 'send_number', v_existing.send_number);
  end if;

  select s.user_id into v_student_user
  from students s
  where s.id = p_student_id
    and s.outbound_opt_in
    and exists (select 1 from student_resumes r
                where r.student_id = s.id and r.storage_path is not null);
  if v_student_user is null then
    return jsonb_build_object('outcome', 'student_ineligible');
  end if;

  if exists (select 1 from applications
             where listing_id = p_listing_id and student_id = p_student_id
               and detached_at is null) then
    return jsonb_build_object('outcome', 'already_applied');
  end if;

  select count(*) into v_used from outbound_sends where listing_id = p_listing_id;
  if v_used >= p_allowance then
    return jsonb_build_object('outcome', 'allowance_exhausted', 'used', v_used);
  end if;

  v_free := v_used < p_free_sends;
  v_price := case when v_free then 0 else p_paid_price_cents end;
  if v_price <> p_quoted_price_cents then
    return jsonb_build_object('outcome', 'price_changed', 'price_cents', v_price,
      'send_number', v_used + 1);
  end if;

  insert into outbound_sends (listing_id, employer_id, student_id, sent_by,
    idempotency_key, send_number, is_free, price_cents)
  values (p_listing_id, v_listing.employer_id, p_student_id, p_sender,
    p_idempotency_key, v_used + 1, v_free, v_price)
  returning * into v_send;

  insert into messages (sender_id, receiver_id, body, outbound_send_id)
  values (p_sender, v_student_user, p_body, v_send.id);

  return jsonb_build_object('outcome', 'sent', 'send_id', v_send.id,
    'send_number', v_send.send_number, 'price_cents', v_price,
    'remaining', p_allowance - v_used - 1);
end;
$$;
revoke all on function send_outbound_listing(uuid, uuid, uuid, text, integer, integer, integer, integer, text)
  from public, anon, authenticated;
grant execute on function send_outbound_listing(uuid, uuid, uuid, text, integer, integer, integer, integer, text)
  to service_role;

-- ----- the invitation email: exactly-once claim -----
-- Returns true only to the caller that should send now. A claim older than
-- 10 minutes is treated as abandoned (the sender crashed mid-send).
create or replace function claim_outbound_email(p_send_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_claimed uuid;
begin
  update outbound_sends
     set email_status = 'sending',
         email_attempts = email_attempts + 1,
         email_claimed_at = now()
   where id = p_send_id
     and (email_status in ('queued', 'failed')
          or (email_status = 'sending' and email_claimed_at < now() - interval '10 minutes'))
  returning id into v_claimed;
  return v_claimed is not null;
end;
$$;
revoke all on function claim_outbound_email(uuid) from public, anon, authenticated;
grant execute on function claim_outbound_email(uuid) to service_role;

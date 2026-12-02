-- ============================================
-- Match breakdown saved with each application
-- ============================================
--
-- applications.match_score is the 0-100 match score, fixed when the student
-- applies (app/src/lib/matching.ts). This adds the breakdown behind that
-- score: the six factor values, which of the posting's skills the student
-- shows and where on the profile each was found, the experience entries that
-- counted, and the flags. The employer's candidate modal reads it so the
-- reasons shown always agree with the score next to them.
--
-- It is written by the student's own session at apply time, because that is
-- the only session that can read every input (an employer cannot read the
-- career survey). Equal-opportunity answers are never part of it.
--
-- Null on applications created before this column existed, and whenever
-- scoring failed. The app checks for the column before reading or writing it,
-- so deploying ahead of this migration only hides the breakdown.

alter table public.applications
  add column if not exists match_breakdown jsonb;

comment on column public.applications.match_breakdown is
  'Breakdown behind match_score (MatchResult, version 2 — app/src/lib/matching.ts), saved at apply time. Null on older applications.';

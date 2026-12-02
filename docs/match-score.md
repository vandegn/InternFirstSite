# Match score

How a student is scored against a posting. Implements "Internship Matching
Algorithm - Design Spec" (Nov 25, 2026; SharePoint, `IF Documents/Website/`).

```
MatchScore = round(20 + 80 x Fit)
Fit = 0.40 Skills + 0.18 Field + 0.15 Completeness
    + 0.12 Experience + 0.10 Logistics + 0.05 Interest
```

Each factor is graded 0 to 1. Bands: Strong 85-100, Good 70-84 (both green),
Possible 50-69 (amber), Weak under 50 (grey).

## Where it runs

| Place | What happens |
| --- | --- |
| A student applies | Scored with the student's own session and stored on `applications.match_score`, with the breakdown in `applications.match_breakdown`. Neither is recalculated later. |
| Employer lists (Applications, Pipeline) | Sort and colour by the stored score. |
| Candidate modal | Shows the stored breakdown (`components/MatchBreakdown.tsx`). |
| Outbound tab | Scored live for every opted-in student (`lib/outbound-recruitment-service.ts`). |
| Student dashboard | The "Complete your profile for better matching" notice uses the same completeness function as the score. |

"Recommended for You" is still driven by the survey's industries, not by this score.

## Files

| File | Holds |
| --- | --- |
| `lib/matching.ts` | The scoring code. `computeMatch` returns the full breakdown; `computeMatchScore` returns the number. |
| `lib/matching-settings.ts` | Every weight and threshold (`MATCH_SETTINGS`), and the bands. |
| `lib/matching-data.ts` | Skill aliases, parent links, substitute sets, families, written forms, everyday-word skills, generic title words, leadership words, state codes. |
| `lib/constants.ts` | `MAJOR_INDUSTRY_FIT` (Direct and Adjacent industries per major), `INDUSTRY_NEIGHBOURS`, `INDUSTRY_KEYWORDS`. |
| `lib/profile-completeness.ts` | The one six-section completeness function. |
| `public/skills.json` + `SKILLS` | The master skills list. |

Tune the score by editing the settings or the tables. `matching.test.ts` fails
if a table names a skill that isn't on the master list, puts a skill in two
families, or leaves a major out.

## The factors

**Skills (40%).** Each of the posting's preferred skills earns 1 point for a
direct match, 1/2 for a related one, 0 otherwise; only the student's best match
counts. `Skills = min(1, points / (0.8 x N))`. Direction matters: Tableau proves
Data Visualization (1), Data Visualization is only related to Tableau (1/2).
The student's skills are the Skills section and survey skills, plus any
master-list skill found in experience titles and descriptions, project tags,
certification names, organization roles and descriptions, and the bio. Text is
matched on whole phrases with loose word endings (audit / auditing). Names that
are also everyday words (Go, Swift, React...) are never read out of a sentence.

**Field (18%).** Major vs. the posting's industry: Direct 1.0, Adjacent 0.6,
Unrelated 0.25, major not in the table 0.6.

**Completeness (15%).** Complete sections / 6: Basics (school, major,
graduation year), About (bio of 100+ characters), Skills (5+ listed),
Experience (an internship, job or project with a description), Resume, Career
survey (industry, work environment and length answered).

**Experience (12%).** Every internship, job, project, certification and
organization gets type x relatedness. Types: internship 1.0, job 0.8, project
or leadership role 0.6, certification 0.5, member 0.3. Relatedness: 1.0 when
the entry shows a posting skill, shares a role word with the posting title
(Analyst / Analysis) or names the posting's industry; 0.7 when it shows a
related skill or names a neighbouring industry; otherwise 0.2.
`Experience = min(1, v1 + v2/2 + v3/4)` over the three best.

**Logistics (10%).** `0.4 Arrangement + 0.3 Length + 0.3 Location`.
Arrangement and length score 1.0 / 0.7 / 0.4 by where the student ranked the
posting's option; no survey is 0.5. Location: remote 1.0, same state as the
school 0.6, another state 0.3.

**Interest (5%).** Picked the posting's industry 1.0; not picked but a Direct
fit for the major 0.6; picked other industries 0.3; no survey 0.5.

**Missing data.** A field the *posting* lacks drops that factor (or that part of
Logistics) and the other weights are scaled up. Missing student evidence scores
0; a missing student preference scores 0.5.

**Flags** sit beside the score and never move it: "Needs sponsorship",
"Prefers remote / in person / hybrid" (the posting's arrangement is the
student's last choice), and "Based on N skills" (1-2 posting skills).

**Equal-opportunity answers are never read.** The only work-authorization
answer the scorer accepts is `requires_sponsorship`, and only for the flag.

## Known gaps

| Gap | Effect today |
| --- | --- |
| The profile has no Minor field. | `max(major, 0.8 x minor)` is implemented but nothing supplies a minor. |
| The school list has no city (`us-schools.json` is id / name / state / type). | Location can't tell "within 50 miles": a non-remote posting scores 0.6 in the school's state and 0.3 elsewhere. A posting in the school's own city scores 1.0 once `SCHOOL_CITIES` (or a `school_city`) is filled. |
| The posting form has no "Can you sponsor visas?" question, and employers can't read a student's sponsorship answer (by design, RLS). | The "Needs sponsorship" flag is implemented and tested but never shows. |
| The posting form doesn't require 3-10 preferred skills. | Postings without them are scored on skills read from their text, which are few and mostly soft skills ("Communication"). |
| No "Bloomberg Terminal", "R" or "C" on the master list. | They can't be matched. (R and C are in `SKILLS` and can be listed, but are never read out of text.) |
| `applications.match_breakdown` needs `migrations/20261201_match_breakdown.sql`. | Until it is applied, new applications store the score only and the modal shows the score without the breakdown. |
| Stored scores are not recalculated. | Applications made before the switch keep their old-formula score and have no breakdown. |

## Old vs. new on existing applications (Dec 1, 2026)

All 40 applications, scored on the students' current profiles. Read-only.

| | Strong 85+ | Good 70-84 | Possible 50-69 | Weak <50 | Mean |
| --- | --- | --- | --- | --- | --- |
| Stored score (old formula, at apply time) | 2 | 0 | 6 | 32 | 36.9 |
| Old formula, current profile | 3 | 1 | 7 | 29 | 40.5 |
| New formula | 3 | 5 | 6 | 26 | 49.7 |

At or above 70: 2 stored, 8 new. Five of the eight are one student on finance
and test postings. Two more are postings with no preferred skills whose text
yields a single skill ("Communication"), which is the thin-list case the
"Based on N skills" flag is for.

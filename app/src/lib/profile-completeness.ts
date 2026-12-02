// The one profile-completeness function. The match score's Completeness
// factor (lib/matching.ts) and the student dashboard's "Complete your profile
// for better matching" notice both call it, so a student whose notice is gone
// always gets full completeness credit and one who still sees it never does.
//
// Six sections, each worth the same. Certifications and organizations are
// deliberately not counted: many good students have neither, and requiring
// them would push people to add filler.

import { MATCH_SETTINGS } from './matching-settings';

export type CompletenessSectionKey = 'basics' | 'about' | 'skills' | 'experience' | 'resume' | 'survey';

export type CompletenessInput = {
  school_name: string | null | undefined;
  major: string | null | undefined;
  graduation_year: number | null | undefined;
  bio: string | null | undefined;
  /** Skills in the profile's Skills section only — not career-survey skills. */
  listedSkillCount: number;
  /** Internships, jobs and projects (student_experiences). */
  experiences: { type: string; description: string | null }[];
  hasResume: boolean;
  survey: {
    industries?: string[] | null;
    work_environments?: string[] | null;
    preferred_durations?: string[] | null;
    work_environment?: string | null;
    preferred_duration?: string | null;
  } | null;
};

export type CompletenessSection = {
  key: CompletenessSectionKey;
  label: string;
  /** What "complete" means, in the student's words. */
  requirement: string;
  complete: boolean;
};

export type ProfileCompleteness = {
  sections: CompletenessSection[];
  completeCount: number;
  total: number;
  /** completeCount / total, 0..1 — the Completeness factor. */
  value: number;
  isComplete: boolean;
};

const EXPERIENCE_TYPES = new Set(['internship', 'work', 'project']);

const filled = (v: string | null | undefined) => Boolean(v && v.trim());
const anyOf = (list: string[] | null | undefined, scalar: string | null | undefined) =>
  (list ?? []).some((v) => filled(v)) || filled(scalar);

export function profileCompleteness(input: CompletenessInput): ProfileCompleteness {
  const { minBioLength, minListedSkills } = MATCH_SETTINGS.completeness;
  const survey = input.survey;

  const sections: CompletenessSection[] = [
    {
      key: 'basics',
      label: 'Basics',
      requirement: 'School, major and graduation year',
      complete: filled(input.school_name) && filled(input.major) && Boolean(input.graduation_year),
    },
    {
      key: 'about',
      label: 'About',
      requirement: `A bio of at least ${minBioLength} characters`,
      complete: (input.bio ?? '').trim().length >= minBioLength,
    },
    {
      key: 'skills',
      label: 'Skills',
      requirement: `At least ${minListedSkills} skills`,
      complete: input.listedSkillCount >= minListedSkills,
    },
    {
      key: 'experience',
      label: 'Experience',
      requirement: 'An internship, job or project with a description',
      complete: input.experiences.some((e) => EXPERIENCE_TYPES.has(e.type) && filled(e.description)),
    },
    {
      key: 'resume',
      label: 'Resume',
      requirement: 'A resume uploaded',
      complete: input.hasResume,
    },
    {
      key: 'survey',
      label: 'Career survey',
      requirement: 'Industry, work-environment and internship-length answers',
      complete: Boolean(
        survey
        && (survey.industries ?? []).length > 0
        && anyOf(survey.work_environments, survey.work_environment)
        && anyOf(survey.preferred_durations, survey.preferred_duration)
      ),
    },
  ];

  const completeCount = sections.filter((s) => s.complete).length;
  return {
    sections,
    completeCount,
    total: sections.length,
    value: completeCount / sections.length,
    isComplete: completeCount === sections.length,
  };
}

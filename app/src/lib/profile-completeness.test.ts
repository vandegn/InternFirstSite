import { describe, expect, it } from 'vitest';
import { profileCompleteness, type CompletenessInput } from './profile-completeness';

const bio100 = 'x'.repeat(100);

const complete: CompletenessInput = {
  school_name: 'North Carolina State University',
  major: 'Finance',
  graduation_year: 2028,
  bio: bio100,
  listedSkillCount: 5,
  experiences: [{ type: 'project', description: 'Compared three funds.' }],
  hasResume: true,
  survey: { industries: ['Finance & Banking'], work_environments: ['hybrid'], preferred_durations: ['3_months'] },
};

const incompleteKeys = (input: CompletenessInput) =>
  profileCompleteness(input).sections.filter((s) => !s.complete).map((s) => s.key);

describe('profileCompleteness', () => {
  it('is 6 of 6 for a complete profile', () => {
    const c = profileCompleteness(complete);
    expect(c.completeCount).toBe(6);
    expect(c.total).toBe(6);
    expect(c.value).toBe(1);
    expect(c.isComplete).toBe(true);
    expect(c.sections.map((s) => s.label)).toEqual(['Basics', 'About', 'Skills', 'Experience', 'Resume', 'Career survey']);
  });

  it('is 0 of 6 for an empty profile', () => {
    const c = profileCompleteness({
      school_name: null, major: null, graduation_year: null, bio: null,
      listedSkillCount: 0, experiences: [], hasResume: false, survey: null,
    });
    expect(c.completeCount).toBe(0);
    expect(c.value).toBe(0);
    expect(c.isComplete).toBe(false);
  });

  it('needs school, major and graduation year for Basics', () => {
    expect(incompleteKeys({ ...complete, school_name: null })).toEqual(['basics']);
    expect(incompleteKeys({ ...complete, major: ' ' })).toEqual(['basics']);
    expect(incompleteKeys({ ...complete, graduation_year: null })).toEqual(['basics']);
  });

  it('needs a bio of at least 100 characters for About', () => {
    expect(incompleteKeys({ ...complete, bio: 'x'.repeat(99) })).toEqual(['about']);
    expect(incompleteKeys({ ...complete, bio: `${' '.repeat(60)}${'x'.repeat(60)}` })).toEqual(['about']);
  });

  it('needs at least 5 listed skills for Skills', () => {
    expect(incompleteKeys({ ...complete, listedSkillCount: 4 })).toEqual(['skills']);
    expect(profileCompleteness({ ...complete, listedSkillCount: 4 }).value).toBeCloseTo(5 / 6);
  });

  it('needs an internship, job or project with a description for Experience', () => {
    expect(incompleteKeys({ ...complete, experiences: [] })).toEqual(['experience']);
    expect(incompleteKeys({ ...complete, experiences: [{ type: 'work', description: '  ' }] })).toEqual(['experience']);
    expect(incompleteKeys({ ...complete, experiences: [{ type: 'internship', description: null }, { type: 'work', description: 'Ran the till.' }] })).toEqual([]);
  });

  it('needs a resume for Resume', () => {
    expect(incompleteKeys({ ...complete, hasResume: false })).toEqual(['resume']);
  });

  it('needs the industry, work-environment and length answers for Career survey', () => {
    expect(incompleteKeys({ ...complete, survey: null })).toEqual(['survey']);
    expect(incompleteKeys({ ...complete, survey: { ...complete.survey!, industries: [] } })).toEqual(['survey']);
    expect(incompleteKeys({ ...complete, survey: { ...complete.survey!, work_environments: [] } })).toEqual(['survey']);
    expect(incompleteKeys({ ...complete, survey: { ...complete.survey!, preferred_durations: [] } })).toEqual(['survey']);
    // Rows written before the ranked arrays existed only have the scalars.
    expect(incompleteKeys({
      ...complete,
      survey: { industries: ['Technology'], work_environment: 'remote', preferred_duration: '3_months' },
    })).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import SKILL_CATALOG from '../../public/skills.json';
import { INDUSTRIES, INDUSTRY_KEYWORDS, INDUSTRY_NEIGHBOURS, MAJORS, MAJOR_INDUSTRY_FIT, SKILLS } from './constants';
import {
  EVERYDAY_WORD_SKILLS,
  EXACT_FORM_SKILLS,
  SKILL_ALIASES,
  SKILL_FAMILIES,
  SKILL_PARENTS,
  SKILL_SUBSTITUTES,
  SKILL_WRITTEN_FORMS,
  STRONGER_SKILLS,
} from './matching-data';
import { MATCH_SETTINGS, matchBand } from './matching-settings';
import {
  compareSkills,
  computeMatch,
  computeMatchScore,
  findSkillsInText,
  type MatchListingInput,
  type MatchStudentInput,
} from './matching';

const FIN = 'Financial Services & Insurance';
const TECH = 'Technology, Software & IT Services';

// ---- The spec's sample posting ----
const analystPosting: MatchListingInput = {
  title: 'Financial Analyst Intern',
  description: null,
  requirements: null,
  key_responsibilities: null,
  industry: FIN,
  is_remote: false,
  is_hybrid: true,
  duration: 'Summer',
  city: 'Raleigh',
  state: 'NC',
  preferred_skills: ['Microsoft Excel', 'Financial Modeling', 'Financial Analysis', 'Accounting', 'Microsoft PowerPoint'],
};

const softwarePosting: MatchListingInput = {
  ...analystPosting,
  title: 'Software Engineering Intern',
  industry: TECH,
  preferred_skills: ['Python', 'JavaScript', 'SQL', 'Git', 'React'],
};

// ---- Ben, the spec's worked example ----
const ben: MatchStudentInput = {
  major: 'Finance',
  graduation_year: 2028,
  school_name: 'North Carolina State University',
  school_state: 'NC',
  school_city: 'Raleigh',
  bio: 'Sophomore at NC State with a minor in economics. I like digging into how companies make money and I am looking for a summer role where I can learn from a great team.',
  skills: ['Communication', 'Financial Modeling', 'Microsoft Excel'],
  listed_skills: ['Communication', 'Financial Modeling', 'Microsoft Excel'],
  has_resume: true,
  experiences: [
    { type: 'internship', title: 'Internal Audit Intern', organization: 'Carolina Paper Co.', description: 'Tested controls and wrote up findings for the controller.', technologies: null },
    { type: 'work', title: 'Summer Camp Counselor', organization: 'Camp Pinewood', description: 'Looked after a cabin of twelve campers.', technologies: null },
    { type: 'project', title: 'Fund Analysis', organization: null, description: 'Compared three mutual funds over ten years.', technologies: 'Bloomberg, WRDS, Fidelity' },
  ],
  certifications: [{ name: 'Bloomberg certification' }],
  organizations: [
    { name: 'Friends Campus Ministries', role: 'Treasurer', description: 'Managed a $5k budget.' },
    { name: 'Finance Club', role: 'Member', description: null },
  ],
  // Assumed in the spec: Finance and Consulting; In-Person, then Hybrid, then
  // Remote; Summer ranked first.
  survey: {
    industries: ['Finance & Banking', 'Consulting'],
    work_environments: ['in_person', 'hybrid', 'remote'],
    preferred_durations: ['3_months'],
    work_environment: 'in_person',
    preferred_duration: '3_months',
  },
};

describe("Ben's worked example", () => {
  const result = computeMatch(ben, analystPosting);

  it('scores 89 for the financial analyst internship', () => {
    expect(result.total).toBe(89);
    expect(computeMatchScore(ben, analystPosting)).toBe(89);
    expect(result.band).toBe('strong');
  });

  it('earns 3 of 5 skill points, finding skills beyond the Skills section', () => {
    expect(result.skills.rows.map((r) => [r.skill, r.points])).toEqual([
      ['Microsoft Excel', 1],
      ['Financial Modeling', 1],
      ['Financial Analysis', 0.5],
      ['Accounting', 0.5],
      ['Microsoft PowerPoint', 0],
    ]);
    expect(result.skills.points).toBe(3);
    expect(result.factors.skills.value).toBeCloseTo(0.75);
    // Internal auditing comes from the internship title, Budgeting from the
    // treasurer role, Economics from the bio.
    expect(findSkillsInText('Internal Audit Intern')).toContain('Internal auditing');
    expect(findSkillsInText('Managed a $5k budget.')).toContain('Budgeting');
    expect(findSkillsInText(ben.bio)).toContain('Economics');
  });

  it('grades each experience entry by type and relatedness', () => {
    const byLabel = Object.fromEntries(result.experience.map((e) => [e.label, e]));
    expect(byLabel['Internal Audit Intern']).toMatchObject({ kind: 'internship', relatedness: 'close' });
    expect(byLabel['Internal Audit Intern'].value).toBeCloseTo(0.7);
    expect(byLabel['Fund Analysis']).toMatchObject({ kind: 'project', relatedness: 'direct' });
    expect(byLabel['Fund Analysis'].value).toBeCloseTo(0.6);
    expect(byLabel['Treasurer, Friends Campus Ministries']).toMatchObject({ kind: 'leadership', relatedness: 'close' });
    expect(byLabel['Treasurer, Friends Campus Ministries'].value).toBeCloseTo(0.42);
    expect(byLabel['Member, Finance Club']).toMatchObject({ kind: 'member', relatedness: 'direct' });
    expect(byLabel['Member, Finance Club'].value).toBeCloseTo(0.3);
    expect(byLabel['Summer Camp Counselor']).toMatchObject({ kind: 'job', relatedness: 'unrelated' });
    expect(byLabel['Summer Camp Counselor'].value).toBeCloseTo(0.16);
    expect(byLabel['Bloomberg certification']).toMatchObject({ kind: 'certification', relatedness: 'unrelated' });
    expect(byLabel['Bloomberg certification'].value).toBeCloseTo(0.1);
    // 0.70 + 1/2 (0.60) + 1/4 (0.42) = 1.105, capped at 1.
    expect(result.factors.experience.value).toBe(1);
  });

  it('matches the rest of the worked table', () => {
    expect(result.factors.field.value).toBe(1);
    expect(result.completeness.completeCount).toBe(5);
    expect(result.completeness.sections.find((s) => !s.complete)?.key).toBe('skills');
    expect(result.factors.logistics.value).toBeCloseTo(0.88);
    expect(result.factors.interest.value).toBe(1);
    expect(result.fit).toBeCloseTo(0.8633, 3);
  });

  it('gives the employer a readable breakdown', () => {
    expect(result.summary).toEqual([
      'Skills 3/5', 'Related internship', 'Finance major ✓', 'Hybrid (2nd choice)', 'Profile 5/6',
    ]);
    // A listed skill wins a tie; without it, the skill found in the internship shows where it came from.
    expect(result.skills.rows.find((r) => r.skill === 'Accounting')).toMatchObject({ matchedBy: 'Financial Modeling', source: 'listed' });
    const unlisted = computeMatch({ ...ben, skills: ['Communication'] }, analystPosting);
    expect(unlisted.skills.rows.find((r) => r.skill === 'Accounting')).toMatchObject({
      matchedBy: 'Internal auditing', source: 'internship', sourceEntry: 'Internal Audit Intern',
    });
    const points = Object.values(result.factors).reduce((sum, f) => sum + f.points, 0);
    expect(result.floor + points).toBeCloseTo(89.07, 1);
  });

  it('scores 45 for a software internship', () => {
    const software = computeMatch(ben, softwarePosting);
    expect(software.total).toBe(45);
    expect(software.factors.skills.value).toBe(0);
    expect(software.factors.field.value).toBe(0.25);
    expect(software.factors.experience.value).toBeCloseTo(0.31);
    expect(software.factors.interest.value).toBe(0.3);
    expect(software.factors.completeness.value).toBeCloseTo(result.factors.completeness.value!);
    expect(software.factors.logistics.value).toBeCloseTo(result.factors.logistics.value!);
    expect(software.band).toBe('weak');
  });

  it('reaches 99 once Financial Analysis and Microsoft PowerPoint are listed', () => {
    const skills = [...ben.skills, 'Financial Analysis', 'Microsoft PowerPoint'];
    expect(computeMatchScore({ ...ben, skills, listed_skills: skills }, analystPosting)).toBe(99);
  });
});

// The spec's table: "These sample applicants were run through the formula
// against a posting with 5 preferred skills." The spec doesn't give each
// applicant's logistics, so these share one setup that reproduces every row:
// the posting is in the school's city; rows without a survey score 0.5 on
// arrangement and length; rows with one ranked the arrangement first and the
// length third (Logistics 0.82).
describe('sample applicants', () => {
  const base: MatchStudentInput = {
    major: 'Biology',
    graduation_year: 2027,
    school_name: 'North Carolina State University',
    school_state: 'NC',
    school_city: 'Raleigh',
    bio: null,
    skills: [],
    experiences: [],
    survey: null,
    has_resume: false,
  };
  const unrelatedSkills = ['Adobe Photoshop', 'Video Editing', 'Canva'];
  const longBio = 'Third-year student who enjoys team projects, early mornings and a good spreadsheet. Looking for a summer role close to campus.';
  const surveyFor = (industries: string[]) => ({
    industries,
    work_environments: ['hybrid', 'in_person', 'remote'],
    preferred_durations: ['12_months', '6_months', '3_months'], // Summer is the third choice
    work_environment: 'hybrid',
    preferred_duration: '12_months',
  });
  const summerJob = { type: 'work', title: 'Lifeguard', organization: 'Cary Town Pool', description: 'Watched the main pool and taught lessons to kids.', technologies: null };
  const withListed = (s: MatchStudentInput): MatchStudentInput => ({ ...s, listed_skills: s.skills });

  it('bare minimum, other field: 33', () => {
    const s = withListed({ ...base, skills: unrelatedSkills });
    const r = computeMatch(s, analystPosting);
    expect(r.completeness.completeCount).toBe(1);
    expect(r.total).toBe(33);
  });

  it('bare minimum, right field: 44', () => {
    const s = withListed({ ...base, major: 'Finance', skills: unrelatedSkills });
    expect(computeMatchScore(s, analystPosting)).toBe(44);
  });

  it('right field, no matching skills: 56', () => {
    const s = withListed({
      ...base,
      major: 'Finance',
      bio: longBio,
      skills: [...unrelatedSkills, 'Public Speaking', 'Blender'],
      experiences: [summerJob],
      survey: surveyFor(['Finance & Banking']),
    });
    const r = computeMatch(s, analystPosting);
    expect(r.skills.points).toBe(0);
    expect(r.completeness.completeCount).toBe(5); // "mostly complete": no resume
    expect(r.experience[0]).toMatchObject({ kind: 'job', relatedness: 'unrelated' });
    expect(r.factors.logistics.value).toBeCloseTo(0.82);
    expect(r.total).toBe(56);
  });

  it('typical relevant applicant: 74', () => {
    const s = withListed({
      ...base,
      major: 'Finance',
      // Excel is direct (1); Budgeting is related to the three finance skills (1.5).
      skills: ['Microsoft Excel', 'Budgeting', ...unrelatedSkills],
      experiences: [summerJob],
      survey: surveyFor(['Finance & Banking']),
    });
    const r = computeMatch(s, analystPosting);
    expect(r.skills.points).toBe(2.5); // half the skill points
    expect(r.completeness.completeCount).toBe(4);
    expect(r.total).toBe(74);
    expect(r.band).toBe('good');
  });

  it('other field, but skilled: 71', () => {
    const s = withListed({
      ...base,
      bio: longBio,
      skills: ['Microsoft Excel', 'Financial Modeling', 'Public Speaking'],
      has_resume: true,
      experiences: [{ type: 'project', title: 'Stock Analysis', organization: null, description: 'Compared two companies for a class.', technologies: null }],
      survey: surveyFor(['Healthcare']),
    });
    const r = computeMatch(s, analystPosting);
    expect(r.skills.points).toBe(3); // 60% of the skill points
    expect(r.experience).toHaveLength(1);
    expect(r.experience[0]).toMatchObject({ kind: 'project', relatedness: 'direct' });
    expect(r.completeness.completeCount).toBe(5);
    expect(r.factors.interest.value).toBe(0.3);
    expect(r.total).toBe(71);
  });

  it('strong applicant: 96', () => {
    const s = withListed({
      ...base,
      major: 'Finance',
      bio: longBio,
      skills: ['Microsoft Excel', 'Financial Modeling', 'Financial Analysis', 'Microsoft PowerPoint', 'Public Speaking'],
      has_resume: true,
      experiences: [{ type: 'internship', title: 'Internal Audit Intern', organization: 'Carolina Paper Co.', description: 'Tested controls and wrote up findings.', technologies: null }],
      survey: surveyFor(['Finance & Banking']),
    });
    const r = computeMatch(s, analystPosting);
    expect(r.skills.points).toBe(4.5); // 90% of the skill points
    expect(r.factors.skills.value).toBe(1);
    expect(r.experience[0]).toMatchObject({ kind: 'internship', relatedness: 'close' });
    expect(r.completeness.isComplete).toBe(true);
    expect(r.total).toBe(96);
    expect(r.band).toBe('strong');
  });
});

describe('how two skills are compared', () => {
  const points = (student: string, posting: string) => compareSkills(student, posting).points;

  it('gives 1 point for the same skill under another name', () => {
    expect(points('Structured query language SQL', 'SQL')).toBe(1);
    expect(points('SQL', 'Structured query language SQL')).toBe(1);
    expect(points('Shell/Bash', 'UNIX Shell')).toBe(1);
    expect(points('microsoft excel', 'Microsoft Excel')).toBe(1);
  });

  it('is directional for a stronger version of a skill', () => {
    expect(points('Excel (Advanced)', 'Microsoft Excel')).toBe(1);
    expect(points('Microsoft Excel', 'Excel (Advanced)')).toBe(0.5);
  });

  it('is directional between a tool and the broad skill it proves', () => {
    expect(points('Tableau', 'Data Visualization')).toBe(1);
    expect(points('Data Visualization', 'Tableau')).toBe(0.5);
    expect(points('Machine Learning', 'PyTorch')).toBe(0.5);
    expect(points('PyTorch', 'Machine Learning')).toBe(1);
  });

  it('gives 1/2 point for substitutes and family members', () => {
    expect(points('Tableau', 'Power BI')).toBe(0.5);
    expect(points('Microsoft Power BI', 'Tableau')).toBe(0.5);
    expect(points('Financial Modeling', 'Financial Analysis')).toBe(0.5);
    expect(points('React', 'Vue.js')).toBe(0.5);
  });

  it('gives nothing for unrelated skills, including ones that share a word', () => {
    expect(points('Python', 'Adobe Photoshop')).toBe(0);
    expect(points('Google Sheets', 'Cascading style sheets CSS')).toBe(0);
    expect(points('Underwater Basket Weaving', 'Python')).toBe(0);
  });

  it('counts only the best match for each posting skill', () => {
    const student: MatchStudentInput = {
      major: null, bio: null, experiences: [], survey: null,
      skills: ['Power BI', 'Tableau', 'Data Visualization'],
    };
    const r = computeMatch(student, { ...analystPosting, preferred_skills: ['Tableau'] });
    expect(r.skills.rows).toHaveLength(1);
    expect(r.skills.rows[0]).toMatchObject({ points: 1, matchedBy: 'Tableau' });
  });

  it('merges duplicate names on the posting before counting', () => {
    const r = computeMatch(ben, { ...analystPosting, preferred_skills: ['SQL', 'Structured query language SQL', 'sql'] });
    expect(r.skills.count).toBe(1);
  });
});

describe('reading skills out of profile text', () => {
  it('matches whole phrases with loose word endings', () => {
    expect(findSkillsInText('Internal Audit Intern')).toContain('Internal auditing');
    expect(findSkillsInText('Managed budgets for two events')).toContain('Budgeting');
    expect(findSkillsInText('Built dashboards in Tableau and wrote SQL.')).toEqual(expect.arrayContaining(['Tableau', 'SQL']));
    expect(findSkillsInText('Deployed a Node.js API and a C++ service')).toEqual(expect.arrayContaining(['Node.js', 'C++']));
  });

  it('returns canonical names', () => {
    expect(findSkillsInText('Certified in Microsoft Power BI')).toContain('Power BI');
  });

  it('skips names that are also everyday words', () => {
    expect(findSkillsInText('I go the extra mile, react quickly and sketch ideas with swift logic and energy.')).toEqual([]);
    expect(findSkillsInText('Ruby was the head chef.')).toEqual([]);
  });

  it('does not match on shared words or loose forms of everyday words', () => {
    expect(findSkillsInText('Kept the spreadsheets in Google Sheets')).not.toContain('Cascading style sheets CSS');
    expect(findSkillsInText('Managed social media accounts at the farmers market')).not.toEqual(
      expect.arrayContaining(['Accounting'])
    );
    expect(findSkillsInText('Studied accounting and marketing')).toEqual(expect.arrayContaining(['Accounting']));
  });

  it('reads the way a skill is usually written, with its capitalisation', () => {
    expect(findSkillsInText('Proficiency in Excel and PowerPoint. Experience with Salesforce.')).toEqual([
      'Microsoft Excel', 'Microsoft PowerPoint', 'Salesforce software',
    ]);
    expect(findSkillsInText('I excel at teamwork')).not.toContain('Microsoft Excel');
  });

  it('never reads one- or two-letter names out of prose', () => {
    expect(findSkillsInText('Plan B, vitamin C and R&D')).toEqual([]);
  });

  it('counts a project tag that is exactly a skill name, even an everyday word', () => {
    const student: MatchStudentInput = {
      major: null, bio: null, survey: null, skills: [],
      experiences: [{ type: 'project', title: 'Chat server', description: null, technologies: 'Go, React, Redis' }],
    };
    const r = computeMatch(student, { ...softwarePosting, preferred_skills: ['Go', 'React', 'Redis'] });
    expect(r.skills.points).toBe(3);
    expect(r.skills.rows[0]).toMatchObject({ source: 'project tag', sourceEntry: 'Chat server' });
  });
});

describe('when data is missing', () => {
  const emptyStudent: MatchStudentInput = { major: null, bio: null, skills: [], experiences: [], survey: null };

  it('falls back to skills named in the posting text when none are preferred', () => {
    const posting: MatchListingInput = {
      ...analystPosting,
      preferred_skills: [],
      requirements: 'Comfortable with Microsoft Excel and financial modeling.',
      description: 'You will help with budgeting.',
    };
    const r = computeMatch(ben, posting);
    expect(r.skills.basedOn).toBe('text');
    expect(r.skills.rows.map((x) => x.skill)).toEqual(['Microsoft Excel', 'Financial Modeling', 'Budgeting']);
  });

  it('drops the Skills factor and scales the rest when the posting has no skills anywhere', () => {
    const posting: MatchListingInput = { ...analystPosting, preferred_skills: null };
    const r = computeMatch(ben, posting);
    expect(r.skills.basedOn).toBe('none');
    expect(r.factors.skills.value).toBeNull();
    expect(r.factors.skills.points).toBe(0);
    // Fit is divided by 0.60, the sum of the weights that were used.
    const others = 0.18 * 1 + 0.15 * (5 / 6) + 0.12 * r.factors.experience.value! + 0.1 * 0.88 + 0.05 * 1;
    expect(r.fit).toBeCloseTo(others / 0.6);
    expect(r.factors.field.weight).toBeCloseTo(0.18 / 0.6);
  });

  it('drops Field and Interest when the posting has no industry', () => {
    const r = computeMatch(ben, { ...analystPosting, industry: null });
    expect(r.factors.field.value).toBeNull();
    expect(r.factors.interest.value).toBeNull();
    const weights = Object.values(r.factors).reduce((sum, f) => sum + f.weight, 0);
    expect(weights).toBeCloseTo(1);
  });

  it('splits a missing length or location across the rest of Logistics', () => {
    const noLength = computeMatch(ben, { ...analystPosting, duration: null });
    expect(noLength.factors.logistics.value).toBeCloseTo((0.4 * 0.7 + 0.3 * 1) / 0.7);
    const noLocation = computeMatch(ben, { ...analystPosting, city: null, state: null });
    expect(noLocation.factors.logistics.value).toBeCloseTo((0.4 * 0.7 + 0.3 * 1) / 0.7);
  });

  it('scores missing student evidence 0 and a missing preference 0.5', () => {
    const r = computeMatch(emptyStudent, analystPosting);
    expect(r.factors.skills.value).toBe(0);
    expect(r.factors.experience.value).toBe(0);
    expect(r.factors.interest.value).toBe(0.5);
    expect(r.factors.completeness.value).toBe(0);
    // Arrangement and length 0.5 (no survey); location 0.5 (no school on file).
    expect(r.factors.logistics.value).toBeCloseTo(0.5);
    expect(r.total).toBeGreaterThanOrEqual(MATCH_SETTINGS.floor);
  });

  it('does not penalise a major that is not in the table yet', () => {
    expect(computeMatch({ ...ben, major: 'Undecided' }, analystPosting).factors.field.value).toBe(0.6);
    expect(computeMatch({ ...ben, major: 'Puppetry' }, analystPosting).factors.field.value).toBe(0.6);
  });
});

describe('the other factors', () => {
  it('grades field of study as direct, adjacent or unrelated', () => {
    const field = (major: string) => computeMatch({ ...ben, major }, analystPosting).factors.field.value;
    expect(field('Finance')).toBe(1);
    expect(field('Economics')).toBe(0.6);
    expect(field('Biology')).toBe(0.25);
  });

  it('uses the higher of the major and 0.8 x the minor', () => {
    const r = computeMatch({ ...ben, major: 'Biology', minor: 'Finance' }, analystPosting);
    expect(r.factors.field.value).toBeCloseTo(0.8);
    expect(r.field.viaMinor).toBe(true);
    expect(computeMatch({ ...ben, minor: 'Biology' }, analystPosting).factors.field.value).toBe(1);
  });

  it('grades location: remote 1.0, near school 1.0, same state 0.6, farther 0.3', () => {
    const location = (student: MatchStudentInput, posting: MatchListingInput) => {
      // Isolate location: arrangement and length both at 0.5 with no survey.
      const v = computeMatch({ ...student, survey: null }, posting).factors.logistics.value!;
      return (v - 0.4 * 0.5 - 0.3 * 0.5) / 0.3;
    };
    expect(location(ben, { ...analystPosting, is_remote: true, is_hybrid: false })).toBeCloseTo(1);
    expect(location(ben, analystPosting)).toBeCloseTo(1);
    expect(location({ ...ben, school_city: null }, analystPosting)).toBeCloseTo(0.6);
    expect(location(ben, { ...analystPosting, city: 'Charlotte' })).toBeCloseTo(0.6);
    expect(location(ben, { ...analystPosting, city: 'Austin', state: 'TX' })).toBeCloseTo(0.3);
    expect(location(ben, { ...analystPosting, city: null, state: null, location: 'Durham, NC' })).toBeCloseTo(0.6);
    // Schools are stored with the full state name, postings with the code.
    expect(location({ ...ben, school_city: null, school_state: 'North Carolina' }, analystPosting)).toBeCloseTo(0.6);
    expect(location({ ...ben, school_state: 'Texas' }, analystPosting)).toBeCloseTo(0.3);
  });

  it('grades interest from the survey', () => {
    const interest = (s: MatchStudentInput) => computeMatch(s, analystPosting).factors.interest.value;
    expect(interest(ben)).toBe(1);
    expect(interest({ ...ben, survey: { ...ben.survey!, industries: ['Technology'] } })).toBe(0.6);
    expect(interest({ ...ben, major: 'Biology', survey: { ...ben.survey!, industries: ['Technology'] } })).toBe(0.3);
    expect(interest({ ...ben, survey: null })).toBe(0.5);
  });

  it('combines the three best experience entries, each counting less', () => {
    const student: MatchStudentInput = {
      major: null, bio: null, skills: [], survey: null,
      experiences: [
        { type: 'work', title: 'Barista', description: null, technologies: null },
        { type: 'work', title: 'Lifeguard', description: null, technologies: null },
        { type: 'work', title: 'Dog walker', description: null, technologies: null },
        { type: 'work', title: 'Usher', description: null, technologies: null },
      ],
    };
    const r = computeMatch(student, analystPosting);
    expect(r.factors.experience.value).toBeCloseTo(0.16 + 0.08 + 0.04);
    expect(r.experience.filter((e) => e.counted)).toHaveLength(3);
  });
});

describe('flags', () => {
  const flags = (s: MatchStudentInput, l: MatchListingInput) => computeMatch(s, l).flags.map((f) => f.label);

  it('flags sponsorship only when the student needs it and the employer cannot sponsor', () => {
    expect(flags({ ...ben, requires_sponsorship: true }, { ...analystPosting, can_sponsor_visas: false })).toContain('Needs sponsorship');
    expect(flags({ ...ben, requires_sponsorship: true }, analystPosting)).not.toContain('Needs sponsorship');
    expect(flags({ ...ben, requires_sponsorship: true }, { ...analystPosting, can_sponsor_visas: true })).not.toContain('Needs sponsorship');
    expect(flags({ ...ben, requires_sponsorship: false }, { ...analystPosting, can_sponsor_visas: false })).not.toContain('Needs sponsorship');
  });

  it('never lets the sponsorship answer move the score', () => {
    const posting = { ...analystPosting, can_sponsor_visas: false };
    expect(computeMatchScore({ ...ben, requires_sponsorship: true }, posting))
      .toBe(computeMatchScore({ ...ben, requires_sponsorship: false }, posting));
  });

  it("flags a posting whose arrangement is the student's last choice", () => {
    expect(flags(ben, analystPosting)).toEqual([]); // Hybrid is Ben's 2nd choice
    expect(flags(ben, { ...analystPosting, is_remote: true, is_hybrid: false })).toContain('Prefers in person');
    const remoteOnly = { ...ben, survey: { ...ben.survey!, work_environments: ['remote'] } };
    expect(flags(remoteOnly, analystPosting)).toContain('Prefers remote');
  });

  it('labels a thin skills list', () => {
    expect(flags(ben, { ...analystPosting, preferred_skills: ['Microsoft Excel', 'Accounting'] })).toContain('Based on 2 skills');
    expect(flags(ben, { ...analystPosting, preferred_skills: ['Microsoft Excel'] })).toContain('Based on 1 skill');
    expect(flags(ben, { ...analystPosting, preferred_skills: ['Microsoft Excel', 'Accounting', 'SQL'] })).toEqual([]);
  });
});

describe('score bands', () => {
  it('maps scores to Strong / Good / Possible / Weak', () => {
    expect([100, 85].map(matchBand)).toEqual(['strong', 'strong']);
    expect([84, 70].map(matchBand)).toEqual(['good', 'good']);
    expect([69, 50].map(matchBand)).toEqual(['possible', 'possible']);
    expect([49, 20].map(matchBand)).toEqual(['weak', 'weak']);
  });

  it('keeps the factor weights summing to 1', () => {
    const sum = Object.values(MATCH_SETTINGS.weights).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1);
  });
});

// The tables are data: these checks keep a typo from silently turning a
// relationship off.
describe('data tables', () => {
  const master = new Set<string>([...(SKILL_CATALOG as string[]), ...SKILLS]);
  const canonicalNames = new Set(Object.keys(SKILL_ALIASES));

  it('uses skill names exactly as they appear on the master list', () => {
    const named = [
      ...Object.entries(SKILL_ALIASES).flatMap(([k, v]) => [k, ...v]),
      ...Object.entries(SKILL_PARENTS).flatMap(([k, v]) => [k, ...v]),
      ...Object.values(SKILL_SUBSTITUTES).flat(),
      ...Object.values(SKILL_FAMILIES).flat(),
      ...STRONGER_SKILLS.flatMap((p) => [p.stronger, p.satisfies]),
      ...EVERYDAY_WORD_SKILLS,
      ...EXACT_FORM_SKILLS,
      ...Object.keys(SKILL_WRITTEN_FORMS),
    ];
    expect(named.filter((n) => !master.has(n))).toEqual([]);
  });

  it('writes relationships with canonical names, never an alias', () => {
    const aliases = new Set(Object.values(SKILL_ALIASES).flat());
    const related = [
      ...Object.entries(SKILL_PARENTS).flatMap(([k, v]) => [k, ...v]),
      ...Object.values(SKILL_SUBSTITUTES).flat(),
      ...Object.values(SKILL_FAMILIES).flat(),
    ];
    expect(related.filter((n) => aliases.has(n) && !canonicalNames.has(n))).toEqual([]);
  });

  it('puts each skill in at most one family', () => {
    const all = Object.values(SKILL_FAMILIES).flat();
    expect(all.filter((n, i) => all.indexOf(n) !== i)).toEqual([]);
  });

  it('covers every major and only real industries', () => {
    const industries = new Set<string>(INDUSTRIES);
    const unmapped = MAJORS.filter((m) => !MAJOR_INDUSTRY_FIT[m]);
    expect(unmapped).toEqual(['Undecided', 'Other']);
    for (const [major, fit] of Object.entries(MAJOR_INDUSTRY_FIT)) {
      expect(MAJORS as readonly string[], major).toContain(major);
      expect(fit.direct.length, major).toBeGreaterThan(0);
      for (const i of [...fit.direct, ...fit.adjacent]) expect(industries.has(i), `${major}: ${i}`).toBe(true);
      expect(fit.direct.filter((i) => fit.adjacent.includes(i)), major).toEqual([]);
    }
    expect(Object.keys(INDUSTRY_KEYWORDS).sort()).toEqual([...INDUSTRIES].sort());
    for (const [a, list] of Object.entries(INDUSTRY_NEIGHBOURS)) {
      for (const b of list) expect(INDUSTRY_NEIGHBOURS[b], `${a} <-> ${b}`).toContain(a);
    }
  });
});

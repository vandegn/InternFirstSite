import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProfileCompletenessNotice from './ProfileCompletenessNotice';
import MatchBreakdown from './MatchBreakdown';
import { profileCompleteness, type CompletenessInput } from '@/lib/profile-completeness';
import { computeMatch, type MatchListingInput, type MatchStudentInput } from '@/lib/matching';

const completeProfile: CompletenessInput = {
  school_name: 'North Carolina State University',
  major: 'Finance',
  graduation_year: 2028,
  bio: 'x'.repeat(120),
  listedSkillCount: 5,
  experiences: [{ type: 'internship', description: 'Tested controls.' }],
  hasResume: true,
  survey: { industries: ['Finance & Banking'], work_environments: ['hybrid'], preferred_durations: ['3_months'] },
};

describe('ProfileCompletenessNotice', () => {
  it('shows the heading, progress and a link to each missing section', () => {
    const completeness = profileCompleteness({ ...completeProfile, listedSkillCount: 3, hasResume: false });
    render(<ProfileCompletenessNotice completeness={completeness} onOpenSurvey={() => {}} />);

    const notice = screen.getByTestId('profile-completeness-notice');
    expect(within(notice).getByRole('heading', { name: 'Complete your profile for better matching' })).toBeInTheDocument();
    expect(within(notice).getByText('4 of 6 sections complete')).toBeInTheDocument();
    expect(within(notice).getByRole('link', { name: /^Skills/ })).toHaveAttribute('href', '/dashboard/student/profile#skills');
    expect(within(notice).getByRole('link', { name: /^Resume/ })).toHaveAttribute('href', '/dashboard/student/profile#resumes');
    // Sections that are already complete aren't listed.
    expect(within(notice).queryByRole('link', { name: /^Basics/ })).not.toBeInTheDocument();
    expect(within(notice).queryByRole('link', { name: /^Experience/ })).not.toBeInTheDocument();
  });

  it('cannot be dismissed', () => {
    const completeness = profileCompleteness({ ...completeProfile, hasResume: false });
    render(<ProfileCompletenessNotice completeness={completeness} onOpenSurvey={() => {}} />);
    expect(screen.queryByRole('button', { name: /dismiss|close/i })).not.toBeInTheDocument();
  });

  it('opens the career survey in place', async () => {
    const onOpenSurvey = vi.fn();
    const completeness = profileCompleteness({ ...completeProfile, survey: null });
    render(<ProfileCompletenessNotice completeness={completeness} onOpenSurvey={onOpenSurvey} />);
    await userEvent.click(screen.getByRole('button', { name: /^Career survey/ }));
    expect(onOpenSurvey).toHaveBeenCalledTimes(1);
  });

  it('is gone at 6 of 6, and while the profile is still loading', () => {
    const { rerender } = render(
      <ProfileCompletenessNotice completeness={profileCompleteness(completeProfile)} onOpenSurvey={() => {}} />
    );
    expect(screen.queryByTestId('profile-completeness-notice')).not.toBeInTheDocument();
    rerender(<ProfileCompletenessNotice completeness={null} onOpenSurvey={() => {}} />);
    expect(screen.queryByTestId('profile-completeness-notice')).not.toBeInTheDocument();
    // It comes back when a section stops being complete.
    rerender(
      <ProfileCompletenessNotice
        completeness={profileCompleteness({ ...completeProfile, listedSkillCount: 4 })}
        onOpenSurvey={() => {}}
      />
    );
    expect(screen.getByText('5 of 6 sections complete')).toBeInTheDocument();
  });
});

describe('MatchBreakdown', () => {
  const posting: MatchListingInput = {
    title: 'Financial Analyst Intern',
    description: null,
    requirements: null,
    key_responsibilities: null,
    industry: 'Financial Services & Insurance',
    is_remote: true,
    is_hybrid: false,
    duration: 'Summer',
    preferred_skills: ['Microsoft Excel', 'Accounting'],
  };
  const student: MatchStudentInput = {
    major: 'Finance',
    bio: null,
    skills: ['Microsoft Excel'],
    experiences: [{ type: 'internship', title: 'Internal Audit Intern', description: 'Tested controls.', technologies: null }],
    survey: {
      industries: ['Finance & Banking'],
      work_environments: ['in_person', 'hybrid', 'remote'],
      preferred_durations: ['3_months'],
      work_environment: 'in_person',
      preferred_duration: '3_months',
    },
  };

  it('shows the score, band, flags, reasons and where each skill was found', () => {
    const breakdown = computeMatch(student, posting);
    render(<MatchBreakdown score={breakdown.total} breakdown={breakdown} />);

    const panel = screen.getByTestId('match-breakdown');
    expect(within(panel).getByText(`${breakdown.total}%`)).toBeInTheDocument();
    expect(within(panel).getByText(breakdown.summary.join(' · '))).toBeInTheDocument();
    expect(screen.getByTestId('match-flag-preference')).toHaveTextContent('Prefers in person');
    expect(screen.getByTestId('match-flag-thin_skills')).toHaveTextContent('Based on 2 skills');
    expect(within(panel).getByText('Listed')).toBeInTheDocument();
    expect(within(panel).getByText('Related: Internal auditing, from internship (Internal Audit Intern)')).toBeInTheDocument();
    for (const label of ['Skills', 'Field of study', 'Profile completeness', 'Experience', 'Logistics', 'Interest']) {
      expect(within(panel).getByRole('rowheader', { name: label })).toBeInTheDocument();
    }
  });
});

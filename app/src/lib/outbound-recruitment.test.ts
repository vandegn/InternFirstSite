import { describe, it, expect } from 'vitest';
import {
  paidSlotsForAmount,
  sendAllowance,
  quoteNextSend,
  classYearFor,
  filterAndSortMatches,
  validateRecruitmentMethods,
  canRecruitOutbound,
  buildInvitationMessage,
  type OutboundMatch,
} from './outbound-recruitment';

describe('send allowance', () => {
  it('follows the spec table', () => {
    expect(paidSlotsForAmount(0)).toBe(7);
    expect(paidSlotsForAmount(75_000)).toBe(7);
    expect(paidSlotsForAmount(75_001)).toBe(12);
    expect(paidSlotsForAmount(99_999)).toBe(12);
    expect(paidSlotsForAmount(100_000)).toBe(17);
    expect(paidSlotsForAmount(124_999)).toBe(17);
    expect(paidSlotsForAmount(125_000)).toBe(22);
    expect(paidSlotsForAmount(150_000)).toBe(27);
  });

  it('totals 10 / 15 / 20 / 25 sends', () => {
    expect(sendAllowance(75_000).total).toBe(10);
    expect(sendAllowance(99_999).total).toBe(15);
    expect(sendAllowance(100_000).total).toBe(20);
    expect(sendAllowance(125_000).total).toBe(25);
  });

  it('the $1,250 case: 1–3 free, 4–25 priced, 26 blocked', () => {
    const allowance = sendAllowance(125_000);
    const cpa = 1555;
    for (let used = 0; used < 3; used++) {
      expect(quoteNextSend(used, allowance, cpa)).toMatchObject({ allowed: true, isFree: true, priceCents: 0 });
    }
    for (let used = 3; used < 25; used++) {
      expect(quoteNextSend(used, allowance, cpa)).toMatchObject({ allowed: true, isFree: false, priceCents: cpa });
    }
    expect(quoteNextSend(25, allowance, cpa)).toMatchObject({ allowed: false, reason: 'allowance_exhausted' });
  });

  it('pilot: 10 sends per listing, all $0', () => {
    expect(sendAllowance().total).toBe(10);
    expect(quoteNextSend(5)).toMatchObject({ allowed: true, isFree: false, priceCents: 0, totalRemaining: 5, freeRemaining: 0 });
    expect(quoteNextSend(1)).toMatchObject({ freeRemaining: 2 });
    expect(quoteNextSend(10).allowed).toBe(false);
  });
});

describe('classYearFor', () => {
  const dec2026 = new Date(2026, 11, 1);
  const may2027 = new Date(2027, 4, 1);
  it('rolls over in August', () => {
    expect(classYearFor(2027, dec2026)).toBe('senior');
    expect(classYearFor(2028, dec2026)).toBe('junior');
    expect(classYearFor(2029, dec2026)).toBe('sophomore');
    expect(classYearFor(2030, dec2026)).toBe('freshman');
    expect(classYearFor(2027, may2027)).toBe('senior');
  });
  it('returns null outside the four years', () => {
    expect(classYearFor(2026, dec2026)).toBeNull();
    expect(classYearFor(2031, dec2026)).toBeNull();
    expect(classYearFor(null, dec2026)).toBeNull();
  });
});

describe('filterAndSortMatches', () => {
  const row = (name: string, matchScore: number, location: string, classYear: OutboundMatch['classYear']): OutboundMatch => ({
    studentId: name, name, avatarUrl: null, major: null, schoolName: null, location, graduationYear: null, classYear, matchScore, alreadySent: false,
  });
  const rows = [row('A', 72, 'North Carolina', 'junior'), row('B', 95, 'Virginia', 'senior'), row('C', 40, 'North Carolina', 'senior')];

  it('sorts by match, highest first', () => {
    expect(filterAndSortMatches(rows).map((r) => r.name)).toEqual(['B', 'A', 'C']);
  });
  it('filters by location, score and class year', () => {
    expect(filterAndSortMatches(rows, { location: 'North Carolina' }).map((r) => r.name)).toEqual(['A', 'C']);
    expect(filterAndSortMatches(rows, { minScore: 70 }).map((r) => r.name)).toEqual(['B', 'A']);
    expect(filterAndSortMatches(rows, { minScore: 90 }).map((r) => r.name)).toEqual(['B']);
    expect(filterAndSortMatches(rows, { classYear: 'senior' }).map((r) => r.name)).toEqual(['B', 'C']);
  });
});

describe('rules', () => {
  it('requires at least one recruitment method', () => {
    expect(validateRecruitmentMethods({ inbound: false, outbound: false })).toBeTruthy();
    expect(validateRecruitmentMethods({ inbound: false, outbound: true })).toBeNull();
  });
  it('lets recruiters, leads and admins send', () => {
    expect(canRecruitOutbound('recruiter')).toBe(true);
    expect(canRecruitOutbound('recruiting_lead')).toBe(true);
    expect(canRecruitOutbound('master_admin')).toBe(true);
    expect(canRecruitOutbound('hiring_manager')).toBe(false);
    expect(canRecruitOutbound('interviewer')).toBe(false);
    expect(canRecruitOutbound(null)).toBe(false);
  });
  it('labels the message', () => {
    expect(buildInvitationMessage({ companyName: 'Acme', listingTitle: 'Data Intern', listingUrl: 'https://x/y' }))
      .toBe('Inbound Listing: Acme invited you to apply for Data Intern. View the posting: https://x/y');
  });
});

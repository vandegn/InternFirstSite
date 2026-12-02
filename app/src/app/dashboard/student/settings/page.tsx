'use client';

import { useState, useEffect } from 'react';
import {
  supabase,
  getStudentByUserId,
  getCareerSurvey,
  upsertCareerSurvey,
} from '@/lib/supabase';
import type { CareerSurveyData } from '@/lib/supabase';
import CareerSurveyModal from '@/components/CareerSurveyModal';
import DeleteAccountDialog from '@/components/DeleteAccountDialog';
import PasswordStrengthMeter from '@/components/PasswordStrengthMeter';
import ThemePicker from '@/components/ThemePicker';
import OutboundConsentSetting from '@/components/OutboundConsentSetting';
import { validatePassword, MIN_PASSWORD_LENGTH } from '@/lib/password';
import type { CareerSurveyFormData } from '@/components/CareerSurveyModal';

const ENVIRONMENT_LABELS: Record<string, string> = {
  in_person: 'In-person',
  remote: 'Remote',
  hybrid: 'Hybrid',
  no_preference: 'No preference',
};

const DURATION_LABELS: Record<string, string> = {
  '1_month': '1 month',
  '3_months': '3 months',
  '6_months': '6 months',
  '12_months': '12 months',
};

const SECTIONS: { id: string; label: string; danger?: boolean; icon: React.ReactNode }[] = [
  { id: 'account', label: 'Account', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg> },
  { id: 'career', label: 'Career Preferences', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg> },
  { id: 'eeo', label: 'Equal Employment', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg> },
  { id: 'recruitment', label: 'Recruiter Invitations', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg> },
  { id: 'notifications', label: 'Notifications', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg> },
  { id: 'appearance', label: 'Appearance', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg> },
  { id: 'privacy', label: 'Privacy', icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg> },
  { id: 'danger', label: 'Delete Account', danger: true, icon: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg> },
];

export default function StudentSettings() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [studentId, setStudentId] = useState('');

  // Password change
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  // Notification preferences (local state only — no backend integration yet)
  const [notifyMessages, setNotifyMessages] = useState(true);
  const [notifyApplicationStatus, setNotifyApplicationStatus] = useState(true);
  const [notifyWeeklyDigest, setNotifyWeeklyDigest] = useState(false);

  // Privacy
  const [showProfileToEmployers, setShowProfileToEmployers] = useState(true);
  const [showEmailOnProfile, setShowEmailOnProfile] = useState(false);

  // Delete account dialog
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  // Career Preferences
  const [careerSurvey, setCareerSurvey] = useState<(CareerSurveyData & { completed_at: string; updated_at: string }) | null>(null);
  const [surveyModalOpen, setSurveyModalOpen] = useState(false);

  // Active settings section
  const [activeSection, setActiveSection] = useState('account');

  // Work experience is edited on the profile page, which owns everything an
  // employer sees. Settings stays account-level.

  // ?section=recruitment — where the one-time recruiter-invitations notice sends students.
  useEffect(() => {
    const section = new URLSearchParams(window.location.search).get('section');
    if (section && SECTIONS.some((s) => s.id === section)) setActiveSection(section);
  }, []);

  useEffect(() => {
    async function fetchData() {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      setEmail(user.email || '');

      const student = await getStudentByUserId(user.id);
      if (student) {
        setStudentId(student.id);
        setCareerSurvey(await getCareerSurvey(student.id));
      }

      setLoading(false);
    }
    fetchData();
  }, []);


  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setPasswordError('');
    setPasswordSuccess(false);

    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }
    const strengthError = validatePassword(newPassword);
    if (strengthError) {
      setPasswordError(strengthError);
      return;
    }

    setPasswordSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setPasswordSuccess(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to update password.';
      setPasswordError(message);
    } finally {
      setPasswordSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="dash-main" style={{ padding: '32px', color: 'var(--text-secondary)' }}>
        Loading...
      </div>
    );
  }

  const toggleStyle = (checked: boolean): React.CSSProperties => ({
    position: 'relative',
    width: '44px',
    height: '24px',
    borderRadius: '12px',
    background: checked ? 'var(--primary)' : 'var(--grey-light)',
    cursor: 'pointer',
    transition: 'background 0.2s',
    flexShrink: 0,
    border: 'none',
    padding: 0,
  });

  const toggleKnobStyle = (checked: boolean): React.CSSProperties => ({
    position: 'absolute',
    top: '2px',
    left: checked ? '22px' : '2px',
    width: '20px',
    height: '20px',
    borderRadius: '50%',
    background: 'var(--surface)',
    boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
    transition: 'left 0.2s',
  });

  function Toggle({ checked, onChange }: { checked: boolean; onChange: (val: boolean) => void }) {
    return (
      <button
        type="button"
        onClick={() => onChange(!checked)}
        style={toggleStyle(checked)}
        aria-checked={checked}
        role="switch"
      >
        <span style={toggleKnobStyle(checked)} />
      </button>
    );
  }

  function SettingRow({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: (val: boolean) => void }) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '16px',
        padding: '14px 0',
        borderBottom: '1px solid var(--border)',
      }}>
        <div>
          <p style={{ fontWeight: 500, fontSize: '0.9rem', color: 'var(--text)' }}>{label}</p>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '2px' }}>{description}</p>
        </div>
        <Toggle checked={checked} onChange={onChange} />
      </div>
    );
  }

  return (
    <div className="dash-main" style={{ padding: '32px', maxWidth: '1040px', margin: '0 auto' }}>
      <h2 style={{ fontSize: '1.5rem', fontWeight: 700, marginBottom: '8px' }}>Settings</h2>
      <p style={{ color: 'var(--text-secondary)', marginBottom: '28px' }}>
        Manage your account, notifications, and preferences.
      </p>

      <div className="settings-layout">
        <nav className="settings-nav">
          {SECTIONS.map(s => (
            <button
              key={s.id}
              type="button"
              onClick={() => setActiveSection(s.id)}
              className={`settings-nav-item${activeSection === s.id ? ' active' : ''}${s.danger ? ' danger' : ''}`}
            >
              {s.icon}
              {s.label}
            </button>
          ))}
        </nav>

        <div className="settings-panel">
      {/* Account */}
      {activeSection === 'account' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '20px' }}>Account</h3>

        <div className="form-group" style={{ marginBottom: '20px' }}>
          <label>Email</label>
          <input aria-label="Email"
            type="email"
            value={email}
            disabled
            style={{ background: 'var(--bg)', color: 'var(--text-secondary)', cursor: 'not-allowed' }}
          />
        </div>

        <h4 style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '16px', marginTop: '24px' }}>Change Password</h4>

        {passwordError && <div className="auth-error" style={{ display: 'block', marginBottom: '16px' }}>{passwordError}</div>}
        {passwordSuccess && (
          <div style={{ padding: '12px 16px', background: 'var(--success-bg)', border: '1px solid var(--success-border)', borderRadius: '10px', color: 'var(--success-fg)', fontSize: '0.9rem', marginBottom: '16px' }}>
            Password updated successfully.
          </div>
        )}

        <form onSubmit={handlePasswordChange}>
          <div className="form-group" style={{ marginBottom: '16px' }}>
            <label htmlFor="currentPassword">Current Password</label>
            <input
              type="password"
              id="currentPassword"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </div>
          <div className="form-grid">
            <div className="form-group">
              <label htmlFor="newPassword">New Password</label>
              <input
                type="password"
                id="newPassword"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
                minLength={MIN_PASSWORD_LENGTH}
              />
              <PasswordStrengthMeter password={newPassword} />
            </div>
            <div className="form-group">
              <label htmlFor="confirmPassword">Confirm New Password</label>
              <input
                type="password"
                id="confirmPassword"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>
          </div>
          <button type="submit" className="btn-primary" disabled={passwordSaving} style={{ marginTop: '16px', padding: '10px 24px' }}>
            {passwordSaving ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>

      )}

      {/* Career Preferences */}
      {activeSection === 'career' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '16px' }}>Career Preferences</h3>
        {careerSurvey ? (
          <div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase' as const, letterSpacing: '0.04em' }}>Industries</div>
                <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: '6px' }}>
                  {careerSurvey.industries.map(ind => (
                    <span key={ind} style={{ padding: '4px 12px', borderRadius: 999, fontSize: '0.8rem', fontWeight: 500, background: 'var(--accent-light, #eef5da)', color: 'var(--accent-text)', border: '1px solid rgba(159, 198, 60, 0.25)' }}>{ind}</span>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase' as const, letterSpacing: '0.04em' }}>
                  Work Environment{careerSurvey.work_environments.length > 1 ? ' (ranked)' : ''}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: '6px' }}>
                  {careerSurvey.work_environments.map((env, i) => (
                    <span key={env} style={{ padding: '4px 12px', borderRadius: 999, fontSize: '0.8rem', fontWeight: 500, background: 'var(--primary-light)', color: 'var(--primary)' }}>
                      {careerSurvey.work_environments.length > 1 && `${i + 1}. `}{ENVIRONMENT_LABELS[env] ?? env}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase' as const, letterSpacing: '0.04em' }}>
                  Preferred Duration{careerSurvey.preferred_durations.length > 1 ? ' (ranked)' : ''}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: '6px' }}>
                  {careerSurvey.preferred_durations.map((d, i) => (
                    <span key={d} style={{ padding: '4px 12px', borderRadius: 999, fontSize: '0.8rem', fontWeight: 500, background: 'var(--primary-light)', color: 'var(--primary)' }}>
                      {careerSurvey.preferred_durations.length > 1 && `${i + 1}. `}{DURATION_LABELS[d] ?? d}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase' as const, letterSpacing: '0.04em' }}>Skills to Develop</div>
                <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: '6px' }}>
                  {careerSurvey.skills.map(skill => (
                    <span key={skill} style={{ padding: '4px 12px', borderRadius: 999, fontSize: '0.8rem', fontWeight: 500, background: 'var(--info-bg)', color: 'var(--info-fg)', border: '1px solid rgba(3, 105, 161, 0.15)' }}>{skill}</span>
                  ))}
                </div>
              </div>
              {careerSurvey.career_goals && (
                <div>
                  <div style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase' as const, letterSpacing: '0.04em' }}>Career Goals</div>
                  <p style={{ fontSize: '0.88rem', color: 'var(--text)', lineHeight: 1.6, margin: 0 }}>{careerSurvey.career_goals}</p>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSurveyModalOpen(true)}
              style={{
                marginTop: '20px',
                padding: '9px 20px',
                borderRadius: '8px',
                fontSize: '0.85rem',
                fontWeight: 600,
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                color: 'var(--text)',
                cursor: 'pointer',
                transition: 'all 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              Update preferences
            </button>
          </div>
        ) : (
          <div style={{ textAlign: 'center', padding: '32px 0' }}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--border)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ margin: '0 auto 12px' }}>
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
            </svg>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)', margin: '0 0 14px' }}>No career preferences set yet</p>
            <button
              type="button"
              onClick={() => setSurveyModalOpen(true)}
              style={{
                padding: '9px 20px',
                borderRadius: '8px',
                fontSize: '0.85rem',
                fontWeight: 600,
                border: 'none',
                background: 'var(--accent, #9FC63C)',
                color: 'var(--on-accent)',
                cursor: 'pointer',
                transition: 'all 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
              }}
            >
              Take career goals survey
            </button>
          </div>
        )}
      </div>

      )}

      {/* Equal Employment Information */}
      {activeSection === 'eeo' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '4px' }}>Equal Employment Information</h3>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '16px', lineHeight: 1.5 }}>
          Your responses to the standard voluntary self-identification questions (race,
          ethnicity, gender, veteran, disability, work authorization). These are{' '}
          <strong>private to you</strong> — InternFirst does not show this information to
          employers, and you can update or change your answers at any time.
        </p>
        <a
          href="/dashboard/student/welcome?from=settings"
          style={{
            display: 'inline-block',
            padding: '9px 20px',
            borderRadius: '8px',
            fontSize: '0.85rem',
            fontWeight: 600,
            border: '1px solid var(--border)',
            background: 'var(--surface)',
            color: 'var(--text)',
            textDecoration: 'none',
            transition: 'all 0.15s cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        >
          Edit responses
        </a>
      </div>

      )}

      {/* Recruiter invitations (outbound recruitment consent) */}
      {activeSection === 'recruitment' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '4px' }}>Recruiter Invitations</h3>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '12px', lineHeight: 1.5 }}>
          Let employers send you internships that match your profile. Invitations arrive in
          your Messages and by email. Turning this off stops new invitations right away.
        </p>
        {studentId && <OutboundConsentSetting studentId={studentId} />}
      </div>
      )}

      {/* Notifications */}
      {/* Local state only — notification preferences will be synced when email integration is enabled */}
      {activeSection === 'notifications' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '4px' }}>Notifications</h3>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '12px' }}>
          Choose which email notifications you receive.
        </p>

        <SettingRow
          label="New messages"
          description="Get notified when you receive a message from an employer."
          checked={notifyMessages}
          onChange={setNotifyMessages}
        />
        <SettingRow
          label="Application status updates"
          description="Get notified when your application status changes."
          checked={notifyApplicationStatus}
          onChange={setNotifyApplicationStatus}
        />
        <SettingRow
          label="Weekly digest"
          description="Receive a weekly summary of new internship opportunities."
          checked={notifyWeeklyDigest}
          onChange={setNotifyWeeklyDigest}
        />
      </div>

      )}

      {/* Appearance */}
      {activeSection === 'appearance' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '4px' }}>Appearance</h3>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '18px' }}>
          Choose how InternFirst looks to you. Applies instantly across the whole platform.
        </p>

        <ThemePicker />
      </div>

      )}

      {/* Privacy */}
      {activeSection === 'privacy' && (
      <div className="profile-card" style={{ padding: '28px' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '12px' }}>Privacy</h3>

        <SettingRow
          label="Show profile to employers"
          description="Allow employers to view your profile when browsing candidates."
          checked={showProfileToEmployers}
          onChange={setShowProfileToEmployers}
        />
        <SettingRow
          label="Show email on profile"
          description="Display your email address on your public profile."
          checked={showEmailOnProfile}
          onChange={setShowEmailOnProfile}
        />
      </div>

      )}

      {/* Danger Zone */}
      {activeSection === 'danger' && (
      <div className="profile-card" style={{ padding: '28px', border: '1px solid var(--danger-border)' }}>
        <h3 style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '8px', color: 'var(--danger-accent)' }}>Danger Zone</h3>
        <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '16px' }}>
          Close your account and withdraw your applications. Your data is retained for
          6 months in case you need it restored, then permanently deleted.
        </p>
        <button
          type="button"
          onClick={() => setShowDeleteDialog(true)}
          style={{
            padding: '10px 24px',
            background: 'var(--surface)',
            color: 'var(--danger-accent)',
            border: '1px solid var(--danger-border)',
            borderRadius: 'var(--radius-sm)',
            fontWeight: 600,
            fontSize: '0.9rem',
            cursor: 'pointer',
            transition: 'background 0.15s',
          }}
          onMouseEnter={e => (e.currentTarget.style.background = 'var(--danger-bg)')}
          onMouseLeave={e => (e.currentTarget.style.background = 'var(--surface)')}
        >
          Delete Account
        </button>
      </div>
      )}
        </div>
      </div>

      <DeleteAccountDialog
        open={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        role="student"
      />

      {/* Career Survey Modal */}
      <CareerSurveyModal
        open={surveyModalOpen}
        onClose={() => setSurveyModalOpen(false)}
        initialData={careerSurvey ? {
          industries: careerSurvey.industries,
          work_environments: careerSurvey.work_environments,
          preferred_durations: careerSurvey.preferred_durations,
          work_environment: careerSurvey.work_environment,
          preferred_duration: careerSurvey.preferred_duration,
          skills: careerSurvey.skills,
          career_goals: careerSurvey.career_goals,
        } : null}
        onSubmit={async (data: CareerSurveyFormData) => {
          if (!studentId) return;
          try {
            await upsertCareerSurvey(studentId, data);
            const updated = await getCareerSurvey(studentId);
            setCareerSurvey(updated);
            setSurveyModalOpen(false);
          } catch (err) {
            console.error('Failed to save survey:', err);
          }
        }}
      />
    </div>
  );
}

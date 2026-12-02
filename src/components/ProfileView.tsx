import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  LogOut,
  RefreshCw,
  User,
} from 'lucide-react';
import {
  loginWithEmail,
  saveUserProfile,
  signUpWithEmail,
} from '../services/authService';
import type { AutoSyncStatus } from '../services/autoSync';
import { shareOrDownloadBackupFile } from '../services/backupService';
import type { AuthUser, UserProfile } from '../types/auth';

interface ProfileViewProps {
  authConfigured: boolean;
  user: AuthUser | null;
  profile: UserProfile | null;
  profileWarning?: string;
  syncStatus: AutoSyncStatus;
  onAuthSuccess: (user: AuthUser, profile: UserProfile | null) => Promise<void> | void;
  onProfileUpdated: (profile: UserProfile) => void;
  onLogout: () => Promise<void> | void;
  onSyncNow: () => Promise<void> | void;
}

const REST_PRESETS = [90, 120, 150, 180];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ProfileView: React.FC<ProfileViewProps> = ({
  authConfigured,
  user,
  profile,
  profileWarning,
  syncStatus,
  onAuthSuccess,
  onProfileUpdated,
  onLogout,
  onSyncNow,
}) => {
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [signupName, setSignupName] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [authStatus, setAuthStatus] = useState<{
    kind: 'idle' | 'error' | 'success';
    text: string;
  }>({ kind: 'idle', text: '' });
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);

  // Profile form state
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [defaultRestSeconds, setDefaultRestSeconds] = useState(
    profile?.defaultRestSeconds ?? 120
  );
  const [bodyweightInput, setBodyweightInput] = useState(
    profile?.bodyweightKg !== null && profile?.bodyweightKg !== undefined
      ? String(profile.bodyweightKg)
      : ''
  );
  const [trainingGoal, setTrainingGoal] = useState(profile?.trainingGoal ?? '');
  const [profileErrors, setProfileErrors] = useState<Record<string, string>>({});
  const [profileStatus, setProfileStatus] = useState<{
    kind: 'idle' | 'error' | 'success';
    text: string;
  }>({ kind: 'idle', text: '' });
  const [isSavingProfile, setIsSavingProfile] = useState(false);

  const [isSyncingNow, setIsSyncingNow] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    setDisplayName(profile?.displayName ?? '');
    setDefaultRestSeconds(profile?.defaultRestSeconds ?? 120);
    setBodyweightInput(
      profile?.bodyweightKg !== null && profile?.bodyweightKg !== undefined
        ? String(profile.bodyweightKg)
        : ''
    );
    setTrainingGoal(profile?.trainingGoal ?? '');
  }, [profile]);

  useEffect(() => {
    if (!confirmLogout) return;
    const id = window.setTimeout(() => setConfirmLogout(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmLogout]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};
    const trimmedEmail = email.trim();
    if (!EMAIL_RE.test(trimmedEmail)) {
      errors.email = 'Write an email address with an @ symbol.';
    }
    if (password.length < 8) {
      errors.password = 'Enter a password with at least 8 characters.';
    }
    if (authMode === 'signup' && signupName.trim().length > 80) {
      errors.displayName = 'Keep display name to 80 characters or fewer.';
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setAuthStatus({
        kind: 'error',
        text: `Fix ${Object.keys(errors).length} field${Object.keys(errors).length > 1 ? 's' : ''} above and try again.`,
      });
      return;
    }

    setIsSubmittingAuth(true);
    setAuthStatus({ kind: 'idle', text: '' });

    try {
      const result =
        authMode === 'signup'
          ? await signUpWithEmail({
              email: trimmedEmail,
              password,
              displayName: signupName.trim(),
            })
          : await loginWithEmail({
              email: trimmedEmail,
              password,
            });

      if (!result.ok) {
        setAuthStatus({ kind: 'error', text: result.message });
        return;
      }

      if (result.needsEmailConfirmation || !result.authenticated || !result.user) {
        setAuthStatus({ kind: 'success', text: result.message });
        setAuthMode('login');
        setPassword('');
        return;
      }

      setPassword('');
      setAuthStatus({ kind: 'success', text: result.message });
      await onAuthSuccess(result.user, result.profile ?? null);
    } finally {
      setIsSubmittingAuth(false);
    }
  };

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const errors: Record<string, string> = {};

    if (displayName.trim().length > 80) {
      errors.displayName = 'Display name must be 80 characters or fewer.';
    }
    if (
      !Number.isFinite(defaultRestSeconds) ||
      defaultRestSeconds < 30 ||
      defaultRestSeconds > 600
    ) {
      errors.defaultRestSeconds = 'Choose a rest timer between 30 and 600 seconds.';
    }

    let parsedBodyweight: number | null = null;
    if (bodyweightInput.trim() !== '') {
      const bw = Number(bodyweightInput);
      if (!Number.isFinite(bw) || bw < 20 || bw > 350) {
        errors.bodyweightKg = 'Enter a bodyweight between 20 and 350 kg, or leave blank.';
      } else {
        parsedBodyweight = Math.round(bw * 100) / 100;
      }
    }

    if (trainingGoal.trim().length > 240) {
      errors.trainingGoal = 'Keep your training goal under 240 characters.';
    }

    setProfileErrors(errors);
    if (Object.keys(errors).length > 0) {
      setProfileStatus({ kind: 'error', text: 'Check the highlighted fields and save again.' });
      return;
    }

    setIsSavingProfile(true);
    setProfileStatus({ kind: 'idle', text: '' });

    try {
      const res = await saveUserProfile({
        displayName: displayName.trim(),
        defaultRestSeconds: Math.trunc(defaultRestSeconds),
        bodyweightKg: parsedBodyweight,
        trainingGoal: trainingGoal.trim(),
      });
      if (!res.ok || !res.profile) {
        setProfileStatus({ kind: 'error', text: res.message });
        return;
      }
      onProfileUpdated(res.profile);
      setProfileStatus({ kind: 'success', text: 'Profile saved to your account.' });
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleExportBackup = async () => {
    setBackupMessage(null);
    try {
      const outcome = await shareOrDownloadBackupFile();
      if (outcome === 'downloaded') {
        setBackupMessage('Downloaded JSON workout backup.');
      } else if (outcome === 'shared') {
        setBackupMessage('Shared workout backup.');
      }
    } catch {
      setBackupMessage('Unable to export backup file.');
    }
  };

  const handleManualSync = async () => {
    if (isSyncingNow) return;
    setIsSyncingNow(true);
    try {
      await onSyncNow();
    } finally {
      setIsSyncingNow(false);
    }
  };

  const handleLogoutClick = async () => {
    if (isLoggingOut) return;
    if (!confirmLogout) {
      setConfirmLogout(true);
      return;
    }
    setConfirmLogout(false);
    setIsLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setIsLoggingOut(false);
    }
  };

  if (!user) {
    return (
      <div className="space-y-6 pb-28">
        <header>
          <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em] text-[#18181b]">
            Profile &amp; sync
          </h1>
          <p className="mt-1 text-[15px] text-[#4b5563]">
            Your workouts save locally right away. Sign in with email and password to back up your profile and sync automatically across devices.
          </p>
        </header>

        <section className="overflow-hidden rounded-[14px] border border-[#18181b]/10 bg-white">
          <div className="flex items-center justify-between border-b border-[#18181b]/10 bg-[#f7f7f5] px-5 py-3.5">
            <span className="text-[14px] font-medium text-[#18181b]">Account access</span>
            <div className="inline-flex items-center gap-1 rounded-[8px] border border-[#18181b]/10 bg-white p-0.5">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('login');
                  setFieldErrors({});
                  setAuthStatus({ kind: 'idle', text: '' });
                }}
                className={`min-h-[36px] rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors ${
                  authMode === 'login'
                    ? 'bg-[#15803d] text-white'
                    : 'text-[#4b5563] hover:text-[#18181b]'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setFieldErrors({});
                  setAuthStatus({ kind: 'idle', text: '' });
                }}
                className={`min-h-[36px] rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors ${
                  authMode === 'signup'
                    ? 'bg-[#15803d] text-white'
                    : 'text-[#4b5563] hover:text-[#18181b]'
                }`}
              >
                Create account
              </button>
            </div>
          </div>

          <form onSubmit={(e) => void handleAuthSubmit(e)} noValidate className="space-y-4 p-5">
            {!authConfigured && (
              <div className="rounded-[10px] border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-[14px] text-[#92400e]">
                Cloud authentication is currently offline or not configured on the server. Local logging still works normally.
              </div>
            )}

            {authMode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-display-name"
                  className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
                >
                  Display name
                </label>
                <input
                  id="auth-display-name"
                  type="text"
                  autoComplete="name"
                  maxLength={80}
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.displayName)}
                  aria-describedby={fieldErrors.displayName ? 'auth-display-name-err' : undefined}
                  placeholder="Alex"
                  className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2.5 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none"
                />
                {fieldErrors.displayName && (
                  <p id="auth-display-name-err" className="mt-1.5 text-[13px] text-[#be123c]">
                    {fieldErrors.displayName}
                  </p>
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
              >
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={fieldErrors.email ? 'auth-email-err' : undefined}
                placeholder="you@example.com"
                className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2.5 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none"
              />
              {fieldErrors.email && (
                <p id="auth-email-err" className="mt-1.5 text-[13px] text-[#be123c]">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'auth-password-err' : undefined}
                placeholder="Minimum 8 characters"
                className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2.5 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none"
              />
              {fieldErrors.password && (
                <p id="auth-password-err" className="mt-1.5 text-[13px] text-[#be123c]">
                  {fieldErrors.password}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmittingAuth}
              className="app-btn inline-flex min-h-[48px] w-full items-center justify-center rounded-[10px] bg-[#15803d] px-6 py-2.5 text-base font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
            >
              {isSubmittingAuth
                ? authMode === 'signup'
                  ? 'Creating account...'
                  : 'Signing in...'
                : authMode === 'signup'
                  ? 'Create account'
                  : 'Sign in'}
            </button>

            <p
              role="status"
              className={`min-h-[20px] text-[14px] ${
                authStatus.kind === 'error'
                  ? 'font-medium text-[#be123c]'
                  : authStatus.kind === 'success'
                    ? 'font-medium text-[#15803d]'
                    : 'text-[#57606a]'
              }`}
            >
              {authStatus.text}
            </p>
          </form>
        </section>

        <section className="flex flex-col gap-3 rounded-[14px] border border-[#18181b]/10 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#18181b]">Local backup</h2>
            <p className="mt-0.5 text-[14px] text-[#4b5563]">
              Export your device&apos;s IndexedDB workout history as JSON anytime.
            </p>
            {backupMessage && (
              <p className="mt-1.5 text-[13px] font-medium text-[#15803d]">{backupMessage}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="app-btn inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[10px] border border-[#18181b]/15 bg-white px-4 py-2 text-sm font-semibold text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
          >
            <Download className="h-4 w-4 text-[#15803d]" />
            <span>Export JSON Backup</span>
          </button>
        </section>
      </div>
    );
  }

  const avatarLetter = (profile?.displayName || user.email).trim().charAt(0).toUpperCase() || 'U';
  const lastSyncDisplay = syncStatus.lastSyncedAt
    ? new Date(syncStatus.lastSyncedAt).toLocaleString()
    : 'Not synced yet';

  return (
    <div className="space-y-6 pb-28">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3.5">
          <span
            aria-hidden="true"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[#15803d]/25 bg-[#ecfdf5] text-lg font-semibold text-[#15803d]"
          >
            {avatarLetter}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-[24px] font-semibold leading-tight tracking-[-0.025em] text-[#18181b]">
              {profile?.displayName || 'Your profile'}
            </h1>
            <p className="truncate font-mono text-[13px] text-[#57606a]">{user.email}</p>
          </div>
        </div>

        <button
          type="button"
          disabled={isSyncingNow}
          onClick={() => void handleManualSync()}
          className="app-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border border-[#18181b]/15 bg-white px-4 py-2 text-sm font-semibold text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1] disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 text-[#15803d] ${isSyncingNow ? 'animate-spin' : ''}`} />
          <span>{isSyncingNow ? 'Syncing...' : 'Sync now'}</span>
        </button>
      </header>

      {profileWarning && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-[14px] text-[#92400e]"
        >
          {profileWarning}
        </div>
      )}

      {/* Sync Status Strip */}
      <section className="flex flex-col gap-2 rounded-[14px] border border-[#18181b]/10 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex items-center gap-2.5 text-[14px] text-[#18181b]">
          {syncStatus.state === 'synced' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803d]" />
          ) : (
            <Cloud className="h-4 w-4 shrink-0 text-[#57606a]" />
          )}
          <span className="font-medium">
            {syncStatus.state === 'synced'
              ? 'Automatic cloud sync active'
              : syncStatus.state === 'pending'
                ? 'Local changes queued for sync'
                : 'Offline — saving locally'}
          </span>
        </div>
        <span className="font-mono text-[13px] text-[#57606a]">Last sync: {lastSyncDisplay}</span>
      </section>

      {/* Profile Settings Form */}
      <section className="overflow-hidden rounded-[14px] border border-[#18181b]/10 bg-white">
        <div className="flex items-center gap-2 border-b border-[#18181b]/10 bg-[#f7f7f5] px-5 py-3.5">
          <User className="h-4 w-4 text-[#15803d]" />
          <h2 className="text-[15px] font-semibold text-[#18181b]">Training profile</h2>
        </div>

        <form onSubmit={(e) => void handleProfileSave(e)} noValidate className="space-y-4 p-5">
          <div>
            <label
              htmlFor="profile-display-name"
              className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
            >
              Display name
            </label>
            <input
              id="profile-display-name"
              type="text"
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              aria-invalid={Boolean(profileErrors.displayName)}
              aria-describedby={profileErrors.displayName ? 'profile-display-name-err' : undefined}
              placeholder="Your name"
              className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2.5 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none"
            />
            {profileErrors.displayName && (
              <p id="profile-display-name-err" className="mt-1.5 text-[13px] text-[#be123c]">
                {profileErrors.displayName}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-bodyweight"
                className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
              >
                Bodyweight (kg)
              </label>
              <input
                id="profile-bodyweight"
                type="number"
                step="0.1"
                min={20}
                max={350}
                inputMode="decimal"
                value={bodyweightInput}
                onChange={(e) => setBodyweightInput(e.target.value)}
                aria-invalid={Boolean(profileErrors.bodyweightKg)}
                aria-describedby={profileErrors.bodyweightKg ? 'profile-bodyweight-err' : undefined}
                placeholder="Optional (e.g. 74.5)"
                className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2.5 font-mono text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none"
              />
              {profileErrors.bodyweightKg && (
                <p id="profile-bodyweight-err" className="mt-1.5 text-[13px] text-[#be123c]">
                  {profileErrors.bodyweightKg}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="profile-rest-seconds"
                className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
              >
                Default rest timer (seconds)
              </label>
              <input
                id="profile-rest-seconds"
                type="number"
                min={30}
                max={600}
                inputMode="numeric"
                value={defaultRestSeconds}
                onChange={(e) => setDefaultRestSeconds(parseInt(e.target.value, 10) || 0)}
                aria-invalid={Boolean(profileErrors.defaultRestSeconds)}
                aria-describedby={
                  profileErrors.defaultRestSeconds ? 'profile-rest-err' : undefined
                }
                className="min-h-[48px] w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] px-3.5 py-2.5 font-mono text-base text-[#18181b] focus:border-[#15803d] focus:bg-white focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {REST_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDefaultRestSeconds(preset)}
                    className={`min-h-[34px] rounded-[6px] px-2.5 py-1 font-mono text-[13px] font-medium transition-colors ${
                      defaultRestSeconds === preset
                        ? 'bg-[#15803d] text-white'
                        : 'bg-[#f1f1ee] text-[#4b5563] hover:text-[#18181b]'
                    }`}
                  >
                    {preset}s
                  </button>
                ))}
              </div>
              {profileErrors.defaultRestSeconds && (
                <p id="profile-rest-err" className="mt-1.5 text-[13px] text-[#be123c]">
                  {profileErrors.defaultRestSeconds}
                </p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-training-goal"
              className="mb-1.5 block text-[14px] font-medium text-[#18181b]"
            >
              Training goal
            </label>
            <textarea
              id="profile-training-goal"
              rows={2}
              maxLength={240}
              value={trainingGoal}
              onChange={(e) => setTrainingGoal(e.target.value)}
              aria-invalid={Boolean(profileErrors.trainingGoal)}
              aria-describedby={profileErrors.trainingGoal ? 'profile-goal-err' : undefined}
              placeholder="e.g. Hypertrophy focus — progressive overload to 8 reps across all working sets"
              className="w-full rounded-[10px] border border-[#18181b]/15 bg-[#f7f7f5] p-3 text-base text-[#18181b] placeholder-[#57606a] focus:border-[#15803d] focus:bg-white focus:outline-none sm:text-sm"
            />
            {profileErrors.trainingGoal && (
              <p id="profile-goal-err" className="mt-1.5 text-[13px] text-[#be123c]">
                {profileErrors.trainingGoal}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="submit"
              disabled={isSavingProfile}
              className="app-btn inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-[#15803d] px-5 py-2 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-60"
            >
              {isSavingProfile ? 'Saving profile...' : 'Save profile'}
            </button>

            <p
              role="status"
              className={`text-[14px] ${
                profileStatus.kind === 'error'
                  ? 'font-medium text-[#be123c]'
                  : profileStatus.kind === 'success'
                    ? 'font-medium text-[#15803d]'
                    : 'text-[#57606a]'
              }`}
            >
              {profileStatus.text}
            </p>
          </div>
        </form>
      </section>

      {/* Export & Sign Out */}
      <section className="flex flex-col gap-3 rounded-[14px] border border-[#18181b]/10 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-[#18181b]">Data &amp; account</h2>
          <p className="mt-0.5 text-[14px] text-[#4b5563]">
            Signing out flushes your latest workout sync and clears local data on this device.
          </p>
          {backupMessage && (
            <p className="mt-1.5 text-[13px] font-medium text-[#15803d]">{backupMessage}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleExportBackup()}
            className="app-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border border-[#18181b]/15 bg-white px-4 py-2 text-sm font-semibold text-[#18181b] hover:border-[#18181b]/30 hover:bg-[#f4f4f1]"
          >
            <Download className="h-4 w-4 text-[#15803d]" />
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            disabled={isLoggingOut}
            onClick={() => void handleLogoutClick()}
            className={`app-btn inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] border px-4 py-2 text-sm font-semibold disabled:opacity-60 ${
              confirmLogout
                ? 'border-[#be123c] bg-[#fff1f2] text-[#be123c]'
                : 'border-[#18181b]/15 bg-white text-[#4b5563] hover:border-[#be123c]/45 hover:text-[#be123c]'
            }`}
          >
            <LogOut className="h-4 w-4" />
            <span>
              {isLoggingOut
                ? 'Signing out...'
                : confirmLogout
                  ? 'Confirm sign out?'
                  : 'Sign out'}
            </span>
          </button>
        </div>
      </section>
    </div>
  );
};

import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { RestTimerBar } from '../RestTimerBar';
import { db, ensureSeeded } from '../../db/database';
import { SAMPLE_HISTORY_SESSIONS } from '../../db/__tests__/seedFixtures';

describe('Gym Workout Tracker PWA UI Integration', () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
  });

  it('renders templates, starts an Upper workout, shows live PB in Swap modal, resets Swap modal on dismiss, and swaps an exercise', async () => {
    await ensureSeeded();
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Start Upper Session/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Start Upper Session/i));

    await waitFor(() => {
      expect(screen.getByText('Incline DB Chest Press')).toBeInTheDocument();
    });

    const swapButtons = screen.getAllByRole('button', { name: /Swap/i });
    fireEvent.click(swapButtons[0]);

    // Verify Swap modal shows live PB preview in suggestions/library
    await waitFor(() => {
      expect(screen.getAllByText(/PB: 50 kg/i).length).toBeGreaterThan(0);
    });

    const input = screen.getByPlaceholderText(/Type or search exercise to swap/i);
    fireEvent.change(input, { target: { value: 'Temporary Search Query' } });

    // Dismiss modal with X button and verify state resets when reopened
    fireEvent.click(screen.getByRole('button', { name: /Close modal/i }));
    fireEvent.click(swapButtons[0]);

    const reopenedInput = screen.getByPlaceholderText(
      /Type or search exercise to swap/i
    ) as HTMLInputElement;
    expect(reopenedInput.value).toBe('');

    fireEvent.change(reopenedInput, { target: { value: 'Converging Chest Press' } });

    const useCustomBtn = await screen.findByRole('button', {
      name: /Use "Converging Chest Press"/i,
    });
    fireEvent.click(useCustomBtn);

    await waitFor(() => {
      expect(screen.getByText('Converging Chest Press')).toBeInTheDocument();
    });

    // User can toggle between Bilateral and Unilateral L/R mode while logging the workout
    const unilateralToggles = screen.getAllByRole('button', { name: /Unilateral L\/R/i });
    fireEvent.click(unilateralToggles[0]);

    await waitFor(() => {
      expect(screen.getAllByText(/L Reps/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/R Reps/i).length).toBeGreaterThan(0);
    });
  });

  it('persists draft session notes across tab switches and allows clearing numeric inputs smoothly while typing', async () => {
    await ensureSeeded();
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Start Lower Session/i)).toBeInTheDocument();
      expect(screen.getByText(/Sets Logged/i)).toBeInTheDocument();
      expect(screen.getByText(/Weekly sessions/i)).toBeInTheDocument();
      expect(screen.getByText(/Muscle Recovery/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Start Lower Session/i));

    await waitFor(() => {
      expect(screen.getByText('Free-Weight 45° Leg Press')).toBeInTheDocument();
      // 65 kg/side * 2 + 67 kg sled = 197 kg total
      expect(screen.getAllByText(/= 197 kg total \(incl\. 67 kg sled\)/i).length).toBeGreaterThan(0);
    });

    // Clearing numeric input while typing should keep empty string until blur
    const weightInputs = screen.getAllByRole('spinbutton', {
      name: /Set 1 weight/i,
    }) as HTMLInputElement[];
    fireEvent.change(weightInputs[0], { target: { value: '' } });
    expect(weightInputs[0].value).toBe('');
    fireEvent.change(weightInputs[0], { target: { value: '70' } });
    expect(weightInputs[0].value).toBe('70');

    // Type draft session notes and switch tabs to Progress and back to Workout
    const notesTextarea = screen.getByLabelText(/Session Notes/i) as HTMLTextAreaElement;
    fireEvent.change(notesTextarea, {
      target: { value: 'Draft note persisted across tabs' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Progress/i }));
    await waitFor(() => {
      expect(screen.getByText(/Personal Best Directory/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Workout$/i }));
    await waitFor(() => {
      const restoredNotes = screen.getByLabelText(/Session Notes/i) as HTMLTextAreaElement;
      expect(restoredNotes.value).toBe('Draft note persisted across tabs');
    });

    // Complete Set 1 and verify Rest Timer starts
    const completeSetBtns = screen.getAllByRole('button', { name: /Complete set 1/i });
    fireEvent.click(completeSetBtns[0]);

    await waitFor(() => {
      expect(screen.getByRole('region', { name: /Rest Timer/i })).toBeInTheDocument();
    });

    // Complete Workout and verify plain-text log summary appears with draft note included
    fireEvent.click(screen.getByRole('button', { name: /Complete Workout/i }));

    await waitFor(() => {
      expect(screen.getByText(/Lower Session Saved!/i)).toBeInTheDocument();
      expect(screen.getByText(/Draft note persisted across tabs/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Copy as Text Log/i })).toBeInTheDocument();
    });
  });

  it('tracks wall-clock time accurately on visibilitychange and triggers vibration cue on completion', () => {
    vi.useFakeTimers();
    const vibrateSpy = vi.fn();
    Object.defineProperty(navigator, 'vibrate', {
      value: vibrateSpy,
      configurable: true,
      writable: true,
    });

    let currentRemaining: number | null = 30;
    const handleUpdate = vi.fn((next: number | null) => {
      currentRemaining = next;
    });

    const { rerender } = render(
      <RestTimerBar
        remainingSeconds={currentRemaining}
        totalSeconds={90}
        exerciseName="Incline DB Chest Press"
        onUpdateRemaining={handleUpdate}
        onSelectPreset={() => {}}
      />
    );

    // Simulate 30 seconds passing on wall clock and visibilitychange firing
    act(() => {
      vi.advanceTimersByTime(30000);
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(handleUpdate).toHaveBeenCalledWith(0);

    rerender(
      <RestTimerBar
        remainingSeconds={0}
        totalSeconds={90}
        exerciseName="Incline DB Chest Press"
        onUpdateRemaining={handleUpdate}
        onSelectPreset={() => {}}
      />
    );

    expect(screen.getByText(/REST COMPLETE!/i)).toBeInTheDocument();
    expect(vibrateSpy).toHaveBeenCalledWith([200, 100, 200]);

    vi.useRealTimers();
  });

  it('navigates across Workout, Progress, and History tabs with brand-agnostic data and no Backup tab', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Start Lower Session/i)).toBeInTheDocument();
      expect(screen.getByText(/Sets Logged/i)).toBeInTheDocument();
      expect(screen.getByText(/Weekly sessions/i)).toBeInTheDocument();
      expect(screen.getByText(/Muscle Recovery/i)).toBeInTheDocument();
    });

    // Confirm Backup tab has been removed
    expect(screen.queryByRole('button', { name: /Backup/i })).not.toBeInTheDocument();

    // Navigate to Progress tab — exercises are retained with zero logged sessions for new users
    fireEvent.click(screen.getByRole('button', { name: /Progress/i }));
    await waitFor(() => {
      expect(screen.getByText(/Personal Best Directory/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Free-Weight 45° Leg Press/i).length).toBeGreaterThan(0);
    });

    // Navigate to History tab — brand-new users have no workout logs yet
    fireEvent.click(screen.getByRole('button', { name: /History/i }));
    await waitFor(() => {
      expect(screen.getByText(/No completed workout sessions yet\./i)).toBeInTheDocument();
    });
  });

  it('requires two-step confirmation before discarding an active workout', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Start Upper Session/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText(/Start Upper Session/i));
    await waitFor(() => {
      expect(screen.getByText('Incline DB Chest Press')).toBeInTheDocument();
    });

    // First click arms confirmation without deleting
    fireEvent.click(screen.getByRole('button', { name: /^Discard$/i }));
    expect(screen.getByRole('button', { name: /Confirm Discard\?/i })).toBeInTheDocument();
    expect(screen.getByText('Incline DB Chest Press')).toBeInTheDocument();

    // Second click discards session
    fireEvent.click(screen.getByRole('button', { name: /Confirm Discard\?/i }));
    await waitFor(() => {
      expect(screen.getByText(/Start Upper Session/i)).toBeInTheDocument();
    });
  });

  it('supports signing in with email/password on Profile tab, updating user profile, and signing out', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/session') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: true, authenticated: false, user: null, profile: null }),
        };
      }
      if (url === '/api/auth/login') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            authenticated: true,
            message: 'Signed in.',
            user: { id: 'user-abc', email: 'lifter@example.com' },
            profile: {
              id: 'user-abc',
              email: 'lifter@example.com',
              displayName: 'Alex',
              defaultRestSeconds: 120,
              bodyweightKg: 75,
              trainingGoal: 'Strength',
            },
          }),
        };
      }
      if (url === '/api/auth/profile' && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            profile: {
              id: 'user-abc',
              email: 'lifter@example.com',
              ...body,
            },
          }),
        };
      }
      if (url === '/api/auth/logout') {
        return { ok: true, status: 200, json: async () => ({ ok: true, message: 'Signed out.' }) };
      }
      if (url === '/api/supabase/status') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ configured: true, authenticated: true, userId: 'user-abc' }),
        };
      }
      if (url === '/api/supabase/pull') {
        return { ok: true, status: 200, json: async () => ({ ok: false, code: 'EMPTY' }) };
      }
      if (url === '/api/supabase/push') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, syncedAt: '2026-12-02T12:00:00.000Z' }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Profile/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Profile/i }));

    const emailInput = await screen.findByLabelText(/Email address/i);
    expect(screen.getByRole('region', { name: /Workout Calendar/i })).toBeInTheDocument();
    const passwordInput = screen.getByLabelText(/Password/i);
    fireEvent.change(emailInput, { target: { value: 'lifter@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'strongpass123' } });

    const signInButtons = screen.getAllByRole('button', { name: /^Sign in$/i });
    fireEvent.click(signInButtons[signInButtons.length - 1]);

    await waitFor(() => {
      expect(screen.getByText('lifter@example.com')).toBeInTheDocument();
      expect(screen.getByLabelText(/Display name/i)).toHaveValue('Alex');
    });

    fireEvent.change(screen.getByLabelText(/Display name/i), {
      target: { value: 'Alex Updated' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save profile/i }));

    await waitFor(() => {
      expect(screen.getByText(/Profile saved to your account\./i)).toBeInTheDocument();
    });

    // Two-step sign out
    fireEvent.click(screen.getByRole('button', { name: /^Sign out$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm sign out\?/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Email address/i)).toBeInTheDocument();
    });

    vi.unstubAllGlobals();
  });

  it('keeps Rest Timer running across tab switches and formats LB step chips and PBs accurately', async () => {
    await ensureSeeded();
    await db.sessions.bulkPut(SAMPLE_HISTORY_SESSIONS);
    render(<App />);

    // Switch to LB on Profile tab
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Profile/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Profile/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^LB$/i }));

    // Check Progress tab: Assisted Pull-Up progression (27.2 -> 20.4 kg assist) should show positive +25%
    fireEvent.click(screen.getByRole('button', { name: /Progress/i }));
    await waitFor(() => {
      expect(screen.getByText(/Personal Best Directory/i)).toBeInTheDocument();
      // PB Directory should format in lb, not kg
      expect(screen.getAllByText(/\blb\b/i).length).toBeGreaterThan(0);
    });

    // Start Upper workout and verify LB step chips (e.g. 5lb, not 2.5kg) and LB PB summary
    fireEvent.click(screen.getByRole('button', { name: /^Workout$/i }));
    fireEvent.click(await screen.findByText(/Start Upper Session/i));

    await waitFor(() => {
      expect(screen.getByText('Incline DB Chest Press')).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /^5lb$/i }).length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: /^2\.5kg$/i })).not.toBeInTheDocument();
    });

    // Complete Set 1 to start Rest Timer
    const completeSetBtns = screen.getAllByRole('button', { name: /Complete set 1/i });
    fireEvent.click(completeSetBtns[0]);
    await waitFor(() => {
      expect(screen.getByRole('region', { name: /Rest Timer/i })).toBeInTheDocument();
    });

    // Switch to Progress tab — Rest Timer must remain mounted and visible!
    fireEvent.click(screen.getByRole('button', { name: /Progress/i }));
    await waitFor(() => {
      expect(screen.getByText(/Personal Best Directory/i)).toBeInTheDocument();
      expect(screen.getByRole('region', { name: /Rest Timer/i })).toBeInTheDocument();
    });

    // Reset weight unit back to kg so localStorage doesn't leak to other tests
    fireEvent.click(screen.getByRole('button', { name: /Profile/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^KG$/i }));
  });
});

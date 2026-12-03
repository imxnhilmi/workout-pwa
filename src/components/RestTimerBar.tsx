import React, { useEffect, useRef } from 'react';
import { Minus, Plus, RotateCcw, Timer, X } from 'lucide-react';

interface RestTimerBarProps {
  remainingSeconds: number | null;
  totalSeconds: number;
  exerciseName?: string;
  onUpdateRemaining: (newSeconds: number | null) => void;
  onSelectPreset: (presetSeconds: number) => void;
}

const PRESETS = [90, 120, 180];

function triggerRestCompletionCue(): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([200, 100, 200]);
    }
  } catch {
    // Ignore vibration errors on unsupported environments
  }

  try {
    if (
      typeof window !== 'undefined' &&
      ('AudioContext' in window || 'webkitAudioContext' in window)
    ) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (typeof AudioCtx === 'function') {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.35);
        if (typeof ctx.close === 'function') {
          setTimeout(() => {
            ctx.close().catch(() => {});
          }, 400);
        }
      }
    }
  } catch {
    // Ignore Web Audio API errors in test or restricted environments
  }
}

export const RestTimerBar: React.FC<RestTimerBarProps> = ({
  remainingSeconds,
  totalSeconds,
  exerciseName,
  onUpdateRemaining,
  onSelectPreset,
}) => {
  const targetEndTimeRef = useRef<number | null>(null);
  const lastReportedRemainingRef = useRef<number | null>(null);
  const prevRemainingRef = useRef<number | null>(null);
  const onUpdateRemainingRef = useRef(onUpdateRemaining);
  onUpdateRemainingRef.current = onUpdateRemaining;

  const isRunning = remainingSeconds !== null && remainingSeconds > 0;

  useEffect(() => {
    if (
      prevRemainingRef.current !== null &&
      prevRemainingRef.current > 0 &&
      remainingSeconds === 0
    ) {
      triggerRestCompletionCue();
    }
    prevRemainingRef.current = remainingSeconds;
  }, [remainingSeconds]);

  useEffect(() => {
    if (!isRunning || remainingSeconds === null) {
      targetEndTimeRef.current = null;
      lastReportedRemainingRef.current = remainingSeconds;
      return;
    }

    if (
      targetEndTimeRef.current === null ||
      remainingSeconds !== lastReportedRemainingRef.current
    ) {
      targetEndTimeRef.current = Date.now() + remainingSeconds * 1000;
      lastReportedRemainingRef.current = remainingSeconds;
    }
  }, [isRunning, remainingSeconds]);

  useEffect(() => {
    if (!isRunning) {
      return;
    }

    const syncFromWallClock = () => {
      if (targetEndTimeRef.current === null) {
        return;
      }
      const diffMs = targetEndTimeRef.current - Date.now();
      const nextRemaining = Math.max(0, Math.ceil(diffMs / 1000));
      if (nextRemaining !== lastReportedRemainingRef.current) {
        lastReportedRemainingRef.current = nextRemaining;
        onUpdateRemainingRef.current(nextRemaining);
      }
    };

    const id = window.setInterval(syncFromWallClock, 500);
    const handleVisibilityChange = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        syncFromWallClock();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      window.clearInterval(id);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [isRunning]);

  if (remainingSeconds === null) {
    return null;
  }

  const handleAdjustSeconds = (deltaSeconds: number) => {
    const baseRemaining =
      targetEndTimeRef.current !== null
        ? Math.max(0, Math.ceil((targetEndTimeRef.current - Date.now()) / 1000))
        : remainingSeconds;
    const next = Math.max(0, baseRemaining + deltaSeconds);
    targetEndTimeRef.current = next > 0 ? Date.now() + next * 1000 : null;
    lastReportedRemainingRef.current = next;
    onUpdateRemaining(next);
  };

  const handleSelectPresetClick = (presetSeconds: number) => {
    targetEndTimeRef.current = Date.now() + presetSeconds * 1000;
    lastReportedRemainingRef.current = presetSeconds;
    onSelectPreset(presetSeconds);
  };

  const mins = Math.floor(remainingSeconds / 60);
  const secs = remainingSeconds % 60;
  const formattedTime = `${mins}:${secs.toString().padStart(2, '0')}`;
  const pct =
    totalSeconds > 0
      ? Math.min(100, Math.round(((totalSeconds - remainingSeconds) / totalSeconds) * 100))
      : 100;
  const isDone = remainingSeconds === 0;

  return (
    <div
      className={`fixed bottom-[88px] left-4 right-4 z-40 mx-auto max-w-md overflow-hidden rounded-2xl shadow-lg transition-colors ${
        isDone
          ? 'bg-emerald-600 text-white'
          : 'bg-slate-900 dark:bg-obsidian-850 text-white border border-white/10'
      }`}
      role="region"
      aria-label="Rest Timer"
    >
      <div className="h-1 w-full bg-white/15">
        <div
          className={`h-full transition-[width] duration-300 ${isDone ? 'bg-white' : 'bg-emerald-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="px-4 py-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Timer
              className={`h-4 w-4 shrink-0 ${isDone ? 'text-white' : 'text-emerald-400'}`}
              strokeWidth={1.75}
            />
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span
                  className={`font-mono text-lg font-semibold tabular-nums ${
                    isDone ? 'text-white' : 'text-emerald-400'
                  }`}
                >
                  {isDone ? 'Rest complete' : formattedTime}
                </span>
                {!isDone && (
                  <span className="font-mono text-xs text-slate-400">/ {totalSeconds}s</span>
                )}
              </div>
              {exerciseName && (
                <p className="truncate text-xs text-slate-300">Next: {exerciseName}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleAdjustSeconds(-15)}
              className="app-btn inline-flex min-h-9 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 px-2.5 font-mono text-xs font-medium"
              title="Subtract 15 seconds"
            >
              <Minus className="mr-0.5 h-3.5 w-3.5" strokeWidth={1.75} />
              15s
            </button>
            <button
              type="button"
              onClick={() => handleAdjustSeconds(30)}
              className="app-btn inline-flex min-h-9 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 px-2.5 font-mono text-xs font-medium"
              title="Add 30 seconds"
            >
              <Plus className="mr-0.5 h-3.5 w-3.5" strokeWidth={1.75} />
              30s
            </button>
            <button
              type="button"
              onClick={() => {
                targetEndTimeRef.current = null;
                lastReportedRemainingRef.current = null;
                onUpdateRemaining(null);
              }}
              className="app-btn flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
              aria-label="Skip rest timer"
              title="Dismiss timer"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2">
          <div className="flex items-center gap-1">
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleSelectPresetClick(preset)}
                className={`min-h-8 rounded-md px-2.5 py-0.5 font-mono text-xs font-medium transition-colors ${
                  totalSeconds === preset
                    ? 'bg-emerald-500 text-obsidian-950'
                    : 'bg-white/10 text-slate-300 hover:bg-white/20'
                }`}
              >
                {preset}s
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => handleSelectPresetClick(totalSeconds)}
            className="inline-flex min-h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-300 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Restart</span>
          </button>
        </div>
      </div>
    </div>
  );
};

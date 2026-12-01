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
      className={`fixed bottom-[68px] left-3 right-3 z-40 mx-auto max-w-2xl overflow-hidden rounded-[14px] border shadow-2xl ${
        isDone
          ? 'border-[#22c55e] bg-[#102117] text-[#f4f5f7]'
          : 'border-white/[0.14] bg-[#131518] text-[#f4f5f7]'
      }`}
      role="region"
      aria-label="Rest Timer"
    >
      {/* Top Progress Hairline */}
      <div className="h-[3px] w-full bg-white/[0.08]">
        <div
          className="h-full bg-[#22c55e] transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="p-3.5 sm:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] ${
                isDone
                  ? 'bg-[#22c55e] text-[#090a0c]'
                  : 'border border-white/[0.08] bg-[#1b1e23] text-[#22c55e]'
              }`}
            >
              <Timer className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-2xl font-semibold tracking-tight text-[#f4f5f7]">
                  {isDone ? 'REST COMPLETE!' : formattedTime}
                </span>
                {!isDone && (
                  <span className="font-mono text-[13px] text-[#7d8594]">
                    / {totalSeconds}s
                  </span>
                )}
              </div>
              {exerciseName && (
                <p className="truncate text-[13px] text-[#a1a7b3]">
                  Next: {exerciseName}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleAdjustSeconds(-15)}
              className="app-btn flex min-h-[44px] items-center justify-center rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-2.5 text-[13px] font-medium text-[#e2e5ec] hover:border-white/[0.24]"
              title="Subtract 15 seconds"
            >
              <Minus className="mr-0.5 h-3.5 w-3.5" />
              15s
            </button>
            <button
              type="button"
              onClick={() => handleAdjustSeconds(30)}
              className="app-btn flex min-h-[44px] items-center justify-center rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-2.5 text-[13px] font-medium text-[#e2e5ec] hover:border-white/[0.24]"
              title="Add 30 seconds"
            >
              <Plus className="mr-0.5 h-3.5 w-3.5" />
              30s
            </button>
            <button
              type="button"
              onClick={() => {
                targetEndTimeRef.current = null;
                lastReportedRemainingRef.current = null;
                onUpdateRemaining(null);
              }}
              className="app-btn flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-white/[0.12] bg-[#1b1e23] text-[#a1a7b3] hover:text-[#f4f5f7]"
              aria-label="Skip rest timer"
              title="Dismiss timer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Presets Row */}
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[13px] font-medium text-[#7d8594]">Presets</span>
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handleSelectPresetClick(preset)}
                className={`min-h-[34px] rounded-[6px] px-2.5 py-1 font-mono text-[13px] font-medium transition-colors ${
                  totalSeconds === preset
                    ? 'bg-[#22c55e]/20 text-[#4ade80]'
                    : 'bg-[#1b1e23] text-[#a1a7b3] hover:text-[#f4f5f7]'
                }`}
              >
                {preset}s
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => handleSelectPresetClick(totalSeconds)}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[6px] px-2 text-[13px] font-medium text-[#a1a7b3] hover:text-[#f4f5f7]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Restart</span>
          </button>
        </div>
      </div>
    </div>
  );
};

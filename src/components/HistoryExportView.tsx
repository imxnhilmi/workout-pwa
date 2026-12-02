import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ClipboardCheck, Copy, Trash2 } from 'lucide-react';
import { db } from '../db/database';
import { computeTotalWeightKg } from '../domain/calculations';
import { formatSessionAsText } from '../domain/textExport';
import { formatVolume, formatWeight, type WeightUnit } from '../domain/units';
import { copyTextSafely } from '../services/clipboard';
import type { WorkoutExerciseBlock, WorkoutSession } from '../types/workout';

interface HistoryExportViewProps {
  sessions: WorkoutSession[];
  weightUnit?: WeightUnit;
  onSessionsChanged: () => Promise<void> | void;
}

function computeSessionVolumeKg(session: WorkoutSession): number {
  let vol = 0;
  for (const block of session.blocks) {
    const workingSets = block.sets.filter((s) => s.completed && s.tag !== 'warmup');
    for (const set of workingSets) {
      const totalLoad = computeTotalWeightKg(
        set.weightKg,
        block.loadMode,
        block.baseSledKg
      );
      const reps = block.isUnilateral
        ? ((set.repsLeft ?? 0) + (set.repsRight ?? 0)) / 2
        : (set.reps ?? 0);
      vol += totalLoad * reps;
    }
  }
  return vol;
}

function formatDurationBadge(session: WorkoutSession): string {
  if (session.startedAt && session.completedAt) {
    const startMs = Date.parse(session.startedAt);
    const endMs = Date.parse(session.completedAt);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      const mins = Math.max(1, Math.round((endMs - startMs) / 60000));
      if (mins <= 300) return `${mins}m`;
    }
  }
  return `${session.blocks.length} ex`;
}

function formatBlockQuickSummary(
  block: WorkoutExerciseBlock,
  weightUnit: WeightUnit
): string {
  const working = block.sets.filter((s) => s.completed && s.tag !== 'warmup');
  const sets = working.length > 0 ? working : block.sets.filter((s) => s.tag !== 'warmup');
  if (sets.length === 0) return 'No working sets';
  const topWeightKg = Math.max(...sets.map((s) => s.weightKg));
  const suffix =
    block.loadMode === 'plate_per_side' || block.loadMode === 'per_side_only'
      ? '/side'
      : '';
  const repsList = sets
    .map((s) =>
      block.isUnilateral
        ? `${s.repsLeft ?? 0}/${s.repsRight ?? 0}`
        : String(s.reps ?? 0)
    )
    .join(',');
  return `${sets.length}×${repsList} @ ${formatWeight(topWeightKg, weightUnit, suffix)}`;
}

export const HistoryExportView: React.FC<HistoryExportViewProps> = ({
  sessions,
  weightUnit = 'kg',
  onSessionsChanged,
}) => {
  const [expandedId, setExpandedId] = useState<string | null | undefined>(undefined);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const completedSessions = useMemo(
    () =>
      [...sessions]
        .filter((s) => s.status === 'completed')
        .sort((a, b) => {
          const dateA = a.completedAt ?? a.startedAt ?? '';
          const dateB = b.completedAt ?? b.startedAt ?? '';
          return dateB.localeCompare(dateA);
        }),
    [sessions]
  );

  // Default-expand the most recent session so its details and Copy button are immediately accessible
  const activeExpandedId =
    expandedId === undefined ? (completedSessions[0]?.id ?? null) : expandedId;

  const handleToggleExpand = (sessionId: string) => {
    setExpandedId((prev) => {
      const current = prev === undefined ? (completedSessions[0]?.id ?? null) : prev;
      return current === sessionId ? null : sessionId;
    });
  };

  const handleCopy = async (session: WorkoutSession) => {
    const formatted = formatSessionAsText(session);
    const copied = await copyTextSafely(formatted);
    if (!copied) {
      setErrorMessage('Unable to copy to clipboard in this browser.');
      return;
    }
    setErrorMessage(null);
    setCopiedId(session.id);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedId(null);
    }, 2000);
  };

  const handleDeleteClick = async (sessionId: string) => {
    if (confirmDeleteId !== sessionId) {
      setConfirmDeleteId(sessionId);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        confirmTimerRef.current = null;
        setConfirmDeleteId(null);
      }, 4000);
      return;
    }

    setConfirmDeleteId(null);
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }

    try {
      setErrorMessage(null);
      await db.sessions.delete(sessionId);
      await onSessionsChanged();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete session.');
    }
  };

  return (
    <div className="space-y-4">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-300"
        >
          {errorMessage}
        </div>
      )}

      <header className="flex items-end justify-between gap-2">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-slate-900 dark:text-white">
            History
          </h1>
          <p className="mt-0.5 text-[13px] text-slate-500 dark:text-zinc-400">
            Tap any session to inspect sets or copy plain-text notes.
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-slate-200/70 dark:bg-white/10 px-2.5 py-1 font-mono text-[11px] font-bold text-slate-700 dark:text-zinc-300 tabular-nums">
          {completedSessions.length} {completedSessions.length === 1 ? 'log' : 'logs'}
        </span>
      </header>

      {completedSessions.length === 0 ? (
        <div className="rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 p-10 text-center text-sm text-slate-500 dark:text-zinc-400">
          No completed workout sessions yet.
        </div>
      ) : (
        <div className="space-y-3">
          {completedSessions.map((session) => {
            const isExpanded = activeExpandedId === session.id;
            const plainText = formatSessionAsText(session);
            const dateStr = (session.completedAt ?? session.startedAt ?? '').slice(0, 10);
            const totalWorkingSets = session.blocks.reduce(
              (acc, block) =>
                acc + block.sets.filter((s) => s.completed && s.tag !== 'warmup').length,
              0
            );
            const totalVolKg = computeSessionVolumeKg(session);
            const durationStr = formatDurationBadge(session);
            const badgeCode = (session.title || 'CU').trim().slice(0, 2).toUpperCase();
            const isConfirming = confirmDeleteId === session.id;

            return (
              <article
                key={session.id}
                className="overflow-hidden rounded-2xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-obsidian-900 transition-all"
              >
                <button
                  type="button"
                  onClick={() => handleToggleExpand(session.id)}
                  aria-expanded={isExpanded}
                  className="flex w-full items-center justify-between gap-2 p-4 text-left"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-obsidian-850 text-xs font-extrabold text-slate-700 dark:text-zinc-200">
                      {badgeCode}
                    </div>
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {session.title}
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        {dateStr} · {totalWorkingSets} sets
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <div className="text-right font-mono">
                      <span className="block text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatVolume(totalVolKg, weightUnit)}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        {durationStr}
                      </span>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-400 transition-transform ${
                        isExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-slate-100 dark:border-white/[0.06] px-4 pb-4 pt-3 space-y-3">
                    {session.sessionNotes && (
                      <p className="rounded-xl bg-slate-50 dark:bg-obsidian-850 px-3 py-2 text-xs text-slate-600 dark:text-zinc-300">
                        {session.sessionNotes}
                      </p>
                    )}

                    {/* Compact per-exercise summary rows */}
                    <div className="space-y-1.5">
                      {session.blocks.map((block) => (
                        <div
                          key={block.id}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="truncate font-medium text-slate-700 dark:text-zinc-200">
                            {block.exerciseName}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-zinc-400 tabular-nums">
                            {formatBlockQuickSummary(block, weightUnit)}
                          </span>
                        </div>
                      ))}
                    </div>

                    {/* Plain-text export preview */}
                    <pre className="overflow-x-auto rounded-xl border border-slate-200/70 dark:border-white/[0.06] bg-slate-50 dark:bg-obsidian-850 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:text-zinc-300 whitespace-pre-wrap">
                      {plainText}
                    </pre>

                    {/* Action buttons */}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopy(session)}
                        className="app-btn inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 px-3.5 py-2 text-xs font-bold text-slate-900 dark:text-white hover:border-emerald-500"
                      >
                        {copiedId === session.id ? (
                          <>
                            <ClipboardCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-600 dark:text-emerald-400">
                              Copied
                            </span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                            <span>Copy as Text Log</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteClick(session.id)}
                        className={`app-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
                          isConfirming
                            ? 'border-rose-500 bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            : 'min-w-[44px] border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-obsidian-850 text-slate-500 dark:text-zinc-400 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400'
                        }`}
                        aria-label={
                          isConfirming
                            ? `Confirm delete ${session.title} on ${dateStr}`
                            : `Delete ${session.title} on ${dateStr}`
                        }
                        title={
                          isConfirming
                            ? 'Tap again to permanently delete'
                            : 'Delete session'
                        }
                      >
                        <Trash2 className="h-4 w-4" />
                        {isConfirming && <span>Confirm?</span>}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import { Calendar, ClipboardCheck, Copy, Trash2 } from 'lucide-react';
import { db } from '../db/database';
import { formatSessionAsText } from '../domain/textExport';
import { copyTextSafely } from '../services/clipboard';
import type { WorkoutSession } from '../types/workout';

interface HistoryExportViewProps {
  sessions: WorkoutSession[];
  onSessionsChanged: () => Promise<void> | void;
}

export const HistoryExportView: React.FC<HistoryExportViewProps> = ({
  sessions,
  onSessionsChanged,
}) => {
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

  const completedSessions = [...sessions]
    .filter((s) => s.status === 'completed')
    .sort((a, b) => {
      const dateA = a.completedAt ?? a.startedAt ?? '';
      const dateB = b.completedAt ?? b.startedAt ?? '';
      return dateB.localeCompare(dateA);
    });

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
    <div className="space-y-6 pb-28">
      {errorMessage && (
        <div
          role="alert"
          className="rounded-[10px] border border-[#f43f5e]/40 bg-[#f43f5e]/10 px-4 py-3 text-sm text-[#fda4af]"
        >
          {errorMessage}
        </div>
      )}

      {/* Open Editorial Header */}
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-[#f4f5f7]">
            History &amp; notes
          </h1>
          <p className="mt-1 text-sm text-[#a1a7b3]">
            Completed sessions formatted for plain-text notes, including sled totals and L/R reps.
          </p>
        </div>
        <span className="font-mono text-[13px] text-[#7d8594]">
          {completedSessions.length} sessions
        </span>
      </header>

      {completedSessions.length === 0 ? (
        <div className="rounded-[14px] border border-white/[0.08] bg-[#131518] p-10 text-center text-sm text-[#a1a7b3]">
          No completed workout sessions yet.
        </div>
      ) : (
        <div className="space-y-4">
          {completedSessions.map((session) => {
            const plainText = formatSessionAsText(session);
            const dateStr = (session.completedAt ?? session.startedAt ?? '').slice(0, 10);
            const totalWorkingSets = session.blocks.reduce(
              (acc, block) =>
                acc + block.sets.filter((s) => s.completed && s.tag !== 'warmup').length,
              0
            );
            const isConfirming = confirmDeleteId === session.id;

            return (
              <article
                key={session.id}
                className="overflow-hidden rounded-[14px] border border-white/[0.08] bg-[#131518]"
              >
                <div className="flex flex-col gap-3 border-b border-white/[0.08] p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-base font-semibold tracking-[-0.015em] text-[#f4f5f7]">
                        {session.title}
                      </h2>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-[#a1a7b3]">
                        <Calendar className="h-3.5 w-3.5 text-[#22c55e]" />
                        {dateStr}
                      </span>
                      <span className="font-mono text-[13px] text-[#7d8594]">
                        {session.blocks.length} exercises • {totalWorkingSets} sets
                      </span>
                    </div>
                    {session.sessionNotes && (
                      <p className="mt-1 text-[13px] text-[#a1a7b3]">
                        {session.sessionNotes}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopy(session)}
                      className="app-btn inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-3.5 py-2 text-[13px] font-semibold text-[#f4f5f7] hover:border-[#22c55e]/50 sm:flex-none"
                    >
                      {copiedId === session.id ? (
                        <>
                          <ClipboardCheck className="h-4 w-4 text-[#22c55e]" />
                          <span className="text-[#4ade80]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 text-[#22c55e]" />
                          <span>Copy as Text Log</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDeleteClick(session.id)}
                      className={`app-btn inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[10px] border px-3 text-[13px] font-medium ${
                        isConfirming
                          ? 'border-[#f43f5e] bg-[#f43f5e]/20 text-[#fda4af]'
                          : 'min-w-[44px] border-white/[0.1] bg-[#0e1013] text-[#7d8594] hover:border-[#f43f5e]/40 hover:text-[#fda4af]'
                      }`}
                      aria-label={
                        isConfirming
                          ? `Confirm delete ${session.title} on ${dateStr}`
                          : `Delete ${session.title} on ${dateStr}`
                      }
                      title={isConfirming ? 'Tap again to permanently delete' : 'Delete session'}
                    >
                      <Trash2 className="h-4 w-4" />
                      {isConfirming && <span>Confirm?</span>}
                    </button>
                  </div>
                </div>

                <pre className="overflow-x-auto bg-[#0e1013] p-4 font-mono text-[13px] leading-relaxed text-[#d4d8e1] whitespace-pre-wrap sm:px-5">
                  {plainText}
                </pre>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

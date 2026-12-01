import React, { useState } from 'react';
import { Calendar, ClipboardCheck, Copy, Trash2 } from 'lucide-react';
import { db } from '../db/database';
import { formatSessionAsText } from '../domain/textExport';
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

  const completedSessions = [...sessions]
    .filter((s) => s.status === 'completed')
    .sort((a, b) => {
      const dateA = a.completedAt ?? a.startedAt;
      const dateB = b.completedAt ?? b.startedAt;
      return dateB.localeCompare(dateA);
    });

  const handleCopy = async (session: WorkoutSession) => {
    const formatted = formatSessionAsText(session);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(formatted);
    }
    setCopiedId(session.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await db.sessions.delete(sessionId);
    await onSessionsChanged();
  };

  return (
    <div className="space-y-6 pb-28">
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
            const dateStr = (session.completedAt ?? session.startedAt).slice(0, 10);
            const totalWorkingSets = session.blocks.reduce(
              (acc, block) =>
                acc + block.sets.filter((s) => s.completed && s.tag !== 'warmup').length,
              0
            );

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
                      onClick={() => handleCopy(session)}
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
                      onClick={() => handleDeleteSession(session.id)}
                      className="app-btn inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] border border-white/[0.1] bg-[#0e1013] text-[#7d8594] hover:border-[#f43f5e]/40 hover:text-[#fda4af]"
                      aria-label={`Delete ${session.title} on ${dateStr}`}
                      title="Delete session"
                    >
                      <Trash2 className="h-4 w-4" />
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

import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  Database,
  Download,
  HardDrive,
  Share2,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  exportDatabasePayload,
  getGoogleDriveServerStatus,
  getSupabaseServerStatus,
  importDatabasePayload,
  shareOrDownloadBackupFile,
  syncWithGoogleDriveServer,
  syncWithSupabaseServer,
} from '../services/backupService';

interface DriveBackupPanelProps {
  onDataRestored: () => Promise<void> | void;
}

export const DriveBackupPanel: React.FC<DriveBackupPanelProps> = ({ onDataRestored }) => {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [supabaseStatus, setSupabaseStatus] = useState<{
    configured: boolean;
    message: string;
  }>({
    configured: false,
    message: 'Checking server Supabase status...',
  });
  const [driveServerStatus, setDriveServerStatus] = useState<{
    configured: boolean;
    message: string;
  }>({
    configured: false,
    message: 'Checking server Google Drive status...',
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let mounted = true;
    Promise.all([getSupabaseServerStatus(), getGoogleDriveServerStatus()]).then(
      ([supa, drive]) => {
        if (mounted) {
          setSupabaseStatus(supa);
          setDriveServerStatus(drive);
        }
      }
    );
    return () => {
      mounted = false;
    };
  }, []);

  const handleShareOrSaveToDrive = async () => {
    try {
      const result = await shareOrDownloadBackupFile();
      setStatusMessage(
        result === 'shared'
          ? 'Opened native Share sheet. Choose Google Drive to save your backup.'
          : 'Downloaded workout backup JSON file to your device.'
      );
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : 'Share or download cancelled.'
      );
    }
  };

  const handleDirectDownload = async () => {
    const payload = await exportDatabasePayload();
    const jsonContent = JSON.stringify(payload, null, 2);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const fileName = `workout-backup-${dateStamp}.json`;

    const blob = new Blob([jsonContent], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);

    setStatusMessage(`Downloaded ${fileName} (${payload.sessions.length} sessions).`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = await importDatabasePayload(text);
      await onDataRestored();
      setStatusMessage(
        `Restored ${res.exercisesCount} exercises and ${res.sessionsCount} workout sessions.`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to import backup file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSupabaseSync = async (direction: 'push' | 'pull') => {
    setIsSyncing(true);
    try {
      const res = await syncWithSupabaseServer(direction);
      setStatusMessage(res.message);
      if (res.ok && direction === 'pull') {
        await onDataRestored();
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDriveSync = async (direction: 'push' | 'pull') => {
    setIsSyncing(true);
    try {
      const res = await syncWithGoogleDriveServer(direction);
      setStatusMessage(res.message);
      if (res.ok && direction === 'pull') {
        await onDataRestored();
      }
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="space-y-6 pb-28">
      {/* Open Editorial Header */}
      <header>
        <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-[#f4f5f7]">
          Backup &amp; Cloud Sync
        </h1>
        <p className="mt-1 text-sm text-[#a1a7b3]">
          Your workout history lives offline on this device. Sync to Supabase or export to Google Drive and JSON anytime.
        </p>
      </header>

      {/* Status Banner */}
      {statusMessage && (
        <div
          role="status"
          className="rounded-[12px] border border-[#22c55e]/35 bg-[#22c55e]/10 px-4 py-3 text-sm font-medium text-[#e2e5ec]"
        >
          {statusMessage}
        </div>
      )}

      {/* Supabase Cloud Sync (Server-Side .env) */}
      <section className="space-y-4 rounded-[14px] border border-white/[0.08] bg-[#131518] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 text-[#22c55e]" />
            <h2 className="text-base font-semibold tracking-[-0.015em] text-[#f4f5f7]">
              Supabase cloud sync
            </h2>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[13px] font-medium ${
              supabaseStatus.configured
                ? 'border-[#22c55e]/35 bg-[#22c55e]/12 text-[#4ade80]'
                : 'border-white/[0.1] bg-[#0e1013] text-[#a1a7b3]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{supabaseStatus.configured ? 'Connected' : 'Server .env not set'}</span>
          </span>
        </div>

        <p className="text-sm text-[#a1a7b3]">{supabaseStatus.message}</p>

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => handleSupabaseSync('push')}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] bg-[#22c55e] px-4 py-3 text-[13px] font-semibold text-[#090a0c] hover:bg-[#34d371] disabled:opacity-50"
          >
            <CloudUpload className="h-4 w-4 shrink-0" />
            <span>Push to Supabase</span>
          </button>

          <button
            type="button"
            disabled={isSyncing}
            onClick={() => handleSupabaseSync('pull')}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-3 text-[13px] font-semibold text-[#f4f5f7] hover:border-white/[0.24] disabled:opacity-50"
          >
            <CloudDownload className="h-4 w-4 shrink-0 text-[#a1a7b3]" />
            <span>Pull from Supabase</span>
          </button>
        </div>

        <p className="border-t border-white/[0.06] pt-3 text-[13px] leading-relaxed text-[#7d8594]">
          Credentials (<code className="font-mono text-[#d4d8e1]">SUPABASE_URL</code>,{' '}
          <code className="font-mono text-[#d4d8e1]">SUPABASE_API_KEY</code>) live strictly in server-side <code className="font-mono text-[#d4d8e1]">.env</code> / Vercel Environment Variables and are never bundled into the browser. Completed workouts also auto-push in the background when online.
        </p>
      </section>

      {/* Local & Mobile Drive Backup */}
      <section className="space-y-4 rounded-[14px] border border-white/[0.08] bg-[#131518] p-5">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-5 w-5 text-[#a1a7b3]" />
          <h2 className="text-base font-semibold tracking-[-0.015em] text-[#f4f5f7]">
            On-device &amp; mobile Drive backup
          </h2>
        </div>
        <p className="text-sm leading-relaxed text-[#a1a7b3]">
          Sessions and custom exercises are stored in IndexedDB for instant offline logging. Use Share on mobile to drop a backup straight into Google Drive with no API setup.
        </p>

        <div className="grid gap-3 sm:grid-cols-3">
          <button
            type="button"
            onClick={handleShareOrSaveToDrive}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-3 text-[13px] font-semibold text-[#f4f5f7] hover:border-white/[0.24]"
          >
            <Share2 className="h-4 w-4 shrink-0 text-[#22c55e]" />
            <span>Save / Share to Google Drive</span>
          </button>

          <button
            type="button"
            onClick={handleDirectDownload}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-3 text-[13px] font-semibold text-[#f4f5f7] hover:border-white/[0.24]"
          >
            <Download className="h-4 w-4 shrink-0 text-[#22c55e]" />
            <span>Download JSON Backup</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-3 text-[13px] font-semibold text-[#f4f5f7] hover:border-white/[0.24]"
          >
            <Upload className="h-4 w-4 shrink-0 text-[#a1a7b3]" />
            <span>Import JSON Backup</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
            aria-label="Import JSON Backup File"
          />
        </div>
      </section>

      {/* Optional Google Drive Server Sync */}
      <section className="space-y-4 rounded-[14px] border border-white/[0.08] bg-[#131518] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-5 w-5 text-[#a1a7b3]" />
            <h2 className="text-base font-semibold tracking-[-0.015em] text-[#f4f5f7]">
              Google Drive API sync (optional)
            </h2>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[13px] font-medium ${
              driveServerStatus.configured
                ? 'border-[#22c55e]/35 bg-[#22c55e]/12 text-[#4ade80]'
                : 'border-white/[0.1] bg-[#0e1013] text-[#a1a7b3]'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{driveServerStatus.configured ? 'Connected' : 'Server .env not set'}</span>
          </span>
        </div>

        <p className="text-sm text-[#a1a7b3]">{driveServerStatus.message}</p>

        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => handleDriveSync('push')}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-3 text-[13px] font-semibold text-[#f4f5f7] hover:border-white/[0.24] disabled:opacity-50"
          >
            <CloudUpload className="h-4 w-4 text-[#22c55e]" />
            <span>Push to Google Drive</span>
          </button>

          <button
            type="button"
            disabled={isSyncing}
            onClick={() => handleDriveSync('pull')}
            className="app-btn flex min-h-[48px] items-center justify-center gap-2 rounded-[10px] border border-white/[0.12] bg-[#1b1e23] px-4 py-3 text-[13px] font-semibold text-[#f4f5f7] hover:border-white/[0.24] disabled:opacity-50"
          >
            <CloudDownload className="h-4 w-4 text-[#a1a7b3]" />
            <span>Pull from Google Drive</span>
          </button>
        </div>
      </section>
    </div>
  );
};

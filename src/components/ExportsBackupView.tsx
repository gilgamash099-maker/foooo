import { Archive, Download, FileJson, FileSpreadsheet, FileText, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, formatRelativeTime } from '../lib/api';

interface ExportHistoryItem {
  id: string;
  filename: string;
  export_format: string;
  card_count: number;
  export_status: string;
  created_at: string;
}

interface BackupFileItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export function ExportsBackupView() {
  const [includePending, setIncludePending] = useState(true);
  const [history, setHistory] = useState<ExportHistoryItem[]>([]);
  const [backups, setBackups] = useState<BackupFileItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    const [h, b] = await Promise.all([
      apiFetch<ExportHistoryItem[]>('/api/exports/history'),
      apiFetch<BackupFileItem[]>('/api/backups'),
    ]);
    setHistory(h);
    setBackups(b);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const triggerDownload = (format: 'csv' | 'xlsx' | 'json') => {
    const url = `/api/exports/${format}?includePending=${includePending ? 'true' : 'false'}`;
    const a = document.createElement('a');
    a.href = url;
    a.click();
    window.setTimeout(() => void refresh(), 700);
  };

  const handleCreateBackup = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ filename: string; cardCount: number }>('/api/backups/create', {
        method: 'POST',
      });
      setMessage(`Created SQLite snapshot ${res.filename} (${res.cardCount} cards).`);
      await refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Backup creation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-bold text-white">Collection Exports &amp; Backup</h2>
        <p className="text-xs text-[#8B98AB] mt-1">
          Export your organized sports card collection to CSV, Excel (.xlsx), or JSON, and create local SQLite database backups.
        </p>
      </div>

      {/* Export Controls */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold text-white">Export Collection Data</h3>
          <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
            <input
              type="checkbox"
              checked={includePending}
              onChange={(e) => setIncludePending(e.target.checked)}
              className="rounded accent-blue-500 w-4 h-4"
            />
            <span>Include cards pending review</span>
          </label>
        </div>

        <div className="grid sm:grid-cols-3 gap-4">
          <button
            onClick={() => triggerDownload('csv')}
            className="p-4 rounded-lg border border-[#232B3A] bg-[#0D1117] hover:border-blue-500/50 text-left space-y-2 transition-colors"
          >
            <FileText className="w-5 h-5 text-blue-400" />
            <p className="text-sm font-semibold text-white">CSV Spreadsheet</p>
            <p className="text-xs text-[#8B98AB]">
              Formula-safe RFC 4180 CSV compatible with Google Sheets and LibreOffice.
            </p>
          </button>

          <button
            onClick={() => triggerDownload('xlsx')}
            className="p-4 rounded-lg border border-[#232B3A] bg-[#0D1117] hover:border-emerald-500/50 text-left space-y-2 transition-colors"
          >
            <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
            <p className="text-sm font-semibold text-white">Excel Workbook (.xlsx)</p>
            <p className="text-xs text-[#8B98AB]">
              Multi-sheet workbook containing Collection Inventory and Storage Boxes.
            </p>
          </button>

          <button
            onClick={() => triggerDownload('json')}
            className="p-4 rounded-lg border border-[#232B3A] bg-[#0D1117] hover:border-amber-500/50 text-left space-y-2 transition-colors"
          >
            <FileJson className="w-5 h-5 text-amber-400" />
            <p className="text-sm font-semibold text-white">Full JSON Archive</p>
            <p className="text-xs text-[#8B98AB]">
              Structured archive with cards, storage boxes, and verified price history.
            </p>
          </button>
        </div>
      </section>

      {/* SQLite Backup Snapshots */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="font-display text-base font-semibold text-white">Database Backups</h3>
          </div>
          <button
            disabled={busy}
            onClick={() => void handleCreateBackup()}
            className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>{busy ? 'Creating…' : 'Create SQLite Backup'}</span>
          </button>
        </div>

        {message && (
          <p className="text-xs text-emerald-400">{message}</p>
        )}

        {backups.length === 0 ? (
          <p className="text-xs text-[#8B98AB] py-4">
            No snapshots created yet. Backups never overwrite existing files.
          </p>
        ) : (
          <div className="divide-y divide-[#1E2634] border-t border-[#232B3A]">
            {backups.map((b) => (
              <div key={b.filename} className="py-3 flex items-center justify-between gap-4 text-xs">
                <div className="min-w-0">
                  <p className="font-mono text-white truncate">{b.filename}</p>
                  <p className="text-[#8B98AB]">
                    {(b.sizeBytes / 1024).toFixed(1)} KB · {formatRelativeTime(b.createdAt)}
                  </p>
                </div>
                <a
                  href={`/api/backups/download/${encodeURIComponent(b.filename)}`}
                  className="px-3 py-1.5 rounded border border-[#2C3648] bg-[#0D1117] hover:bg-[#1A2130] text-[#CBD5E1] flex items-center gap-1.5 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Export History */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232B3A] text-sm font-semibold text-white">
          Export &amp; Backup History
        </div>
        {history.length === 0 ? (
          <p className="p-6 text-xs text-[#8B98AB]">No exports recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#232B3A] text-[#8B98AB] text-left">
                  <th className="py-2.5 px-5 font-medium">File</th>
                  <th className="py-2.5 px-3 font-medium">Format</th>
                  <th className="py-2.5 px-3 font-medium text-right">Records</th>
                  <th className="py-2.5 px-5 font-medium text-right">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {history.map((h) => (
                  <tr key={h.id}>
                    <td className="py-2.5 px-5 font-mono text-white">{h.filename}</td>
                    <td className="py-2.5 px-3 uppercase text-[#94A3B8]">{h.export_format}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {h.card_count}
                    </td>
                    <td className="py-2.5 px-5 text-right text-[#8B98AB]">
                      {formatRelativeTime(h.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

import {
  Camera,
  CheckSquare,
  Pause,
  Play,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { apiFetch, formatConfidence, formatRelativeTime } from '../lib/api';
import { processUploadedFile } from '../lib/imageUtils';
import type { NavTab, QueueStatus, ScanRecord, ScannerTelemetry } from '../types';

interface ScanQueueViewProps {
  scans: ScanRecord[];
  queueStatus: QueueStatus;
  activeScanners: ScannerTelemetry[];
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onOpenReviewCard: (cardId: string) => void;
}

export function ScanQueueView({
  scans,
  queueStatus,
  activeScanners,
  onRefresh,
  onNavigate,
  onOpenReviewCard,
}: ScanQueueViewProps) {
  const [filter, setFilter] = useState<string>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const backFileRef = useRef<HTMLInputElement | null>(null);
  const [targetBackScanId, setTargetBackScanId] = useState<string | null>(null);

  const filtered = scans.filter((s) => (filter === 'all' ? true : s.scan_status === filter));

  const toggleQueuePause = async () => {
    setQueueBusy(true);
    try {
      await apiFetch(queueStatus.paused ? '/api/queue/resume' : '/api/queue/pause', {
        method: 'POST',
      });
      onRefresh();
    } finally {
      setQueueBusy(false);
    }
  };

  const retryAllFailed = async () => {
    setQueueBusy(true);
    try {
      await apiFetch('/api/queue/retry-failed', { method: 'POST' });
      onRefresh();
    } finally {
      setQueueBusy(false);
    }
  };

  const triggerProcess = async (scanId: string) => {
    setBusyId(scanId);
    try {
      await apiFetch(`/api/scans/${scanId}/process`, { method: 'POST' });
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const deleteScan = async (scanId: string) => {
    setBusyId(scanId);
    try {
      await apiFetch(`/api/scans/${scanId}`, { method: 'DELETE' });
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleAttachBack = async (file: File | undefined) => {
    if (!file || !targetBackScanId) return;
    setBusyId(targetBackScanId);
    try {
      const processed = await processUploadedFile(file);
      await apiFetch(`/api/scans/${targetBackScanId}/attach-back`, {
        method: 'PUT',
        body: JSON.stringify({ backImage: processed.dataUrl, reprocess: true }),
      });
      onRefresh();
    } finally {
      setBusyId(null);
      setTargetBackScanId(null);
    }
  };

  const counts = {
    all: scans.length,
    queued: scans.filter((s) => s.scan_status === 'queued').length,
    processing: scans.filter((s) => s.scan_status === 'processing').length,
    needs_review: scans.filter((s) => s.scan_status === 'needs_review').length,
    completed: scans.filter((s) => s.scan_status === 'completed').length,
    failed: scans.filter((s) => s.scan_status === 'failed').length,
  };

  return (
    <div className="space-y-5">
      {/* Live Queue Control & Active Scanner Strip */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div>
            <p className="text-[#8B98AB]">AI Queue</p>
            <p
              className={`font-medium mt-0.5 ${
                queueStatus.paused
                  ? 'text-amber-400'
                  : queueStatus.activeScanId
                    ? 'text-blue-400'
                    : 'text-emerald-400'
              }`}
            >
              {queueStatus.paused
                ? 'Paused'
                : queueStatus.activeScanId
                  ? `Processing ${queueStatus.activeScanId}`
                  : 'Running (Idle)'}
            </p>
          </div>
          <div>
            <p className="text-[#8B98AB]">Pending / Failed</p>
            <p className="font-mono tabular-nums text-white mt-0.5">
              {queueStatus.pendingCount} / {queueStatus.failedCount}
            </p>
          </div>
          <div>
            <p className="text-[#8B98AB]">Processed This Session</p>
            <p className="font-mono tabular-nums text-white mt-0.5">
              {queueStatus.totalProcessedSession}
            </p>
          </div>
          {activeScanners.length > 0 && (
            <div className="flex items-center gap-2 text-emerald-400">
              <Smartphone className="w-4 h-4 shrink-0" />
              <span>
                {activeScanners.length} live {activeScanners.length === 1 ? 'scanner' : 'scanners'} (
                {activeScanners.map((s) => `${s.deviceName}: ${s.paused ? 'paused' : s.mode}`).join(', ')})
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {counts.failed > 0 && (
            <button
              disabled={queueBusy}
              onClick={() => void retryAllFailed()}
              className="px-3 py-2 rounded-md border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-medium flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry All Failed ({counts.failed})</span>
            </button>
          )}
          <button
            disabled={queueBusy}
            onClick={() => void toggleQueuePause()}
            className={`px-3.5 py-2 rounded-md text-xs font-medium flex items-center gap-1.5 ${
              queueStatus.paused
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'border border-[#2C3648] bg-[#1A2130] hover:bg-[#222B3D] text-white'
            }`}
          >
            {queueStatus.paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{queueStatus.paused ? 'Resume Queue' : 'Pause Queue'}</span>
          </button>
        </div>
      </section>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-md bg-[#141923] border border-[#232B3A] overflow-x-auto">
          {(
            [
              ['all', `All (${counts.all})`],
              ['queued', `Queued (${counts.queued})`],
              ['processing', `Processing (${counts.processing})`],
              ['needs_review', `Review (${counts.needs_review})`],
              ['completed', `Done (${counts.completed})`],
              ['failed', `Failed (${counts.failed})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setFilter(id)}
              className={`px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                filter === id ? 'bg-blue-600 text-white' : 'text-[#94A3B8] hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={onRefresh}
          className="px-3 py-2 rounded-md border border-[#232B3A] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-[#CBD5E1] flex items-center gap-1.5 self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Queue</span>
        </button>
      </div>

      <input
        ref={backFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          void handleAttachBack(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <section className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-3">
            <Camera className="w-8 h-8 text-[#475569] mx-auto" />
            <p className="text-sm font-medium text-white">No scans in this queue view</p>
            <p className="text-xs text-[#8B98AB]">
              Captured card stills from your phone or desktop uploads appear here in real time.
            </p>
            <button
              onClick={() => onNavigate('scanner')}
              className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
            >
              Open Live Scanner
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#232B3A] text-xs text-[#8B98AB] text-left">
                  <th className="py-3 px-4 font-medium">Images</th>
                  <th className="py-3 px-3 font-medium">Scan / Card</th>
                  <th className="py-3 px-3 font-medium">Mode</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-3 font-medium">Captured</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {filtered.map((scan) => (
                  <tr key={scan.id} className="hover:bg-[#1A2130]/70 transition-colors">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-1.5">
                        <div className="w-10 h-14 rounded bg-[#0D1117] border border-[#232B3A] overflow-hidden shrink-0">
                          {scan.front_image_path && (
                            <img
                              src={scan.front_image_path}
                              alt="Front"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        {scan.back_image_path ? (
                          <div className="w-10 h-14 rounded bg-[#0D1117] border border-[#232B3A] overflow-hidden shrink-0">
                            <img
                              src={scan.back_image_path}
                              alt="Back"
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setTargetBackScanId(scan.id);
                              backFileRef.current?.click();
                            }}
                            className="w-10 h-14 rounded border border-dashed border-[#334155] hover:border-blue-400 text-[#64748B] hover:text-blue-400 flex flex-col items-center justify-center text-[9px]"
                            title="Attach back image for stronger identification"
                          >
                            <Upload className="w-3 h-3 mb-0.5" />
                            <span>Back</span>
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-3">
                      <p className="font-medium text-white">
                        {scan.cardPlayer || 'Awaiting AI identification'}
                      </p>
                      <p className="text-xs text-[#8B98AB] font-mono">
                        {scan.id}
                        {scan.deviceName ? ` · ${scan.deviceName}` : ''}
                      </p>
                      {scan.error_message && (
                        <p className="text-xs text-red-400 mt-0.5 max-w-md truncate">
                          {scan.error_message}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs text-[#CBD5E1] capitalize whitespace-nowrap">
                      {scan.capture_mode.replace('_', ' / ')}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <p
                        className={`text-xs font-medium ${
                          scan.scan_status === 'completed'
                            ? 'text-emerald-400'
                            : scan.scan_status === 'failed'
                              ? 'text-red-400'
                              : scan.scan_status === 'needs_review'
                                ? 'text-amber-400'
                                : 'text-blue-400'
                        }`}
                      >
                        {scan.scan_status === 'needs_review'
                          ? 'Needs review'
                          : scan.scan_status === 'processing'
                            ? 'Identifying…'
                            : scan.scan_status.charAt(0).toUpperCase() + scan.scan_status.slice(1)}
                      </p>
                      {scan.cardConfidence != null && (
                        <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                          {formatConfidence(scan.cardConfidence)} confidence
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-3 text-xs text-[#8B98AB] whitespace-nowrap">
                      {formatRelativeTime(scan.created_at)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {scan.card_id && (
                          <button
                            onClick={() => onOpenReviewCard(scan.card_id!)}
                            className="px-2.5 py-1.5 rounded border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-medium flex items-center gap-1"
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                            <span>Review</span>
                          </button>
                        )}
                        {(scan.scan_status === 'queued' || scan.scan_status === 'failed') && (
                          <button
                            disabled={busyId === scan.id}
                            onClick={() => void triggerProcess(scan.id)}
                            className="px-2.5 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1 disabled:opacity-50"
                          >
                            <Play className="w-3 h-3" />
                            <span>{scan.scan_status === 'failed' ? 'Retry AI' : 'Run AI'}</span>
                          </button>
                        )}
                        <button
                          disabled={busyId === scan.id}
                          onClick={() => void deleteScan(scan.id)}
                          className="p-1.5 rounded border border-[#232B3A] hover:border-red-500/40 text-[#8B98AB] hover:text-red-400"
                          title="Remove from queue (preserves card images)"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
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

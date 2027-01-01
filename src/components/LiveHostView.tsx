import {
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  QrCode,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../lib/api';
import { processUploadedFile } from '../lib/imageUtils';
import type { CardRecord, NavTab, QueueStatus, ScanRecord, ScannerTelemetry } from '../types';

interface LiveHostViewProps {
  cards: CardRecord[];
  scans: ScanRecord[];
  queueStatus: QueueStatus;
  activeScanners: ScannerTelemetry[];
  socketConnected: boolean;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onSelectCard: (cardId: string) => void;
}

interface ParallelBucket {
  parallel: string;
  isSpecial: boolean;
  items: CardRecord[];
}

interface SetBucket {
  setName: string;
  totalCount: number;
  parallels: ParallelBucket[];
}

interface YearBucket {
  year: string;
  totalCount: number;
  sets: SetBucket[];
}

function buildSimpleDescription(card: CardRecord): string {
  const parts: string[] = [];
  if (card.team) parts.push(card.team);
  if (card.cardNumber) parts.push(`#${card.cardNumber}`);
  if (card.rookie) parts.push('Rookie');
  if (card.insertCard) parts.push('Insert');
  if (card.autograph) parts.push('Auto');
  if (card.patch) parts.push('Patch');
  else if (card.memorabilia) parts.push('Memorabilia');
  if (card.serialNumber) parts.push(card.serialNumber);
  if (card.condition === 'Graded' && card.gradingCompany && card.gradingCompany !== 'Raw') {
    parts.push(`${card.gradingCompany} ${card.grade}`.trim());
  }
  if (parts.length > 0) return parts.join(' · ');
  if (card.sport && card.sport !== 'Other') return card.sport;
  return card.id;
}

function getSetLabel(card: CardRecord): string {
  const label = [card.manufacturer, card.setName].filter(Boolean).join(' ').trim();
  return label || 'Unknown Set';
}

function getParallelLabel(card: CardRecord): string {
  const raw = card.parallel?.trim();
  if (raw) return raw;
  if (card.refractor) return 'Refractor';
  if (card.insertCard) return 'Insert';
  return 'Base';
}

function getYearLabel(card: CardRecord): string {
  return card.year ? String(card.year) : 'Unknown Year';
}

function csvSafeCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function LiveHostView({
  cards,
  scans,
  queueStatus,
  activeScanners,
  socketConnected,
  loading,
  onRefresh,
  onNavigate,
  onSelectCard,
}: LiveHostViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [collapsedYears, setCollapsedYears] = useState<Set<string>>(() => new Set());
  const [collapsedSets, setCollapsedSets] = useState<Set<string>>(() => new Set());

  const onlineScanners = useMemo(
    () => activeScanners.filter((s) => s.active),
    [activeScanners]
  );

  const liveScans = useMemo(
    () =>
      scans.filter(
        (s) =>
          s.scan_status === 'queued' ||
          s.scan_status === 'processing' ||
          s.scan_status === 'failed'
      ),
    [scans]
  );

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const visible = cards.filter((c) => c.identificationStatus !== 'rejected');
    if (!q) return visible;
    return visible.filter((c) => {
      const hay = [
        c.player,
        c.team,
        c.sport,
        c.year ? String(c.year) : '',
        c.manufacturer,
        c.setName,
        getParallelLabel(c),
        c.cardNumber,
        c.serialNumber,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [cards, searchQuery]);

  // Nested Year -> Set -> Parallel hierarchy (special parallels first, Base last)
  const yearTree = useMemo<YearBucket[]>(() => {
    const yearMap = new Map<string, Map<string, Map<string, CardRecord[]>>>();

    for (const card of filteredCards) {
      const y = getYearLabel(card);
      const s = getSetLabel(card);
      const p = getParallelLabel(card);

      let setMap = yearMap.get(y);
      if (!setMap) {
        setMap = new Map();
        yearMap.set(y, setMap);
      }
      let parallelMap = setMap.get(s);
      if (!parallelMap) {
        parallelMap = new Map();
        setMap.set(s, parallelMap);
      }
      const list = parallelMap.get(p) || [];
      list.push(card);
      parallelMap.set(p, list);
    }

    const years: YearBucket[] = [];
    for (const [year, setMap] of yearMap.entries()) {
      const sets: SetBucket[] = [];
      let yearTotal = 0;

      for (const [setName, parallelMap] of setMap.entries()) {
        const parallels: ParallelBucket[] = [];
        let setTotal = 0;

        for (const [parallel, items] of parallelMap.entries()) {
          items.sort((a, b) => a.player.localeCompare(b.player));
          setTotal += items.length;
          parallels.push({
            parallel,
            isSpecial: parallel !== 'Base',
            items,
          });
        }

        parallels.sort((a, b) => {
          if (a.parallel === 'Base') return 1;
          if (b.parallel === 'Base') return -1;
          return a.parallel.localeCompare(b.parallel);
        });

        yearTotal += setTotal;
        sets.push({ setName, totalCount: setTotal, parallels });
      }

      sets.sort((a, b) => {
        if (a.setName === 'Unknown Set') return 1;
        if (b.setName === 'Unknown Set') return -1;
        return a.setName.localeCompare(b.setName);
      });

      years.push({ year, totalCount: yearTotal, sets });
    }

    years.sort((a, b) => {
      if (a.year === 'Unknown Year') return 1;
      if (b.year === 'Unknown Year') return -1;
      return Number(b.year) - Number(a.year);
    });

    return years;
  }, [filteredCards]);

  // Flat sorted rows matching the exact Year -> Set -> Parallel -> Player order for export
  const buildExportRows = () => {
    const rows: Array<Record<string, string | number>> = [];
    for (const y of yearTree) {
      for (const s of y.sets) {
        for (const p of s.parallels) {
          for (const c of p.items) {
            rows.push({
              Year: c.year ?? '',
              Set: getSetLabel(c),
              Parallel: p.parallel,
              Player: c.player,
              Description: buildSimpleDescription(c),
              'Card #': c.cardNumber || '',
              Team: c.team || '',
              Sport: c.sport || '',
              Rookie: c.rookie ? 'Yes' : 'No',
              Insert: c.insertCard ? 'Yes' : 'No',
              Autograph: c.autograph ? 'Yes' : 'No',
              'Patch / Mem': c.patch ? 'Patch' : c.memorabilia ? 'Memorabilia' : '',
              'Serial #': c.serialNumber || '',
              Condition:
                c.condition === 'Graded' && c.gradingCompany && c.gradingCompany !== 'Raw'
                  ? `${c.gradingCompany} ${c.grade}`.trim()
                  : 'Raw',
              'Confidence %': Math.round((c.overallConfidence || 0) * 100),
              Notes: c.evidenceNotes || c.notes || '',
            });
          }
        }
      }
    }
    return rows;
  };

  const handleExportCsv = () => {
    const rows = buildExportRows();
    if (rows.length === 0) return;
    const headers = Object.keys(rows[0]);
    const lines = [
      headers.map(csvSafeCell).join(','),
      ...rows.map((r) => headers.map((h) => csvSafeCell(r[h])).join(',')),
    ];
    const stamp = new Date().toISOString().slice(0, 10);
    downloadBlob(
      new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' }),
      `aiscan-sorted-${stamp}.csv`
    );
    setExportOpen(false);
  };

  const handleExportExcel = () => {
    const rows = buildExportRows();
    if (rows.length === 0) return;
    const sheet = XLSX.utils.json_to_sheet(rows);
    sheet['!cols'] = [
      { wch: 8 },
      { wch: 24 },
      { wch: 20 },
      { wch: 24 },
      { wch: 30 },
      { wch: 10 },
      { wch: 18 },
      { wch: 12 },
      { wch: 8 },
      { wch: 8 },
      { wch: 10 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
      { wch: 40 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Sorted Cards');
    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `aiscan-sorted-${stamp}.xlsx`);
    setExportOpen(false);
  };

  const handleFilesUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 40);
    setUploadError(null);
    setUploadingCount(files.length);

    for (let i = 0; i < files.length; i++) {
      try {
        const processed = await processUploadedFile(files[i]);
        await apiFetch('/api/scans/upload', {
          method: 'POST',
          body: JSON.stringify({
            frontImage: processed.dataUrl,
            backImage: null,
            captureMode: files.length > 1 ? 'batch' : 'manual',
            imageFingerprint: processed.fingerprint,
            imageFingerprint180: processed.fingerprint180,
            clientCaptureId: `host-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
            skipDuplicateCheck: true,
            autoProcess: true,
          }),
        });
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : 'Could not upload image.');
      } finally {
        setUploadingCount((prev) => Math.max(0, prev - 1));
      }
    }
    onRefresh();
  };

  const handleRetryScan = async (scanId: string) => {
    try {
      await apiFetch(`/api/scans/${scanId}/retry`, { method: 'POST' });
      onRefresh();
    } catch {
      // handled on next sync
    }
  };

  const toggleYear = (year: string) => {
    setCollapsedYears((prev) => {
      const next = new Set(prev);
      if (next.has(year)) next.delete(year);
      else next.add(year);
      return next;
    });
  };

  const toggleSet = (key: string) => {
    setCollapsedSets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const hasActivity = cards.length > 0 || liveScans.length > 0 || uploadingCount > 0;
  const activeCount = queueStatus.pendingCount + queueStatus.processingCount;

  const statusHeadline = !socketConnected
    ? 'Reconnecting…'
    : uploadingCount > 0
      ? `Uploading ${uploadingCount} ${uploadingCount === 1 ? 'card' : 'cards'}…`
      : activeCount > 0
        ? `Identifying live · ${activeCount} in queue`
        : onlineScanners.length > 0
          ? `${onlineScanners.length} ${onlineScanners.length === 1 ? 'phone' : 'phones'} connected`
          : 'Ready to receive scans';

  return (
    <div
      className="space-y-6"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        void handleFilesUpload(e.dataTransfer.files);
      }}
    >
      {/* Hidden shared upload input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesUpload(e.target.files);
          e.target.value = '';
        }}
      />

      {isDragging && (
        <div className="fixed inset-0 z-50 pointer-events-none bg-blue-600/10 border-2 border-dashed border-blue-500 flex items-center justify-center">
          <div className="bg-[#0D1117]/95 border border-blue-500/50 rounded-xl px-6 py-4 text-sm font-medium text-white">
            Drop card photos to scan and sort automatically
          </div>
        </div>
      )}

      {/* Calm Host Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-2xl font-bold tracking-tight text-white">
            Live Scan Host
          </h2>
          <p className="text-sm text-[#8B98AB] flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                !socketConnected
                  ? 'bg-red-500'
                  : activeCount > 0 || uploadingCount > 0
                    ? 'bg-blue-400'
                    : onlineScanners.length > 0
                      ? 'bg-emerald-500'
                      : 'bg-[#64748B]'
              }`}
            />
            <span>{statusHeadline}</span>
            {filteredCards.length > 0 && (
              <span className="text-[#64748B]">
                · {filteredCards.length} {filteredCards.length === 1 ? 'card' : 'cards'}
              </span>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {filteredCards.length > 0 && (
            <div className="relative">
              <button
                onClick={() => setExportOpen((v) => !v)}
                className="min-h-[40px] px-3.5 rounded-md border border-[#2C3648] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export</span>
                <ChevronDown className="w-3 h-3 text-[#8B98AB]" />
              </button>

              {exportOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setExportOpen(false)}
                  />
                  <div className="absolute right-0 mt-1.5 z-30 w-44 rounded-lg border border-[#232B3A] bg-[#141923] shadow-xl py-1 text-xs">
                    <button
                      onClick={handleExportExcel}
                      className="w-full text-left px-3.5 py-2.5 text-white hover:bg-[#1A2130] transition-colors"
                    >
                      Excel (.xlsx)
                    </button>
                    <button
                      onClick={handleExportCsv}
                      className="w-full text-left px-3.5 py-2.5 text-[#CBD5E1] hover:bg-[#1A2130] transition-colors"
                    >
                      CSV spreadsheet
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          <button
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3.5 rounded-md border border-[#232B3A] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-[#CBD5E1] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload</span>
          </button>

          <button
            onClick={() => onNavigate('network')}
            className="min-h-[40px] px-3.5 rounded-md border border-[#232B3A] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-[#CBD5E1] flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Pair Phone</span>
          </button>

          <button
            onClick={() => onNavigate('scanner')}
            className="min-h-[40px] px-4 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Scan</span>
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="rounded-lg border border-red-500/30 bg-red-950/20 px-4 py-2.5 text-xs text-red-300">
          {uploadError}
        </div>
      )}

      {/* Live In-Flight Scanning Strip */}
      {(liveScans.length > 0 || uploadingCount > 0) && (
        <section className="rounded-xl border border-blue-500/25 bg-[#111722] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-blue-300 flex items-center gap-2">
              {activeCount > 0 || uploadingCount > 0 ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : null}
              <span>Scanning Now ({liveScans.length + uploadingCount})</span>
            </h3>
            {queueStatus.paused && (
              <span className="text-xs text-amber-400">Queue paused</span>
            )}
          </div>

          <div className="flex items-center gap-3 overflow-x-auto pb-1">
            {Array.from({ length: uploadingCount }).map((_, idx) => (
              <div
                key={`up-${idx}`}
                className="shrink-0 w-44 rounded-lg border border-[#232B3A] bg-[#0D1117] p-2.5 flex items-center gap-2.5"
              >
                <div className="w-10 h-14 rounded bg-[#141923] flex items-center justify-center shrink-0">
                  <Loader2 className="w-4 h-4 text-blue-400 animate-spin" />
                </div>
                <div className="min-w-0 text-xs">
                  <p className="text-white font-medium truncate">Uploading…</p>
                  <p className="text-[#64748B] truncate">Sending still</p>
                </div>
              </div>
            ))}

            {liveScans.map((scan) => (
              <div
                key={scan.id}
                className="shrink-0 w-52 rounded-lg border border-[#232B3A] bg-[#0D1117] p-2.5 flex items-center gap-2.5"
              >
                <div className="w-10 h-14 rounded bg-[#141923] overflow-hidden shrink-0 flex items-center justify-center">
                  {scan.front_image_path ? (
                    <img
                      src={scan.front_image_path}
                      alt={scan.id}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="w-4 h-4 text-[#475569]" />
                  )}
                </div>
                <div className="min-w-0 flex-1 text-xs space-y-0.5">
                  <p className="text-white font-medium truncate">
                    {scan.cardPlayer || scan.id}
                  </p>
                  {scan.scan_status === 'processing' && (
                    <p className="text-blue-400 flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Identifying…</span>
                    </p>
                  )}
                  {scan.scan_status === 'queued' && (
                    <p className="text-[#8B98AB]">Queued</p>
                  )}
                  {scan.scan_status === 'failed' && (
                    <button
                      onClick={() => void handleRetryScan(scan.id)}
                      className="text-red-400 hover:text-red-300 flex items-center gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Calm Empty Host State */}
      {!loading && !hasActivity && (
        <section className="rounded-xl border border-[#232B3A] bg-[#141923] px-6 py-16 text-center flex flex-col items-center space-y-5">
          <div className="w-14 h-14 rounded-full bg-[#0D1117] border border-[#232B3A] flex items-center justify-center">
            <Layers className="w-6 h-6 text-[#64748B]" />
          </div>
          <div className="max-w-md space-y-2">
            <h3 className="font-display text-lg font-semibold text-white">
              Waiting for your first card
            </h3>
            <p className="text-sm text-[#8B98AB]">
              Scan from your phone or drop photos here. Every card organizes automatically by{' '}
              <span className="text-[#CBD5E1]">Year → Set → Parallel</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              onClick={() => onNavigate('scanner')}
              className="min-h-[44px] px-5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center gap-2 transition-colors"
            >
              <Camera className="w-4 h-4" />
              <span>Start Scanning</span>
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] px-5 rounded-md border border-[#2C3648] bg-[#1A2130] hover:bg-[#222B3D] text-white text-sm font-medium flex items-center gap-2 transition-colors"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Photos</span>
            </button>
          </div>
        </section>
      )}

      {/* Nested Year -> Set -> Parallel Sorted View */}
      {(cards.length > 0 || loading) && (
        <div className="space-y-4">
          {/* Lightweight Filter Row */}
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-[#64748B] font-medium">
              Sorted: Year → Set → Parallel
            </p>
            <div className="relative w-56 sm:w-72">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter player, year, set, parallel…"
                className="w-full min-h-[38px] pl-8 pr-3 rounded-lg bg-[#141923] border border-[#232B3A] text-xs text-white placeholder-[#64748B] focus:outline-none focus:border-blue-500/60"
              />
            </div>
          </div>

          {yearTree.length === 0 && !loading ? (
            <div className="rounded-xl border border-[#232B3A] bg-[#141923] py-12 text-center text-sm text-[#8B98AB]">
              No cards match “{searchQuery}”.
            </div>
          ) : (
            <div className="space-y-4">
              {yearTree.map((yearGroup) => {
                const yearCollapsed = collapsedYears.has(yearGroup.year);
                return (
                  <section
                    key={yearGroup.year}
                    className="rounded-xl border border-[#232B3A] bg-[#141923] overflow-hidden"
                  >
                    {/* Level 1: Year Header */}
                    <button
                      onClick={() => toggleYear(yearGroup.year)}
                      className="w-full px-5 py-3.5 bg-[#10151E] hover:bg-[#151C28] border-b border-[#232B3A] flex items-center justify-between transition-colors"
                    >
                      <span className="flex items-center gap-2.5">
                        {yearCollapsed ? (
                          <ChevronRight className="w-4 h-4 text-[#64748B]" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-[#8B98AB]" />
                        )}
                        <span className="font-display text-base font-bold text-white font-mono tabular-nums">
                          {yearGroup.year}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-xs text-[#64748B]">
                        {yearGroup.totalCount} {yearGroup.totalCount === 1 ? 'card' : 'cards'}
                      </span>
                    </button>

                    {/* Level 2: Sets inside Year */}
                    {!yearCollapsed && (
                      <div className="divide-y divide-[#232B3A]">
                        {yearGroup.sets.map((setGroup) => {
                          const setKey = `${yearGroup.year}::${setGroup.setName}`;
                          const setCollapsed = collapsedSets.has(setKey);
                          return (
                            <div key={setKey}>
                              <button
                                onClick={() => toggleSet(setKey)}
                                className="w-full px-5 pl-9 py-2.5 bg-[#141923] hover:bg-[#1A2130] flex items-center justify-between transition-colors"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  {setCollapsed ? (
                                    <ChevronRight className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-[#8B98AB] shrink-0" />
                                  )}
                                  <span className="text-sm font-semibold text-[#E2E8F0] truncate">
                                    {setGroup.setName}
                                  </span>
                                </span>
                                <span className="font-mono tabular-nums text-xs text-[#64748B] shrink-0 ml-2">
                                  {setGroup.totalCount}
                                </span>
                              </button>

                              {/* Level 3: Parallels inside Set */}
                              {!setCollapsed && (
                                <div className="pb-1 bg-[#0E131B]">
                                  {setGroup.parallels.map((pGroup) => (
                                    <div key={`${setKey}::${pGroup.parallel}`}>
                                      <div className="px-5 pl-14 py-1.5 flex items-center justify-between border-t border-[#1C2432]">
                                        <span
                                          className={`text-xs font-semibold ${
                                            pGroup.isSpecial ? 'text-blue-400' : 'text-[#8B98AB]'
                                          }`}
                                        >
                                          {pGroup.parallel}
                                        </span>
                                        <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                                          {pGroup.items.length}
                                        </span>
                                      </div>

                                      <div className="divide-y divide-[#18202C]">
                                        {pGroup.items.map((card) => (
                                          <button
                                            key={card.id}
                                            onClick={() => onSelectCard(card.id)}
                                            className="w-full text-left px-5 pl-14 py-2.5 hover:bg-[#171E2B] transition-colors flex items-center gap-3.5"
                                          >
                                            <div className="w-9 h-12 rounded bg-[#0D1117] border border-[#232B3A] overflow-hidden shrink-0 flex items-center justify-center">
                                              {card.frontImageUrl ? (
                                                <img
                                                  src={card.frontImageUrl}
                                                  alt={card.player}
                                                  referrerPolicy="no-referrer"
                                                  className="w-full h-full object-cover"
                                                />
                                              ) : (
                                                <Layers className="w-3.5 h-3.5 text-[#475569]" />
                                              )}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                              <p className="text-sm font-medium text-white truncate flex items-center gap-2">
                                                <span className="truncate">{card.player}</span>
                                                {card.serialNumber && (
                                                  <span className="font-mono text-[11px] text-amber-400 shrink-0">
                                                    {card.serialNumber}
                                                  </span>
                                                )}
                                                {card.identificationStatus === 'pending_review' && (
                                                  <span
                                                    className="w-1.5 h-1.5 rounded-full bg-amber-400/80 shrink-0"
                                                    title="Review suggested"
                                                  />
                                                )}
                                              </p>
                                              <p className="text-xs text-[#8B98AB] truncate">
                                                {buildSimpleDescription(card)}
                                              </p>
                                            </div>
                                            <ChevronRight className="w-3.5 h-3.5 text-[#475569] shrink-0" />
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

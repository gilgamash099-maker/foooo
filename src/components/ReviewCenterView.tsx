import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Layers,
  RotateCw,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, formatConfidence } from '../lib/api';
import type { CardRecord, DuplicateCandidate, StorageBox } from '../types';

interface ReviewCenterViewProps {
  boxes: StorageBox[];
  initialCardId?: string | null;
  onCardUpdated: () => void;
}

export function ReviewCenterView({
  boxes,
  initialCardId,
  onCardUpdated,
}: ReviewCenterViewProps) {
  const [queue, setQueue] = useState<CardRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialCardId || null);
  const [detail, setDetail] = useState<(CardRecord & { duplicateCandidates?: DuplicateCandidate[] }) | null>(null);
  const [form, setForm] = useState<Partial<CardRecord>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0);
  const [activeSide, setActiveSide] = useState<'both' | 'front' | 'back'>('both');

  const loadQueue = async () => {
    setLoading(true);
    try {
      const items = await apiFetch<CardRecord[]>('/api/cards?status=review_queue&sort=created_desc');
      setQueue(items);
      if (initialCardId && items.some((c) => c.id === initialCardId)) {
        setSelectedId(initialCardId);
      } else if (!selectedId || !items.some((c) => c.id === selectedId)) {
        setSelectedId(items[0]?.id ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review queue.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQueue();
  }, [initialCardId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setForm({});
      return;
    }
    let cancelled = false;
    setRotation(0);
    apiFetch<CardRecord & { duplicateCandidates?: DuplicateCandidate[] }>(`/api/cards/${selectedId}`)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
          setForm(res);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not load card.');
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const handleAction = async (status: 'verified' | 'needs_attention' | 'rejected') => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/cards/${detail.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...form,
          identificationStatus: status,
        }),
      });
      onCardUpdated();
      await loadQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save review decision.');
    } finally {
      setSaving(false);
    }
  };

  const handleIncrementDuplicate = async (targetCardId: string) => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/api/duplicates/merge', {
        method: 'POST',
        body: JSON.stringify({ keepCardId: targetCardId, mergeCardId: detail.id }),
      });
      onCardUpdated();
      await loadQueue();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not merge duplicate.');
    } finally {
      setSaving(false);
    }
  };

  if (loading && queue.length === 0) {
    return (
      <div className="h-96 rounded-lg border border-[#232B3A] bg-[#141923] animate-pulse" />
    );
  }

  if (queue.length === 0) {
    return (
      <div className="rounded-lg border border-[#232B3A] bg-[#141923] py-20 px-6 text-center space-y-3">
        <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
        <h3 className="font-display text-lg font-semibold text-white">Review queue is clear</h3>
        <p className="text-sm text-[#8B98AB] max-w-md mx-auto">
          New cards identified by Gemini Vision land here for front/back verification, duplicate checks, and storage assignment before entering your verified catalog.
        </p>
      </div>
    );
  }

  return (
    <div className="grid lg:grid-cols-12 gap-5 items-start">
      {/* Left Queue List */}
      <aside className="lg:col-span-3 rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden max-h-[78vh] flex flex-col">
        <div className="px-4 py-3 border-b border-[#232B3A] text-xs font-medium text-[#CBD5E1]">
          Awaiting Review ({queue.length})
        </div>
        <div className="overflow-y-auto divide-y divide-[#1E2634]">
          {queue.map((item) => {
            const active = item.id === selectedId;
            return (
              <button
                key={item.id}
                onClick={() => setSelectedId(item.id)}
                className={`w-full p-3 text-left flex items-center gap-3 transition-colors ${
                  active ? 'bg-blue-600/15' : 'hover:bg-[#1A2130]'
                }`}
              >
                <div className="w-9 h-12 rounded bg-[#0D1117] border border-[#232B3A] overflow-hidden shrink-0 flex items-center justify-center">
                  {item.frontImageUrl ? (
                    <img
                      src={item.frontImageUrl}
                      alt={item.player}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Layers className="w-4 h-4 text-[#475569]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-white truncate">{item.player}</p>
                  <p className="text-[11px] text-[#8B98AB] truncate">
                    {[item.year, item.setName].filter(Boolean).join(' ') || item.id}
                  </p>
                  <p
                    className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                      item.overallConfidence >= 0.8
                        ? 'text-emerald-400'
                        : item.overallConfidence >= 0.55
                          ? 'text-amber-400'
                          : 'text-red-400'
                    }`}
                  >
                    {formatConfidence(item.overallConfidence)} conf.
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Main Split Inspection Panel */}
      {detail && (
        <section className="lg:col-span-9 space-y-5">
          {error && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          )}

          {/* Front & Back Image Viewer */}
          <div className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#232B3A] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-0.5 rounded bg-[#0D1117] border border-[#232B3A]">
                {(['both', 'front', 'back'] as const).map((s) => (
                  <button
                    key={s}
                    onClick={() => setActiveSide(s)}
                    className={`px-2.5 py-1 rounded text-xs font-medium capitalize ${
                      activeSide === s ? 'bg-blue-600 text-white' : 'text-[#8B98AB] hover:text-white'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 text-xs text-[#8B98AB]">
                <span className="font-mono">{detail.id}</span>
                <button
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="px-2.5 py-1 rounded border border-[#232B3A] hover:bg-[#1A2130] text-[#CBD5E1] flex items-center gap-1"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Rotate</span>
                </button>
              </div>
            </div>

            <div
              className={`p-4 grid gap-4 bg-[#0D1117] ${
                activeSide === 'both' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {(activeSide === 'both' || activeSide === 'front') && (
                <div className="flex flex-col items-center gap-2">
                  <div className="w-full max-h-[360px] aspect-[3/4] rounded border border-[#232B3A] bg-[#11161F] overflow-hidden flex items-center justify-center">
                    {detail.frontImageUrl ? (
                      <img
                        src={detail.frontImageUrl}
                        alt="Card front"
                        referrerPolicy="no-referrer"
                        className="max-h-full max-w-full object-contain transition-transform"
                        style={{ transform: `rotate(${rotation}deg)` }}
                      />
                    ) : (
                      <span className="text-xs text-[#64748B]">No front image</span>
                    )}
                  </div>
                  <span className="text-xs text-[#8B98AB]">Front Image</span>
                </div>
              )}

              {(activeSide === 'both' || activeSide === 'back') && (
                <div className="flex flex-col items-center gap-2">
                  <div className="w-full max-h-[360px] aspect-[3/4] rounded border border-[#232B3A] bg-[#11161F] overflow-hidden flex items-center justify-center">
                    {detail.backImageUrl ? (
                      <img
                        src={detail.backImageUrl}
                        alt="Card back"
                        referrerPolicy="no-referrer"
                        className="max-h-full max-w-full object-contain transition-transform"
                        style={{ transform: `rotate(${rotation}deg)` }}
                      />
                    ) : (
                      <span className="text-xs text-[#64748B]">Back image not captured</span>
                    )}
                  </div>
                  <span className="text-xs text-[#8B98AB]">Back Image</span>
                </div>
              )}
            </div>
          </div>

          {/* Evidence & Uncertain Fields */}
          {(detail.evidenceNotes || detail.uncertainFields.length > 0) && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  AI Identification Notes · Overall Confidence{' '}
                  <span className="font-mono">{formatConfidence(detail.overallConfidence)}</span>
                </span>
              </div>
              {detail.evidenceNotes && (
                <p className="text-xs text-[#CBD5E1] leading-relaxed">{detail.evidenceNotes}</p>
              )}
              {detail.uncertainFields.length > 0 && (
                <p className="text-xs text-amber-300">
                  Uncertain fields requiring verification: {detail.uncertainFields.join(', ')}
                </p>
              )}
            </div>
          )}

          {/* Duplicate Match Warning */}
          {detail.duplicateCandidates && detail.duplicateCandidates.length > 0 && (
            <div className="rounded-lg border border-[#2C3648] bg-[#141923] p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Copy className="w-4 h-4 text-blue-400" />
                <span>Potential Existing Matches ({detail.duplicateCandidates.length})</span>
              </div>
              <div className="divide-y divide-[#1E2634]">
                {detail.duplicateCandidates.map((cand) => (
                  <div
                    key={cand.cardId}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="text-white font-medium">
                        {cand.player} · {cand.year ?? '—'} {cand.setName}{' '}
                        {cand.cardNumber ? `#${cand.cardNumber}` : ''} ({cand.cardId})
                      </p>
                      <p className="text-[#8B98AB]">
                        <span
                          className={
                            cand.matchType === 'exact_duplicate'
                              ? 'text-emerald-400 font-medium'
                              : 'text-amber-400 font-medium'
                          }
                        >
                          {cand.matchType === 'exact_duplicate' ? 'Exact duplicate' : 'Similar variant'}
                        </span>{' '}
                        · {cand.reason} · Qty {cand.quantity}
                      </p>
                    </div>
                    {cand.matchType === 'exact_duplicate' && (
                      <button
                        disabled={saving}
                        onClick={() => void handleIncrementDuplicate(cand.cardId)}
                        className="px-3 py-1.5 rounded bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 font-medium whitespace-nowrap"
                      >
                        Merge &amp; Increment Qty
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Editable Verification Form */}
          <div className="rounded-lg border border-[#232B3A] bg-[#141923] p-5 space-y-5">
            <h3 className="font-display text-sm font-semibold text-white">
              Verify Card Details
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
              <Field label="Player" conf={detail.fieldConfidence?.player}>
                <input
                  value={form.player ?? ''}
                  onChange={(e) => setForm({ ...form, player: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                />
              </Field>
              <Field label="Team" conf={detail.fieldConfidence?.team}>
                <input
                  value={form.team ?? ''}
                  onChange={(e) => setForm({ ...form, team: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                />
              </Field>
              <Field label="Sport">
                <select
                  value={form.sport ?? 'Other'}
                  onChange={(e) => setForm({ ...form, sport: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                >
                  {['Basketball', 'Baseball', 'Football', 'Hockey', 'Soccer', 'Other'].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Year" conf={detail.fieldConfidence?.year}>
                <input
                  type="number"
                  value={form.year ?? ''}
                  onChange={(e) =>
                    setForm({ ...form, year: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono text-sm"
                />
              </Field>
              <Field label="Manufacturer" conf={detail.fieldConfidence?.manufacturer}>
                <input
                  value={form.manufacturer ?? ''}
                  onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                />
              </Field>
              <Field label="Set" conf={detail.fieldConfidence?.setName}>
                <input
                  value={form.setName ?? ''}
                  onChange={(e) => setForm({ ...form, setName: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                />
              </Field>

              <Field label="Card Number" conf={detail.fieldConfidence?.cardNumber}>
                <input
                  value={form.cardNumber ?? ''}
                  onChange={(e) => setForm({ ...form, cardNumber: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono text-sm"
                />
              </Field>
              <Field label="Parallel" conf={detail.fieldConfidence?.parallel}>
                <input
                  value={form.parallel ?? ''}
                  onChange={(e) => setForm({ ...form, parallel: e.target.value })}
                  placeholder="Leave blank if Base"
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                />
              </Field>
              <Field label="Serial Number">
                <input
                  value={form.serialNumber ?? ''}
                  onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
                  placeholder="e.g. 07/25"
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono text-sm"
                />
              </Field>

              <Field label="Condition" conf={detail.fieldConfidence?.condition}>
                <select
                  value={form.condition ?? 'Raw'}
                  onChange={(e) => setForm({ ...form, condition: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                >
                  <option value="Raw">Raw (Ungraded)</option>
                  <option value="Graded">Graded Slab</option>
                </select>
              </Field>
              <Field label="Grading Co.">
                <input
                  value={form.gradingCompany ?? 'Raw'}
                  onChange={(e) => setForm({ ...form, gradingCompany: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                />
              </Field>
              <Field label="Grade">
                <input
                  value={form.grade ?? ''}
                  onChange={(e) => setForm({ ...form, grade: e.target.value })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono text-sm"
                />
              </Field>

              <Field label="Storage Box">
                <select
                  value={form.storageBoxId ?? ''}
                  onChange={(e) => setForm({ ...form, storageBoxId: e.target.value || null })}
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-sm"
                >
                  <option value="">Unassigned</option>
                  {boxes.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.box_code} — {b.box_name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Row">
                <input
                  value={form.storageRow ?? ''}
                  onChange={(e) => setForm({ ...form, storageRow: e.target.value })}
                  placeholder="ROW-A"
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono text-sm"
                />
              </Field>
              <Field label="Slot">
                <input
                  value={form.storageSlot ?? ''}
                  onChange={(e) => setForm({ ...form, storageSlot: e.target.value })}
                  placeholder="SLOT-001"
                  className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono text-sm"
                />
              </Field>
            </div>

            {/* Boolean Attribute Toggles */}
            <div className="flex flex-wrap gap-4 pt-2 text-xs text-[#CBD5E1]">
              {(
                [
                  ['rookie', 'Rookie'],
                  ['insertCard', 'Insert'],
                  ['refractor', 'Refractor'],
                  ['autograph', 'Autograph'],
                  ['patch', 'Patch'],
                  ['memorabilia', 'Memorabilia'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form[key])}
                    onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                    className="rounded accent-blue-500 w-4 h-4"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            {/* Review Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#232B3A]">
              <button
                disabled={saving}
                onClick={() => void handleAction('rejected')}
                className="px-4 py-2 rounded-md border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-400 text-sm font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" />
                <span>Reject Scan</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  disabled={saving}
                  onClick={() => void handleAction('needs_attention')}
                  className="px-4 py-2 rounded-md border border-[#2C3648] bg-[#1A2130] hover:bg-[#222B3D] text-amber-300 text-sm font-medium disabled:opacity-50"
                >
                  Flag for Later
                </button>
                <button
                  disabled={saving}
                  onClick={() => void handleAction('verified')}
                  className="px-5 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center gap-2 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{saving ? 'Saving…' : 'Confirm & Catalog'}</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function Field({
  label,
  conf,
  children,
}: {
  label: string;
  conf?: number;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="flex items-center justify-between text-xs text-[#8B98AB]">
        <span>{label}</span>
        {conf !== undefined && (
          <span
            className={`font-mono text-[11px] ${
              conf >= 0.8 ? 'text-emerald-400' : conf >= 0.55 ? 'text-amber-400' : 'text-red-400'
            }`}
          >
            {formatConfidence(conf)}
          </span>
        )}
      </span>
      {children}
    </label>
  );
}

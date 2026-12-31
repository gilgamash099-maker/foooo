import { AlertTriangle, CheckCircle2, Copy, Layers, Merge } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { DuplicateGroup } from '../types';

interface DuplicatesViewProps {
  refreshSignal: number;
  onMutated: () => void;
}

export function DuplicatesView({ refreshSignal, onMutated }: DuplicatesViewProps) {
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<DuplicateGroup[]>('/api/duplicates');
      setGroups(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [refreshSignal]);

  const handleMerge = async (group: DuplicateGroup) => {
    setBusyKey(group.pairKey);
    setError(null);
    try {
      await apiFetch('/api/duplicates/merge', {
        method: 'POST',
        body: JSON.stringify({
          keepCardId: group.primary.id,
          mergeCardId: group.candidate.id,
          confirmDifferentVariant: false,
        }),
      });
      onMutated();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Merge blocked.');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && groups.length === 0) {
    return <div className="h-64 rounded-lg border border-[#232B3A] bg-[#141923] animate-pulse" />;
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-xl font-bold text-white">Duplicate Management</h2>
        <p className="text-xs text-[#8B98AB] mt-1">
          Compares player, year, set, card number, parallel, serial number, and perceptual image fingerprints. Different parallels or numbered cards are never auto-merged.
        </p>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-300">
          {error}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="rounded-lg border border-[#232B3A] bg-[#141923] py-16 px-6 text-center space-y-2">
          <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
          <p className="text-sm font-medium text-white">No duplicate candidates detected</p>
          <p className="text-xs text-[#8B98AB]">
            Exact duplicates and visually similar card pairs will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section
              key={g.pairKey}
              className="rounded-lg border border-[#232B3A] bg-[#141923] p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  {g.matchType === 'exact_duplicate' ? (
                    <Copy className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                  )}
                  <span
                    className={
                      g.matchType === 'exact_duplicate'
                        ? 'text-emerald-400 font-semibold'
                        : 'text-amber-400 font-semibold'
                    }
                  >
                    {g.matchType === 'exact_duplicate' ? 'Exact Duplicate' : 'Similar Variant'}
                  </span>
                  <span className="text-[#8B98AB]">· {g.reason}</span>
                </div>

                {g.matchType === 'exact_duplicate' && (
                  <button
                    disabled={busyKey === g.pairKey}
                    onClick={() => void handleMerge(g)}
                    className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Merge className="w-3.5 h-3.5" />
                    <span>Merge into {g.primary.id}</span>
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                {[g.primary, g.candidate].map((card) => (
                  <div
                    key={card.id}
                    className="p-3 rounded-md border border-[#232B3A] bg-[#0D1117] flex items-center gap-3"
                  >
                    <div className="w-12 h-16 rounded bg-[#141923] border border-[#232B3A] overflow-hidden shrink-0 flex items-center justify-center">
                      {card.frontImageUrl ? (
                        <img
                          src={card.frontImageUrl}
                          alt={card.player}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Layers className="w-4 h-4 text-[#475569]" />
                      )}
                    </div>
                    <div className="min-w-0 text-xs space-y-0.5">
                      <p className="font-mono text-[#64748B]">{card.id}</p>
                      <p className="text-sm font-medium text-white truncate">{card.player}</p>
                      <p className="text-[#94A3B8] truncate">
                        {[card.year, card.manufacturer, card.setName, card.cardNumber ? `#${card.cardNumber}` : '']
                          .filter(Boolean)
                          .join(' ')}
                      </p>
                      <p className="text-[#8B98AB]">
                        {card.parallel || 'Base'}
                        {card.serialNumber ? ` · ${card.serialNumber}` : ''} · Qty {card.quantity}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

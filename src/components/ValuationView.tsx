import { ExternalLink, Plus, Search, Trash2, TrendingUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, formatCurrency } from '../lib/api';
import type { CardRecord } from '../types';

interface ValuationViewProps {
  refreshSignal: number;
  onMutated: () => void;
}

interface ResearchResult {
  available: boolean;
  summary: string;
  citations: Array<{ title: string; url: string }>;
  error?: string;
}

export function ValuationView({ refreshSignal, onMutated }: ValuationViewProps) {
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CardRecord | null>(null);
  const [search, setSearch] = useState('');

  const [researchBusy, setResearchBusy] = useState(false);
  const [research, setResearch] = useState<ResearchResult | null>(null);

  const [compSource, setCompSource] = useState('130point / Verified Sale');
  const [compType, setCompType] = useState<'sold' | 'asking'>('sold');
  const [compPrice, setCompPrice] = useState('');
  const [compShipping, setCompShipping] = useState('0');
  const [compDate, setCompDate] = useState(new Date().toISOString().slice(0, 10));
  const [compUrl, setCompUrl] = useState('');
  const [compConf, setCompConf] = useState<'exact' | 'high' | 'moderate' | 'low'>('exact');
  const [savingComp, setSavingComp] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<CardRecord[]>('/api/cards?sort=value_desc').then((items) => {
      setCards(items);
      if (!selectedId && items.length > 0) {
        setSelectedId(items[0].id);
      }
    });
  }, [refreshSignal]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    setResearch(null);
    setError(null);
    apiFetch<CardRecord>(`/api/cards/${selectedId}`).then(setDetail);
  }, [selectedId]);

  const filteredCards = cards.filter((c) =>
    `${c.player} ${c.setName} ${c.year ?? ''} ${c.id}`.toLowerCase().includes(search.toLowerCase())
  );

  const handleResearch = async () => {
    if (!detail) return;
    setResearchBusy(true);
    setError(null);
    try {
      const res = await apiFetch<ResearchResult>(`/api/cards/${detail.id}/research-value`, {
        method: 'POST',
      });
      setResearch(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Market research request failed.');
    } finally {
      setResearchBusy(false);
    }
  };

  const handleAddComp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !compPrice) return;
    setSavingComp(true);
    setError(null);
    try {
      const updated = await apiFetch<CardRecord>(`/api/cards/${detail.id}/prices`, {
        method: 'POST',
        body: JSON.stringify({
          source: compSource,
          recordType: compType,
          salePrice: Number(compPrice),
          shippingPrice: Number(compShipping || 0),
          condition: detail.condition === 'Graded' ? 'Graded' : 'Raw',
          grade: detail.grade,
          saleDate: compDate,
          matchConfidence: compConf,
          sourceUrl: compUrl,
        }),
      });
      setDetail(updated);
      setCompPrice('');
      setCompUrl('');
      onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save comparable sale.');
    } finally {
      setSavingComp(false);
    }
  };

  const deleteComp = async (id: string) => {
    const res = await apiFetch<{ card: CardRecord }>(`/api/prices/${id}`, { method: 'DELETE' });
    setDetail(res.card);
    onMutated();
  };

  const soldRecords = (detail?.priceRecords ?? []).filter((p) => p.record_type === 'sold');
  const askingRecords = (detail?.priceRecords ?? []).filter((p) => p.record_type === 'asking');
  const soldTotals = soldRecords.map((r) => r.sale_price + r.shipping_price).sort((a, b) => a - b);
  const avgSold = soldTotals.length ? soldTotals.reduce((a, b) => a + b, 0) / soldTotals.length : null;
  const medianSold = soldTotals.length
    ? soldTotals.length % 2 === 0
      ? (soldTotals[soldTotals.length / 2 - 1] + soldTotals[soldTotals.length / 2]) / 2
      : soldTotals[Math.floor(soldTotals.length / 2)]
    : null;
  const minSold = soldTotals.length ? soldTotals[0] : null;
  const maxSold = soldTotals.length ? soldTotals[soldTotals.length - 1] : null;

  const countDays = (days: number) => {
    const cutoff = Date.now() - days * 86400000;
    return soldRecords.filter((r) => new Date(r.sale_date || r.observed_at).getTime() >= cutoff).length;
  };

  if (cards.length === 0) {
    return (
      <div className="rounded-lg border border-[#232B3A] bg-[#141923] py-20 px-6 text-center space-y-2">
        <TrendingUp className="w-8 h-8 text-[#475569] mx-auto" />
        <p className="text-sm font-medium text-white">No cards available for valuation yet</p>
        <p className="text-xs text-[#8B98AB]">
          Scan or add cards to research comparable sold sales and track verified collection values.
        </p>
      </div>
    );
  }

  return (
    <div className="grid lg:grid-cols-12 gap-5 items-start">
      <aside className="lg:col-span-4 rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden max-h-[78vh] flex flex-col">
        <div className="p-3 border-b border-[#232B3A]">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter cataloged cards…"
            className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-xs text-white"
          />
        </div>
        <div className="overflow-y-auto divide-y divide-[#1E2634]">
          {filteredCards.map((c) => (
            <button
              key={c.id}
              onClick={() => setSelectedId(c.id)}
              className={`w-full px-4 py-3 text-left flex items-center justify-between gap-2 transition-colors ${
                c.id === selectedId ? 'bg-blue-600/15' : 'hover:bg-[#1A2130]'
              }`}
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-white truncate">{c.player}</p>
                <p className="text-[11px] text-[#8B98AB] truncate">
                  {[c.year, c.setName, c.cardNumber ? `#${c.cardNumber}` : '', c.condition === 'Graded' ? `${c.gradingCompany} ${c.grade}` : 'Raw']
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <span className="font-mono tabular-nums text-xs text-emerald-400 shrink-0">
                {formatCurrency(c.estimatedValue)}
              </span>
            </button>
          ))}
        </div>
      </aside>

      {detail && (
        <section className="lg:col-span-8 space-y-5">
          {error && (
            <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Header & Live Grounded Research Action */}
          <div className="rounded-lg border border-[#232B3A] bg-[#141923] p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-bold text-white">{detail.player}</h2>
                <p className="text-xs text-[#8B98AB] mt-1">
                  {[detail.year, detail.manufacturer, detail.setName, detail.parallel, detail.cardNumber ? `#${detail.cardNumber}` : '']
                    .filter(Boolean)
                    .join(' · ')}{' '}
                  · {detail.condition === 'Graded' ? `${detail.gradingCompany} ${detail.grade}` : 'Raw Ungraded'}
                </p>
              </div>
              <button
                onClick={() => void handleResearch()}
                disabled={researchBusy}
                className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{researchBusy ? 'Searching web…' : 'Research Market Data'}</span>
              </button>
            </div>

            {/* Completed Sales Summary Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#1E2634]">
              <div>
                <p className="text-[11px] text-[#8B98AB]">Median Sold</p>
                <p className="font-mono tabular-nums text-lg font-semibold text-emerald-400">
                  {formatCurrency(medianSold)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#8B98AB]">Average Sold</p>
                <p className="font-mono tabular-nums text-lg font-semibold text-white">
                  {formatCurrency(avgSold)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#8B98AB]">Sold Range</p>
                <p className="font-mono tabular-nums text-sm font-medium text-[#CBD5E1] mt-1">
                  {minSold !== null ? `${formatCurrency(minSold)} – ${formatCurrency(maxSold)}` : 'Unavailable'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#8B98AB]">Activity (7d / 30d / 90d)</p>
                <p className="font-mono tabular-nums text-sm font-medium text-[#CBD5E1] mt-1">
                  {countDays(7)} / {countDays(30)} / {countDays(90)}
                </p>
              </div>
            </div>
          </div>

          {/* Grounded Web Research Output */}
          {research && (
            <div className="rounded-lg border border-[#2C3648] bg-[#141923] p-5 space-y-3">
              <p className="text-xs font-semibold text-blue-400">
                {research.available ? 'Web-Grounded Market Research' : 'No Verified Sold Data Found'}
              </p>
              <p className="text-xs text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                {research.summary}
              </p>
              {research.citations.length > 0 && (
                <div className="pt-2 border-t border-[#1E2634] space-y-1">
                  <p className="text-[11px] text-[#8B98AB]">Verified sources</p>
                  {research.citations.map((c) => (
                    <a
                      key={c.url}
                      href={c.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-blue-400 hover:underline flex items-center gap-1 truncate"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span className="truncate">{c.title}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Log Verified Comparable Sale */}
          <form
            onSubmit={handleAddComp}
            className="rounded-lg border border-[#232B3A] bg-[#141923] p-5 space-y-3"
          >
            <h3 className="font-display text-sm font-semibold text-white">
              Record Verified Comparable Price
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <input
                value={compSource}
                onChange={(e) => setCompSource(e.target.value)}
                placeholder="Source (e.g. Auction House)"
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
                required
              />
              <select
                value={compType}
                onChange={(e) => setCompType(e.target.value as 'sold' | 'asking')}
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
              >
                <option value="sold">Completed Sold Sale</option>
                <option value="asking">Active Asking Price</option>
              </select>
              <input
                type="number"
                step="0.01"
                min="0"
                value={compPrice}
                onChange={(e) => setCompPrice(e.target.value)}
                placeholder="Price USD"
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
                required
              />
              <input
                type="number"
                step="0.01"
                min="0"
                value={compShipping}
                onChange={(e) => setCompShipping(e.target.value)}
                placeholder="Shipping USD"
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
              />
              <input
                type="date"
                value={compDate}
                onChange={(e) => setCompDate(e.target.value)}
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
              />
              <select
                value={compConf}
                onChange={(e) => setCompConf(e.target.value as typeof compConf)}
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
              >
                <option value="exact">Exact match</option>
                <option value="high">High match</option>
                <option value="moderate">Moderate match</option>
                <option value="low">Low comparable</option>
              </select>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                value={compUrl}
                onChange={(e) => setCompUrl(e.target.value)}
                placeholder="Optional source URL (https://…)"
                className="flex-1 px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-xs text-white"
              />
              <button
                type="submit"
                disabled={savingComp}
                className="px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Record</span>
              </button>
            </div>
          </form>

          {/* Stored Comparables Table */}
          <section className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#232B3A] text-sm font-semibold text-white">
              Recorded Sales ({soldRecords.length}) · Active Asking ({askingRecords.length})
            </div>
            {detail.priceRecords.length === 0 ? (
              <div className="py-10 px-5 text-center text-xs text-[#8B98AB]">
                No verified price records logged for this card yet. No placeholder prices are generated.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#232B3A] text-[#8B98AB] text-left">
                      <th className="py-2.5 px-4 font-medium">Type</th>
                      <th className="py-2.5 px-3 font-medium">Source</th>
                      <th className="py-2.5 px-3 font-medium">Match</th>
                      <th className="py-2.5 px-3 font-medium">Date</th>
                      <th className="py-2.5 px-3 font-medium text-right">Total Price</th>
                      <th className="py-2.5 px-4 text-right"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]">
                    {detail.priceRecords.map((r) => (
                      <tr key={r.id} className="hover:bg-[#1A2130]">
                        <td
                          className={`py-2.5 px-4 font-medium capitalize ${
                            r.record_type === 'sold' ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {r.record_type}
                        </td>
                        <td className="py-2.5 px-3 text-white">{r.source}</td>
                        <td className="py-2.5 px-3 text-[#94A3B8] capitalize">{r.match_confidence}</td>
                        <td className="py-2.5 px-3 font-mono text-[#94A3B8]">{r.sale_date}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-white">
                          {formatCurrency(r.sale_price + r.shipping_price)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            onClick={() => void deleteComp(r.id)}
                            className="text-[#64748B] hover:text-red-400"
                            aria-label="Delete price record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </section>
      )}
    </div>
  );
}

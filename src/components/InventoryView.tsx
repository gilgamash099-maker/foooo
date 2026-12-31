import {
  Grid2x2,
  Layers,
  List,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, formatCurrency } from '../lib/api';
import type { CardRecord, StorageBox } from '../types';

interface InventoryViewProps {
  boxes: StorageBox[];
  onOpenCard: (cardId: string) => void;
  onOpenAddModal: () => void;
  refreshSignal: number;
  onMutated: () => void;
}

export function InventoryView({
  boxes,
  onOpenCard,
  onOpenAddModal,
  refreshSignal,
  onMutated,
}: InventoryViewProps) {
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'gallery'>('table');

  const [query, setQuery] = useState('');
  const [sport, setSport] = useState('All');
  const [cardType, setCardType] = useState('All');
  const [graded, setGraded] = useState('All');
  const [boxFilter, setBoxFilter] = useState('All');
  const [sort, setSort] = useState('created_desc');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBoxId, setBulkBoxId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const loadCards = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (sport !== 'All') params.set('sport', sport);
      if (cardType !== 'All') params.set('cardType', cardType);
      if (graded !== 'All') params.set('graded', graded);
      if (boxFilter !== 'All') params.set('boxId', boxFilter);
      params.set('sort', sort);
      const data = await apiFetch<CardRecord[]>(`/api/cards?${params.toString()}`);
      setCards(data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadCards();
    }, 150);
    return () => window.clearTimeout(t);
  }, [query, sport, cardType, graded, boxFilter, sort, refreshSignal]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === cards.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(cards.map((c) => c.id)));
    }
  };

  const runBulkAction = async (action: 'assign_box' | 'auto_sort' | 'verify' | 'delete') => {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      await apiFetch('/api/cards/bulk', {
        method: 'POST',
        body: JSON.stringify({
          cardIds: Array.from(selectedIds),
          action,
          payload: action === 'assign_box' ? { storageBoxId: bulkBoxId || null } : undefined,
        }),
      });
      setSelectedIds(new Set());
      onMutated();
      await loadCards();
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Search & Filter Toolbar */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search player, team, set, manufacturer, card #, parallel, or ID…"
              className="w-full pl-9 pr-3 py-2 rounded-md bg-[#0D1117] border border-[#232B3A] text-sm text-white placeholder:text-[#64748B]"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center p-0.5 rounded-md bg-[#0D1117] border border-[#232B3A]">
              <button
                onClick={() => setViewMode('table')}
                className={`p-2 rounded ${
                  viewMode === 'table' ? 'bg-blue-600 text-white' : 'text-[#8B98AB] hover:text-white'
                }`}
                aria-label="Table view"
              >
                <List className="w-4 h-4" />
              </button>
              <button
                onClick={() => setViewMode('gallery')}
                className={`p-2 rounded ${
                  viewMode === 'gallery' ? 'bg-blue-600 text-white' : 'text-[#8B98AB] hover:text-white'
                }`}
                aria-label="Gallery view"
              >
                <Grid2x2 className="w-4 h-4" />
              </button>
            </div>
            <button
              onClick={onOpenAddModal}
              className="px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Card</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
          <select
            value={sport}
            onChange={(e) => setSport(e.target.value)}
            className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-[#E2E8F0]"
          >
            <option value="All">All sports</option>
            {['Basketball', 'Baseball', 'Football', 'Hockey', 'Soccer', 'Other'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={cardType}
            onChange={(e) => setCardType(e.target.value)}
            className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-[#E2E8F0]"
          >
            <option value="All">All card types</option>
            {['Base', 'Rookie', 'Insert', 'Parallel', 'Refractor', 'Autograph', 'Patch', 'Serial-Numbered'].map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={graded}
            onChange={(e) => setGraded(e.target.value)}
            className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-[#E2E8F0]"
          >
            <option value="All">Raw &amp; Graded</option>
            <option value="raw">Raw only</option>
            <option value="graded">Graded slabs only</option>
          </select>

          <select
            value={boxFilter}
            onChange={(e) => setBoxFilter(e.target.value)}
            className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-[#E2E8F0]"
          >
            <option value="All">All storage boxes</option>
            <option value="unassigned">Unassigned only</option>
            {boxes.map((b) => (
              <option key={b.id} value={b.id}>
                {b.box_code} — {b.box_name}
              </option>
            ))}
          </select>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-[#E2E8F0]"
          >
            <option value="created_desc">Newest first</option>
            <option value="value_desc">Highest value</option>
            <option value="value_asc">Lowest value</option>
            <option value="player_asc">Player A–Z</option>
            <option value="year_desc">Year newest</option>
            <option value="year_asc">Year oldest</option>
          </select>
        </div>
      </section>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="rounded-lg border border-blue-500/40 bg-blue-950/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-medium text-white font-mono tabular-nums">
            {selectedIds.size} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkBoxId}
              onChange={(e) => setBulkBoxId(e.target.value)}
              className="px-2.5 py-1.5 rounded bg-[#0D1117] border border-[#2C3648] text-white text-xs"
            >
              <option value="">Move to box…</option>
              {boxes.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.box_code} — {b.box_name}
                </option>
              ))}
            </select>
            <button
              disabled={bulkBusy || !bulkBoxId}
              onClick={() => void runBulkAction('assign_box')}
              className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium disabled:opacity-40"
            >
              Assign Box
            </button>
            <button
              disabled={bulkBusy}
              onClick={() => void runBulkAction('auto_sort')}
              className="px-3 py-1.5 rounded border border-[#2C3648] bg-[#141923] hover:bg-[#1A2130] text-white"
            >
              Auto-Sort
            </button>
            <button
              disabled={bulkBusy}
              onClick={() => void runBulkAction('verify')}
              className="px-3 py-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
            >
              Mark Verified
            </button>
            <button
              disabled={bulkBusy}
              onClick={() => void runBulkAction('delete')}
              className="px-3 py-1.5 rounded border border-red-500/40 bg-red-500/10 text-red-300 flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {/* Results */}
      {loading && cards.length === 0 ? (
        <div className="h-64 rounded-lg border border-[#232B3A] bg-[#141923] animate-pulse" />
      ) : cards.length === 0 ? (
        <div className="rounded-lg border border-[#232B3A] bg-[#141923] py-16 px-6 text-center space-y-3">
          <Layers className="w-8 h-8 text-[#475569] mx-auto" />
          <p className="text-sm font-medium text-white">No cards match your filter</p>
          <p className="text-xs text-[#8B98AB]">
            Scan cards with the Live Scanner or add a card manually to start cataloging your collection.
          </p>
          <button
            onClick={onOpenAddModal}
            className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
          >
            Add First Card
          </button>
        </div>
      ) : viewMode === 'table' ? (
        <section className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#232B3A] text-xs text-[#8B98AB] text-left">
                  <th className="py-2.5 px-4 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.size === cards.length && cards.length > 0}
                      onChange={toggleSelectAll}
                      className="rounded accent-blue-500"
                    />
                  </th>
                  <th className="py-2.5 px-2 font-medium">Card</th>
                  <th className="py-2.5 px-3 font-medium">Sport / Type</th>
                  <th className="py-2.5 px-3 font-medium">Condition</th>
                  <th className="py-2.5 px-3 font-medium">Storage</th>
                  <th className="py-2.5 px-3 font-medium text-right">Qty</th>
                  <th className="py-2.5 px-3 font-medium text-right">Est. Value</th>
                  <th className="py-2.5 px-4 font-medium text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {cards.map((card) => (
                  <tr key={card.id} className="hover:bg-[#1A2130]/80 transition-colors">
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(card.id)}
                        onChange={() => toggleSelect(card.id)}
                        className="rounded accent-blue-500"
                      />
                    </td>
                    <td
                      onClick={() => onOpenCard(card.id)}
                      className="py-2.5 px-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-[220px]">
                        <div className="w-8 h-11 rounded bg-[#0D1117] border border-[#232B3A] overflow-hidden shrink-0 flex items-center justify-center">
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
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">{card.player}</p>
                          <p className="text-xs text-[#8B98AB] truncate">
                            {[
                              card.year,
                              card.manufacturer,
                              card.setName,
                              card.parallel,
                              card.cardNumber ? `#${card.cardNumber}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || card.id}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[#CBD5E1] whitespace-nowrap">
                      {card.sport} · {card.cardType}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-[#CBD5E1] whitespace-nowrap">
                      {card.condition === 'Graded'
                        ? `${card.gradingCompany} ${card.grade}`.trim()
                        : 'Raw'}
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono text-[#94A3B8] whitespace-nowrap">
                      {card.storageBox ? `${card.storageBox.box_code} · ${card.storageRow}` : 'Unassigned'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-white">
                      {card.quantity}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                      {formatCurrency(card.estimatedValue)}
                    </td>
                    <td className="py-2.5 px-4 text-right text-xs whitespace-nowrap">
                      <span
                        className={
                          card.identificationStatus === 'verified'
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }
                      >
                        {card.identificationStatus === 'verified' ? 'Verified' : 'Review'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {cards.map((card) => (
            <div
              key={card.id}
              onClick={() => onOpenCard(card.id)}
              className="rounded-lg border border-[#232B3A] bg-[#141923] hover:border-blue-500/50 overflow-hidden cursor-pointer transition-colors flex flex-col"
            >
              <div className="aspect-[3/4] bg-[#0D1117] flex items-center justify-center overflow-hidden">
                {card.frontImageUrl ? (
                  <img
                    src={card.frontImageUrl}
                    alt={card.player}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Layers className="w-8 h-8 text-[#334155]" />
                )}
              </div>
              <div className="p-3 space-y-1">
                <p className="text-sm font-medium text-white truncate">{card.player}</p>
                <p className="text-xs text-[#8B98AB] truncate">
                  {[card.year, card.setName, card.cardNumber ? `#${card.cardNumber}` : '']
                    .filter(Boolean)
                    .join(' ') || card.sport}
                </p>
                <div className="pt-1 flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#94A3B8]">Qty {card.quantity}</span>
                  <span className="text-emerald-400">{formatCurrency(card.estimatedValue)}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

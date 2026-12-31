import { Boxes, Plus, Printer, Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { apiFetch, formatCurrency } from '../lib/api';
import type { StorageBox } from '../types';

interface SortingCenterViewProps {
  boxes: StorageBox[];
  onRefresh: () => void;
}

export function SortingCenterView({ boxes, onRefresh }: SortingCenterViewProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [boxCode, setBoxCode] = useState(`BOX-${String(boxes.length + 1).padStart(3, '0')}`);
  const [boxName, setBoxName] = useState('');
  const [sport, setSport] = useState('Basketball');
  const [category, setCategory] = useState('General');
  const [location, setLocation] = useState('');
  const [rowCount, setRowCount] = useState(4);
  const [slotsPerRow, setSlotsPerRow] = useState(200);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleCreateBox = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      await apiFetch('/api/boxes', {
        method: 'POST',
        body: JSON.stringify({
          boxCode,
          boxName,
          sport,
          category,
          location,
          rowCount: Number(rowCount),
          slotsPerRow: Number(slotsPerRow),
        }),
      });
      setBoxName('');
      setLocation('');
      setShowCreate(false);
      onRefresh();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to create storage box.');
    } finally {
      setBusy(false);
    }
  };

  const handleAutoAssign = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ assigned: number }>('/api/sorting/auto-assign', {
        method: 'POST',
      });
      setStatusMsg(`Automatically sorted ${res.assigned} unassigned card(s) into storage boxes.`);
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteBox = async (id: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/boxes/${id}`, { method: 'DELETE' });
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-white">Physical Storage &amp; Sorting</h2>
          <p className="text-xs text-[#8B98AB] mt-1">
            Automatic routing by Sport, Card Type, Rookie, Autograph, and Serial Number into box/row/slot locations.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => void handleAutoAssign()}
            disabled={busy}
            className="px-3.5 py-2 rounded-md border border-[#2C3648] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-white flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>Auto-Sort Unassigned</span>
          </button>
          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-md border border-[#2C3648] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-white flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Box Labels</span>
          </button>
          <button
            onClick={() => setShowCreate((s) => !s)}
            className="px-3.5 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Storage Box</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="no-print rounded-md border border-blue-500/40 bg-blue-950/20 px-4 py-2.5 text-xs text-blue-200">
          {statusMsg}
        </div>
      )}

      {showCreate && (
        <form
          onSubmit={handleCreateBox}
          className="no-print rounded-lg border border-[#232B3A] bg-[#141923] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
        >
          <input
            value={boxCode}
            onChange={(e) => setBoxCode(e.target.value)}
            placeholder="Box Code (e.g. BOX-008)"
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
            required
          />
          <input
            value={boxName}
            onChange={(e) => setBoxName(e.target.value)}
            placeholder="Box Name (e.g. NFL Rookies)"
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
            required
          />
          <select
            value={sport}
            onChange={(e) => setSport(e.target.value)}
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
          >
            {['Basketball', 'Baseball', 'Football', 'Hockey', 'Soccer', 'Mixed', 'Other'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
          >
            <option value="General">General Box</option>
            <option value="Hits">Hits / Top-Loaders</option>
            <option value="Rookies">Rookies</option>
            <option value="Graded">Graded Slabs</option>
          </select>
          <input
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Shelf Location (e.g. Shelf C-1)"
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
          />
          <input
            type="number"
            min={1}
            max={20}
            value={rowCount}
            onChange={(e) => setRowCount(Number(e.target.value))}
            placeholder="Rows"
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
          />
          <input
            type="number"
            min={10}
            max={2000}
            value={slotsPerRow}
            onChange={(e) => setSlotsPerRow(Number(e.target.value))}
            placeholder="Slots per row"
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
          />
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium"
          >
            Create Box
          </button>
        </form>
      )}

      {/* Storage Box Grid (doubles as clean printable box labels) */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {boxes.map((box) => {
          const capacity = Math.max(1, box.row_count * box.slots_per_row);
          const count = box.totalQuantity ?? 0;
          const pct = Math.min(100, Math.round((count / capacity) * 100));
          return (
            <div
              key={box.id}
              className="print-label-card rounded-lg border border-[#232B3A] bg-[#141923] p-5 flex flex-col justify-between gap-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-xs text-blue-400 font-semibold">{box.box_code}</p>
                  <h3 className="font-display text-base font-semibold text-white mt-0.5">
                    {box.box_name}
                  </h3>
                  <p className="text-xs text-[#8B98AB] mt-0.5">
                    {box.sport} · {box.category}
                    {box.location ? ` · ${box.location}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => void handleDeleteBox(box.id)}
                  className="no-print text-[#64748B] hover:text-red-400 p-1"
                  aria-label="Delete box"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#CBD5E1]">
                    {count.toLocaleString()} / {capacity.toLocaleString()} slots
                  </span>
                  <span className="text-emerald-400">
                    {formatCurrency(box.totalValue ?? 0, false)}
                  </span>
                </div>
                <div className="no-print w-full h-1.5 rounded-full bg-[#0D1117] overflow-hidden">
                  <div className="h-full bg-blue-500" style={{ width: `${pct}%` }} />
                </div>
                <p className="text-[11px] text-[#64748B]">
                  {box.row_count} rows (ROW-A to ROW-{String.fromCharCode(64 + box.row_count)}) ·{' '}
                  {box.slots_per_row} slots/row
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Physical Organization Reference Photo (user attachment) */}
      <section className="no-print rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden grid lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 aspect-[16/9] lg:aspect-auto lg:h-full bg-[#0D1117]">
          <img
            src="/assets/aistudio/l-7_ru8BM6OdVq8rzM7P-3LX5gLi566noMJcj5of7-aWrQqed8vRhdhKHcd8TYGzbWcz7ulH7dkNMvEeb4es8_hyEwUTLw66n0rrPJwXGgtxvLCfpjk8M9xZ1pIvZwD7_39BNLQe3aWs6ZItADNuAKmYz1-8Uc_Uh4rD8D0aAUFCG3LY7aQkYplGRmV2uKqM_dbdf8788.jpeg"
            alt="Multi-row sports card storage boxes labeled by sport and team"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="lg:col-span-5 p-6 flex flex-col justify-center space-y-3">
          <div className="flex items-center gap-2 text-xs font-medium text-blue-400">
            <Boxes className="w-4 h-4" />
            <span>Physical Vault Layout Guide</span>
          </div>
          <h3 className="font-display text-lg font-semibold text-white">
            Mirror your cardboard boxes with aiSCAN coordinates
          </h3>
          <p className="text-xs text-[#94A3B8] leading-relaxed">
            Use 4-row monster boxes with team divider tabs for base collections, and route rookies,
            autographs, patches, and serial-numbered parallels automatically into your Hits top-loader
            box (`BOX-006`). Click Print Box Labels above to generate crisp divider cards.
          </p>
        </div>
      </section>
    </div>
  );
}

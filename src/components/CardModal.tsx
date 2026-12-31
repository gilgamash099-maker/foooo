import { Layers, Save, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { processUploadedFile } from '../lib/imageUtils';
import type { CardRecord, StorageBox } from '../types';

interface CardModalProps {
  mode: 'create' | 'edit';
  cardId?: string | null;
  boxes: StorageBox[];
  onClose: () => void;
  onSaved: () => void;
}

export function CardModal({ mode, cardId, boxes, onClose, onSaved }: CardModalProps) {
  const frontRef = useRef<HTMLInputElement | null>(null);
  const backRef = useRef<HTMLInputElement | null>(null);

  const [form, setForm] = useState({
    player: '',
    team: '',
    sport: 'Basketball',
    league: '',
    year: '',
    manufacturer: '',
    setName: '',
    cardNumber: '',
    parallel: '',
    serialNumber: '',
    condition: 'Raw',
    gradingCompany: 'Raw',
    grade: '',
    quantity: '1',
    purchaseCost: '0',
    estimatedValue: '',
    storageBoxId: '',
    storageRow: 'ROW-A',
    storageSlot: 'SLOT-001',
    rookie: false,
    insertCard: false,
    refractor: false,
    autograph: false,
    patch: false,
    memorabilia: false,
    notes: '',
  });
  const [frontPreview, setFrontPreview] = useState<string | null>(null);
  const [backPreview, setBackPreview] = useState<string | null>(null);
  const [frontUpload, setFrontUpload] = useState<string | null>(null);
  const [backUpload, setBackUpload] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode === 'edit' && cardId) {
      apiFetch<CardRecord>(`/api/cards/${cardId}`).then((c) => {
        setForm({
          player: c.player,
          team: c.team,
          sport: c.sport,
          league: c.league,
          year: c.year ? String(c.year) : '',
          manufacturer: c.manufacturer,
          setName: c.setName,
          cardNumber: c.cardNumber,
          parallel: c.parallel,
          serialNumber: c.serialNumber,
          condition: c.condition,
          gradingCompany: c.gradingCompany,
          grade: c.grade,
          quantity: String(c.quantity),
          purchaseCost: String(c.purchaseCost),
          estimatedValue: c.estimatedValue !== null ? String(c.estimatedValue) : '',
          storageBoxId: c.storageBoxId || '',
          storageRow: c.storageRow || '',
          storageSlot: c.storageSlot || '',
          rookie: c.rookie,
          insertCard: c.insertCard,
          refractor: c.refractor,
          autograph: c.autograph,
          patch: c.patch,
          memorabilia: c.memorabilia,
          notes: c.notes || '',
        });
        setFrontPreview(c.frontImageUrl);
        setBackPreview(c.backImageUrl);
      });
    }
  }, [mode, cardId]);

  const handleImagePick = async (side: 'front' | 'back', file: File | undefined) => {
    if (!file) return;
    const res = await processUploadedFile(file);
    if (side === 'front') {
      setFrontPreview(res.dataUrl);
      setFrontUpload(res.dataUrl);
    } else {
      setBackPreview(res.dataUrl);
      setBackUpload(res.dataUrl);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const payload = {
        ...form,
        year: form.year ? Number(form.year) : null,
        quantity: Math.max(1, Number(form.quantity || 1)),
        purchaseCost: Math.max(0, Number(form.purchaseCost || 0)),
        estimatedValue: form.estimatedValue !== '' ? Number(form.estimatedValue) : null,
        storageBoxId: form.storageBoxId || null,
        ...(mode === 'create' ? { frontImage: frontUpload, backImage: backUpload } : {}),
      };
      if (mode === 'create') {
        await apiFetch('/api/cards', { method: 'POST', body: JSON.stringify(payload) });
      } else if (cardId) {
        await apiFetch(`/api/cards/${cardId}`, { method: 'PUT', body: JSON.stringify(payload) });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save card.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!cardId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/cards/${cardId}`, { method: 'DELETE' });
      onSaved();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
      <div className="w-full max-w-3xl max-h-[90vh] rounded-lg border border-[#2C3648] bg-[#141923] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[#232B3A] flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              {mode === 'create' ? 'Add Card Manually' : `Edit Card ${cardId}`}
            </h2>
            {mode === 'edit' && (
              <p className="text-xs text-[#8B98AB]">
                Original front and back images are preserved permanently on edit.
              </p>
            )}
          </div>
          <button onClick={onClose} className="text-[#8B98AB] hover:text-white p-1" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {error && (
            <div className="p-3 rounded border border-red-500/40 bg-red-500/10 text-red-300">
              {error}
            </div>
          )}

          {/* Front & Back Image Slots */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <span className="text-[#8B98AB]">Front Photo</span>
              <div
                onClick={() => mode === 'create' && frontRef.current?.click()}
                className={`h-36 rounded border border-[#232B3A] bg-[#0D1117] flex items-center justify-center overflow-hidden ${
                  mode === 'create' ? 'cursor-pointer hover:border-blue-500/50' : ''
                }`}
              >
                {frontPreview ? (
                  <img src={frontPreview} alt="Front" className="h-full w-full object-contain" />
                ) : (
                  <span className="flex flex-col items-center gap-1 text-[#64748B]">
                    {mode === 'create' ? <Upload className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
                    <span>{mode === 'create' ? 'Upload front' : 'No front photo'}</span>
                  </span>
                )}
              </div>
              <input
                ref={frontRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => void handleImagePick('front', e.target.files?.[0])}
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-[#8B98AB]">Back Photo</span>
              <div
                onClick={() => mode === 'create' && backRef.current?.click()}
                className={`h-36 rounded border border-[#232B3A] bg-[#0D1117] flex items-center justify-center overflow-hidden ${
                  mode === 'create' ? 'cursor-pointer hover:border-blue-500/50' : ''
                }`}
              >
                {backPreview ? (
                  <img src={backPreview} alt="Back" className="h-full w-full object-contain" />
                ) : (
                  <span className="flex flex-col items-center gap-1 text-[#64748B]">
                    {mode === 'create' ? <Upload className="w-5 h-5" /> : <Layers className="w-5 h-5" />}
                    <span>{mode === 'create' ? 'Upload back' : 'No back photo'}</span>
                  </span>
                )}
              </div>
              <input
                ref={backRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => void handleImagePick('back', e.target.files?.[0])}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input label="Player *" value={form.player} onChange={(v) => setForm({ ...form, player: v })} required />
            <Input label="Team" value={form.team} onChange={(v) => setForm({ ...form, team: v })} />
            <label className="flex flex-col gap-1">
              <span className="text-[#8B98AB]">Sport</span>
              <select
                value={form.sport}
                onChange={(e) => setForm({ ...form, sport: e.target.value })}
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
              >
                {['Basketball', 'Baseball', 'Football', 'Hockey', 'Soccer', 'Other'].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <Input label="Year" type="number" value={form.year} onChange={(v) => setForm({ ...form, year: v })} />
            <Input label="Manufacturer" value={form.manufacturer} onChange={(v) => setForm({ ...form, manufacturer: v })} />
            <Input label="Set" value={form.setName} onChange={(v) => setForm({ ...form, setName: v })} />
            <Input label="Card Number" value={form.cardNumber} onChange={(v) => setForm({ ...form, cardNumber: v })} />
            <Input label="Parallel" value={form.parallel} onChange={(v) => setForm({ ...form, parallel: v })} />
            <Input label="Serial Number" value={form.serialNumber} onChange={(v) => setForm({ ...form, serialNumber: v })} />
            <label className="flex flex-col gap-1">
              <span className="text-[#8B98AB]">Condition</span>
              <select
                value={form.condition}
                onChange={(e) => setForm({ ...form, condition: e.target.value })}
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
              >
                <option value="Raw">Raw</option>
                <option value="Graded">Graded</option>
              </select>
            </label>
            <Input label="Grading Co." value={form.gradingCompany} onChange={(v) => setForm({ ...form, gradingCompany: v })} />
            <Input label="Grade" value={form.grade} onChange={(v) => setForm({ ...form, grade: v })} />
            <Input label="Quantity" type="number" value={form.quantity} onChange={(v) => setForm({ ...form, quantity: v })} />
            <Input label="Purchase Cost ($)" type="number" value={form.purchaseCost} onChange={(v) => setForm({ ...form, purchaseCost: v })} />
            <Input label="Est. Value ($)" type="number" value={form.estimatedValue} onChange={(v) => setForm({ ...form, estimatedValue: v })} />
            <label className="flex flex-col gap-1">
              <span className="text-[#8B98AB]">Storage Box</span>
              <select
                value={form.storageBoxId}
                onChange={(e) => setForm({ ...form, storageBoxId: e.target.value })}
                className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
              >
                <option value="">Auto-assign</option>
                {boxes.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.box_code} — {b.box_name}
                  </option>
                ))}
              </select>
            </label>
            <Input label="Row" value={form.storageRow} onChange={(v) => setForm({ ...form, storageRow: v })} />
            <Input label="Slot" value={form.storageSlot} onChange={(v) => setForm({ ...form, storageSlot: v })} />
          </div>

          <div className="flex flex-wrap gap-4 text-[#CBD5E1]">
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
                  checked={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                  className="rounded accent-blue-500 w-4 h-4"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-[#232B3A]">
            {mode === 'edit' ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="px-3.5 py-2 rounded border border-red-500/40 bg-red-500/10 text-red-400 flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete Card</span>
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded border border-[#232B3A] text-[#CBD5E1] hover:bg-[#1A2130]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{busy ? 'Saving…' : mode === 'create' ? 'Add Card' : 'Save Changes'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = 'text',
  required = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[#8B98AB]">{label}</span>
      <input
        type={type}
        step={type === 'number' ? 'any' : undefined}
        required={required}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
      />
    </label>
  );
}

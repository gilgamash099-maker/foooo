import { Check, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

export function SettingsView() {
  const [settings, setSettings] = useState<Record<string, string>>({
    captureCooldownMs: '2200',
    stabilityThreshold: '0.90',
    duplicateHammingThreshold: '6',
    autoCropEnabled: 'true',
    autoProcessAi: 'true',
    autoAssignStorage: 'true',
    boxPrefix: 'BOX-',
    defaultExportFormat: 'csv',
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    apiFetch<Record<string, string>>('/api/settings').then((res) => {
      setSettings((prev) => ({ ...prev, ...res }));
    });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    try {
      await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="max-w-2xl space-y-6">
      <div>
        <h2 className="font-display text-xl font-bold text-white">Scanner &amp; Vault Settings</h2>
        <p className="text-xs text-[#8B98AB] mt-1">
          Configure continuous scanning thresholds, AI queue automation, and default storage behavior.
        </p>
      </div>

      <section className="rounded-lg border border-[#232B3A] bg-[#141923] p-6 space-y-5 text-sm">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-[#CBD5E1] font-medium">
            Capture cooldown between auto-scans (milliseconds)
          </span>
          <input
            type="number"
            min={800}
            max={10000}
            step={100}
            value={settings.captureCooldownMs}
            onChange={(e) => setSettings({ ...settings, captureCooldownMs: e.target.value })}
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-[#CBD5E1] font-medium">
            Duplicate fingerprint Hamming threshold (0 = identical, 6 = default)
          </span>
          <input
            type="number"
            min={0}
            max={16}
            value={settings.duplicateHammingThreshold}
            onChange={(e) => setSettings({ ...settings, duplicateHammingThreshold: e.target.value })}
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white font-mono"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-[#CBD5E1] font-medium">Default export format</span>
          <select
            value={settings.defaultExportFormat}
            onChange={(e) => setSettings({ ...settings, defaultExportFormat: e.target.value })}
            className="px-3 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white"
          >
            <option value="csv">CSV Spreadsheet</option>
            <option value="xlsx">Excel Workbook (.xlsx)</option>
            <option value="json">Full JSON Archive</option>
          </select>
        </label>

        <div className="space-y-3 pt-2 border-t border-[#1E2634] text-xs text-[#CBD5E1]">
          {(
            [
              ['autoCropEnabled', 'Auto-crop detected card borders during capture'],
              ['autoProcessAi', 'Automatically queue uploaded scans for Gemini Vision identification'],
              ['autoAssignStorage', 'Automatically suggest physical box/row/slot locations'],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={settings[key] === 'true'}
                onChange={(e) =>
                  setSettings({ ...settings, [key]: e.target.checked ? 'true' : 'false' })
                }
                className="rounded accent-blue-500 w-4 h-4"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div className="pt-4 border-t border-[#232B3A] flex items-center justify-between">
          <span className="text-xs text-emerald-400 flex items-center gap-1.5">
            {saved && (
              <>
                <Check className="w-4 h-4" />
                <span>Settings saved to SQLite</span>
              </>
            )}
          </span>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving…' : 'Save Settings'}</span>
          </button>
        </div>
      </section>
    </form>
  );
}

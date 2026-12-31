// In-memory device token for paired mobile scanner session (kept out of localStorage for token hygiene)
let pairedDeviceToken: string | null = null;

export function setDeviceToken(token: string | null) {
  pairedDeviceToken = token;
}

export function getDeviceToken(): string | null {
  return pairedDeviceToken;
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (pairedDeviceToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${pairedDeviceToken}`);
  }
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) errMsg = data.error;
    } catch {
      // ignore json parse error
    }
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export function formatCurrency(value: number | null | undefined, showDashIfNull = true): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return showDashIfNull ? '—' : '$0.00';
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatConfidence(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '0%';
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function formatCardTitle(card: {
  player: string;
  year?: number | null;
  manufacturer?: string;
  setName?: string;
  cardNumber?: string;
}): string {
  const parts = [
    card.year ? String(card.year) : '',
    card.manufacturer || '',
    card.setName || '',
    card.player,
    card.cardNumber ? `#${card.cardNumber}` : '',
  ].filter(Boolean);
  return parts.join(' ');
}

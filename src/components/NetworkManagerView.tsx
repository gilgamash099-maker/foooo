import { Copy, QrCode, RefreshCw, Shield, Smartphone, Trash2, Wifi } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch, formatRelativeTime } from '../lib/api';
import type { NetworkInfo } from '../types';

export function NetworkManagerView({ refreshSignal }: { refreshSignal: number }) {
  const [info, setInfo] = useState<NetworkInfo | null>(null);
  const [pairing, setPairing] = useState<{
    code: string;
    expiresAt: string;
    qrUrl: string;
    qrDataUrl: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadInfo = async () => {
    const res = await apiFetch<NetworkInfo>('/api/network/info');
    setInfo(res);
  };

  useEffect(() => {
    void loadInfo();
  }, [refreshSignal]);

  const generateQr = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{
        code: string;
        expiresAt: string;
        qrUrl: string;
        qrDataUrl: string;
      }>('/api/network/pairing-code', { method: 'POST' });
      setPairing(res);
    } finally {
      setBusy(false);
    }
  };

  const revokeDevice = async (id: string) => {
    await apiFetch(`/api/devices/${id}`, { method: 'DELETE' });
    await loadInfo();
  };

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-6 items-stretch">
        {/* QR Pairing Panel */}
        <section className="lg:col-span-6 rounded-lg border border-[#232B3A] bg-[#141923] p-6 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-blue-400">
              <QrCode className="w-4 h-4" />
              <span>Local Wi-Fi Smartphone Pairing</span>
            </div>
            <h2 className="font-display text-xl font-bold text-white">
              Connect Your Phone Camera
            </h2>
            <p className="text-xs text-[#94A3B8] leading-relaxed">
              Generate a one-time encrypted pairing code and scan the QR code with your Android or
              iPhone camera. No app installation required — paired sessions use hashed bearer tokens.
            </p>
          </div>

          {pairing ? (
            <div className="flex flex-col sm:flex-row items-center gap-5 p-4 rounded-lg border border-[#2C3648] bg-[#0D1117]">
              <img
                src={pairing.qrDataUrl}
                alt="QR code for smartphone scanner pairing"
                className="w-40 h-40 rounded bg-white p-1 shrink-0"
              />
              <div className="space-y-2 min-w-0 text-center sm:text-left">
                <p className="text-xs text-[#8B98AB]">One-time pairing code</p>
                <p className="font-mono text-3xl font-bold tracking-widest text-white">
                  {pairing.code}
                </p>
                <p className="text-[11px] text-[#64748B]">
                  Expires {new Date(pairing.expiresAt).toLocaleTimeString()}
                </p>
                <button
                  onClick={() => void copyUrl(pairing.qrUrl)}
                  className="px-3 py-1.5 rounded border border-[#2C3648] hover:bg-[#1A2130] text-xs text-[#CBD5E1] inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3 h-3" />
                  <span>{copied ? 'Copied URL' : 'Copy pairing URL'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-lg border border-dashed border-[#2C3648] bg-[#0D1117] text-center space-y-2">
              <Smartphone className="w-7 h-7 text-[#475569] mx-auto" />
              <p className="text-xs text-[#8B98AB]">
                Generate a fresh QR code to pair a smartphone scanner.
              </p>
            </div>
          )}

          <button
            onClick={() => void generateQr()}
            disabled={busy}
            className="w-full py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center justify-center gap-2"
          >
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            <span>{pairing ? 'Generate New Pairing QR' : 'Generate Pairing QR'}</span>
          </button>
        </section>

        {/* Detected Local Addresses + Overhead Stand Reference */}
        <section className="lg:col-span-6 rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden flex flex-col">
          <div className="p-5 border-b border-[#232B3A] space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Wifi className="w-4 h-4 text-emerald-400" />
              <span>Detected Server Endpoints</span>
            </div>
            <div className="space-y-2 text-xs font-mono">
              <div className="flex items-center justify-between gap-2 p-2.5 rounded bg-[#0D1117] border border-[#232B3A]">
                <span className="text-[#CBD5E1] truncate">{info?.localUrl || 'Detecting…'}</span>
                <span className="text-emerald-400 shrink-0">LAN</span>
              </div>
              {info?.addresses.map((a) => (
                <div
                  key={`${a.interfaceName}-${a.address}`}
                  className="flex items-center justify-between text-[#8B98AB] px-1"
                >
                  <span>{a.interfaceName}</span>
                  <span>
                    {info.protocol}://{a.address}:{info.port}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex-1 grid sm:grid-cols-2 items-stretch">
            <div className="aspect-[4/3] sm:aspect-auto bg-[#0D1117]">
              <img
                src="/assets/aistudio/sO6xbBJmLTffUlH-3v8ktP1LQDj7yjEeuL3f0lohKN3bPuYsgAZkfa8NcFmye_O2ODrVxcgM2tW-8cmJI9OnfnTnWG3v3yLBuIo9B4gq1uUS8W9TM_85msKrsMcWi7NPHTpF8q3BtQyiMwWy_-cC1wmtl_Qwo2ktLGbpbdt2QNLnUHs1kSS2NP6Lp1Xfv3ap_fea7bb0f.jpeg"
                alt="Overhead smartphone scanning mount over white mat"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="p-4 flex flex-col justify-center gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-white font-semibold">
                <Shield className="w-4 h-4 text-blue-400" />
                <span>Local HTTPS Setup</span>
              </div>
              <p className="text-[#94A3B8] leading-relaxed">
                Mobile browsers require HTTPS for live rear-camera access on a LAN IP. Generate a
                local certificate into <code className="text-blue-300">certificates/</code>:
              </p>
              <code className="p-2 rounded bg-[#0D1117] border border-[#232B3A] text-[10px] text-[#E2E8F0] break-all">
                mkcert -key-file certificates/key.pem -cert-file certificates/cert.pem {info?.primaryIp || '192.168.1.100'}
              </code>
              <p className="text-[11px] text-[#64748B]">
                Status: {info?.httpsEnabled ? 'HTTPS active' : info?.certificatesPresent ? 'Certs ready (set ENABLE_HTTPS=true)' : 'HTTP mode'}
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Paired Devices Table */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232B3A] flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-white">Paired Devices</h3>
          <button
            onClick={() => void loadInfo()}
            className="text-xs text-blue-400 hover:text-blue-300"
          >
            Refresh
          </button>
        </div>
        {!info || info.devices.length === 0 ? (
          <div className="py-10 px-5 text-center text-xs text-[#8B98AB]">
            No smartphones paired yet. Scan the QR code above to link a wireless scanner.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[#232B3A] text-[#8B98AB] text-left">
                  <th className="py-2.5 px-5 font-medium">Device</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Last Active</th>
                  <th className="py-2.5 px-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2634]">
                {info.devices.map((d) => (
                  <tr key={d.id}>
                    <td className="py-3 px-5">
                      <p className="font-medium text-white">{d.device_name}</p>
                      <p className="text-[11px] text-[#64748B] truncate max-w-xs">{d.user_agent}</p>
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={
                          !d.authorized
                            ? 'text-red-400'
                            : d.is_online
                              ? 'text-emerald-400'
                              : 'text-[#8B98AB]'
                        }
                      >
                        {!d.authorized ? 'Revoked' : d.is_online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-[#94A3B8]">
                      {formatRelativeTime(d.last_connected)}
                    </td>
                    <td className="py-3 px-5 text-right">
                      {Boolean(d.authorized) && (
                        <button
                          onClick={() => void revokeDevice(d.id)}
                          className="px-2.5 py-1 rounded border border-red-500/40 bg-red-500/10 text-red-400 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Revoke</span>
                        </button>
                      )}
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

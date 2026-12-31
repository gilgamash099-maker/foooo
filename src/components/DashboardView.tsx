import {
  ArrowRight,
  Camera,
  Download,
  Layers,
  Plus,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatConfidence, formatCurrency, formatRelativeTime } from '../lib/api';
import type { DashboardSummary, NavTab } from '../types';

interface DashboardViewProps {
  data: DashboardSummary | null;
  loading: boolean;
  onRefresh: () => void;
  onNavigate: (tab: NavTab) => void;
  onSelectCardId: (id: string) => void;
  onOpenAddModal: () => void;
}

export function DashboardView({
  data,
  loading,
  onRefresh,
  onNavigate,
  onSelectCardId,
  onOpenAddModal,
}: DashboardViewProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-lg bg-[#141923] border border-[#232B3A]" />
          ))}
        </div>
        <div className="h-72 rounded-lg bg-[#141923] border border-[#232B3A]" />
      </div>
    );
  }

  const t = data?.totals ?? {
    totalCards: 0,
    totalQuantity: 0,
    totalEstimatedValue: 0,
    totalPurchaseCost: 0,
    pendingReview: 0,
    verifiedCards: 0,
    gradedCards: 0,
    valuedCards: 0,
    totalScans: 0,
    queuedScans: 0,
    processingScans: 0,
    failedScans: 0,
    authorizedDevices: 0,
    onlineDevices: 0,
  };

  const netChange = t.totalEstimatedValue - t.totalPurchaseCost;
  const roiPct =
    t.totalPurchaseCost > 0 ? ((netChange / t.totalPurchaseCost) * 100).toFixed(1) : null;

  const isEmptyCollection = t.totalCards === 0 && t.totalScans === 0;

  const chartData = (data?.snapshots ?? []).map((s) => ({
    time: new Date(s.recorded_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
    value: Number(s.total_estimated_value.toFixed(2)),
    cost: Number(s.total_purchase_cost.toFixed(2)),
  }));

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-white">
            Collection Overview
          </h2>
          <p className="text-sm text-[#8B98AB] mt-0.5">
            {t.totalCards.toLocaleString()} {t.totalCards === 1 ? 'card' : 'cards'} ·{' '}
            {t.onlineDevices} {t.onlineDevices === 1 ? 'scanner' : 'scanners'} online
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onRefresh}
            className="min-h-[38px] min-w-[38px] rounded-md border border-[#232B3A] bg-[#141923] hover:bg-[#1A2130] text-[#CBD5E1] flex items-center justify-center transition-colors"
            aria-label="Refresh dashboard"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onOpenAddModal}
            className="min-h-[38px] px-3.5 rounded-md border border-[#232B3A] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Card</span>
          </button>
          <button
            onClick={() => onNavigate('exports')}
            className="min-h-[38px] px-3.5 rounded-md border border-[#232B3A] bg-[#141923] hover:bg-[#1A2130] text-xs font-medium text-[#CBD5E1] flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Strip (4 core metrics) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 border border-[#232B3A] rounded-xl bg-[#141923] divide-y lg:divide-y-0 lg:divide-x divide-[#232B3A] overflow-hidden">
        <div className="p-5">
          <p className="text-xs text-[#8B98AB] font-medium">Cataloged Cards</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-white mt-1.5">
            {t.totalCards.toLocaleString()}
          </p>
          <p className="text-xs text-[#64748B] mt-1 font-mono tabular-nums">
            {t.gradedCards} graded · {Math.max(0, t.totalCards - t.gradedCards)} raw
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#8B98AB] font-medium">Estimated Value</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-emerald-400 mt-1.5">
            {formatCurrency(t.totalEstimatedValue, false)}
          </p>
          <p className="text-xs text-[#64748B] mt-1">
            {roiPct !== null ? (
              <span className={netChange >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {netChange >= 0 ? '+' : ''}
                {roiPct}% vs cost
              </span>
            ) : (
              `${t.valuedCards} with comps`
            )}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#8B98AB] font-medium">Total Scans</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-blue-400 mt-1.5">
            {t.totalScans.toLocaleString()}
          </p>
          <p className="text-xs text-[#64748B] mt-1 font-mono tabular-nums">
            {t.queuedScans + t.processingScans} in queue
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs text-[#8B98AB] font-medium">Pending Review</p>
          <p
            className={`font-mono tabular-nums text-2xl font-semibold mt-1.5 ${
              t.pendingReview > 0 ? 'text-amber-400' : 'text-[#E2E8F0]'
            }`}
          >
            {t.pendingReview.toLocaleString()}
          </p>
          <button
            onClick={() => onNavigate('review')}
            className="text-xs text-blue-400 hover:text-blue-300 mt-1 inline-flex items-center gap-1"
          >
            <span>Open Review</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      </section>

      {/* Clean Empty Onboarding State — hides empty tables/charts below */}
      {isEmptyCollection && (
        <section className="rounded-xl border border-[#232B3A] bg-[#141923] p-6 lg:p-10 grid lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-7 space-y-4">
            <h3 className="font-display text-2xl font-bold text-white leading-tight">
              Start building your card vault
            </h3>
            <p className="text-sm text-[#94A3B8] max-w-lg leading-relaxed">
              Scan cards continuously from your phone or desktop camera, upload card photos for AI
              identification, or add an entry manually.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                onClick={() => onNavigate('scanner')}
                className="px-4 py-2.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center gap-2 transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>Start Scanner</span>
              </button>
              <button
                onClick={() => onNavigate('network')}
                className="px-4 py-2.5 rounded-md border border-[#2C3648] bg-[#1A2130] hover:bg-[#222B3D] text-white text-sm font-medium flex items-center gap-2 transition-colors"
              >
                <QrCode className="w-4 h-4" />
                <span>Pair Phone</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-lg overflow-hidden border border-[#232B3A] bg-[#0D1117] aspect-[16/10] relative">
              <img
                src="/assets/aistudio/sO6xbBJmLTffUlH-3v8ktP1LQDj7yjEeuL3f0lohKN3bPuYsgAZkfa8NcFmye_O2ODrVxcgM2tW-8cmJI9OnfnTnWG3v3yLBuIo9B4gq1uUS8W9TM_85msKrsMcWi7NPHTpF8q3BtQyiMwWy_-cC1wmtl_Qwo2ktLGbpbdt2QNLnUHs1kSS2NP6Lp1Xfv3ap_fea7bb0f.jpeg"
                alt="Overhead smartphone card scanning stand setup"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-90"
              />
            </div>
          </div>
        </section>
      )}

      {/* Data sections render only when the vault has real cards or scans */}
      {!isEmptyCollection && (
        <>
          {/* Main Split: Top Valuable Cards & Collection Value Trend */}
          <div className="grid lg:grid-cols-12 gap-6 items-stretch">
            {/* Highest Value Cards */}
            <section
              className={`rounded-xl border border-[#232B3A] bg-[#141923] flex flex-col ${
                chartData.length >= 2 ? 'lg:col-span-7' : 'lg:col-span-12'
              }`}
            >
          <div className="px-5 py-4 border-b border-[#232B3A] flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-white">
              Highest-Value Cards
            </h3>
            <button
              onClick={() => onNavigate('inventory')}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              View inventory
            </button>
          </div>
          {data && data.highestValueCards.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[#232B3A] text-xs text-[#8B98AB] text-left">
                    <th className="py-2.5 px-5 font-medium">Card</th>
                    <th className="py-2.5 px-3 font-medium">Sport</th>
                    <th className="py-2.5 px-3 font-medium">Condition</th>
                    <th className="py-2.5 px-5 font-medium text-right">Est. Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2634]">
                  {data.highestValueCards.map((card) => (
                    <tr
                      key={card.id}
                      onClick={() => onSelectCardId(card.id)}
                      className="hover:bg-[#1A2130] cursor-pointer transition-colors"
                    >
                      <td className="py-3 px-5">
                        <div className="flex items-center gap-3 min-w-0">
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
                              {[card.year, card.manufacturer, card.set_name, card.card_number ? `#${card.card_number}` : '']
                                .filter(Boolean)
                                .join(' · ') || card.id}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#CBD5E1] whitespace-nowrap">
                        {card.sport}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#CBD5E1] whitespace-nowrap">
                        {card.condition === 'Graded'
                          ? `${card.grading_company} ${card.grade}`.trim()
                          : 'Raw'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-emerald-400 whitespace-nowrap">
                        {formatCurrency(card.estimated_value)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center py-12 px-5 text-center">
              <p className="text-sm text-[#8B98AB]">No cataloged cards yet.</p>
              <p className="text-xs text-[#64748B] mt-1">
                Verified cards and their market valuations will rank here.
              </p>
            </div>
          )}
        </section>

        {/* Value Trend Sparkline */}
        {chartData.length >= 2 && (
          <section className="lg:col-span-5 rounded-xl border border-[#232B3A] bg-[#141923] flex flex-col">
            <div className="px-5 py-4 border-b border-[#232B3A] flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-white">
                Collection Value History
              </h3>
              <button
                onClick={() => onNavigate('analytics')}
                className="text-xs text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
              >
                Analytics
              </button>
            </div>
            <div className="flex-1 p-5 min-h-[220px]">
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={chartData}>
                  <defs>
                    <linearGradient id="valGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#22C55E" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#22C55E" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E2634" />
                  <XAxis dataKey="time" stroke="#64748B" fontSize={11} />
                  <YAxis stroke="#64748B" fontSize={11} tickFormatter={(v) => `$${v}`} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0D1117',
                      border: '1px solid #232B3A',
                      borderRadius: 6,
                      fontSize: 12,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="value"
                    name="Estimated Value"
                    stroke="#22C55E"
                    strokeWidth={2}
                    fill="url(#valGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}
      </div>

      {/* Distribution Tables: Value by Sport & Value by Grading Company */}
      {data && (data.bySport.length > 0 || data.byGradingCompany.length > 0) && (
        <div className="grid lg:grid-cols-2 gap-6">
          {data.bySport.length > 0 && (
            <section className="rounded-xl border border-[#232B3A] bg-[#141923] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#232B3A]">
                <h3 className="font-display text-base font-semibold text-white">Value by Sport</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#232B3A] text-xs text-[#8B98AB] text-left">
                      <th className="py-2.5 px-5 font-medium">Sport</th>
                      <th className="py-2.5 px-3 font-medium text-right">Cards</th>
                      <th className="py-2.5 px-3 font-medium text-right">Cost</th>
                      <th className="py-2.5 px-5 font-medium text-right">Est. Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]">
                    {data.bySport.map((row) => (
                      <tr key={row.sport} className="hover:bg-[#1A2130]">
                        <td className="py-2.5 px-5 font-medium text-white">{row.sport}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {row.totalQuantity}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                          {formatCurrency(row.totalCost, false)}
                        </td>
                        <td className="py-2.5 px-5 text-right font-mono tabular-nums text-emerald-400">
                          {formatCurrency(row.totalValue, false)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {data.byGradingCompany.length > 0 && (
            <section className="rounded-xl border border-[#232B3A] bg-[#141923] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#232B3A]">
                <h3 className="font-display text-base font-semibold text-white">
                  Value by Grading Company
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-[#232B3A] text-xs text-[#8B98AB] text-left">
                      <th className="py-2.5 px-5 font-medium">Company</th>
                      <th className="py-2.5 px-3 font-medium text-right">Cards</th>
                      <th className="py-2.5 px-3 font-medium text-right">Cost</th>
                      <th className="py-2.5 px-5 font-medium text-right">Est. Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2634]">
                    {data.byGradingCompany.map((row) => (
                      <tr key={row.gradingCompany} className="hover:bg-[#1A2130]">
                        <td className="py-2.5 px-5 font-medium text-white">
                          {row.gradingCompany}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                          {row.totalQuantity}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                          {formatCurrency(row.totalCost, false)}
                        </td>
                        <td className="py-2.5 px-5 text-right font-mono tabular-nums text-emerald-400">
                          {formatCurrency(row.totalValue, false)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Recent Scanning Activity */}
      {data && data.recentScans.length > 0 && (
        <section className="rounded-xl border border-[#232B3A] bg-[#141923] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#232B3A] flex items-center justify-between">
            <h3 className="font-display text-base font-semibold text-white">
              Recent Scanning Activity
            </h3>
            <button
              onClick={() => onNavigate('queue')}
              className="text-xs text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              Open Scan Queue
            </button>
          </div>
          <div className="divide-y divide-[#1E2634]">
            {data.recentScans.map((scan) => (
              <div
                key={scan.id}
                onClick={() => {
                  if (scan.card_id) onNavigate('review');
                  else onNavigate('queue');
                }}
                className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-[#1A2130] cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-12 rounded bg-[#0D1117] border border-[#232B3A] overflow-hidden shrink-0 flex items-center justify-center">
                    {scan.front_image_path ? (
                      <img
                        src={scan.front_image_path}
                        alt={scan.id}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Camera className="w-4 h-4 text-[#475569]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">
                      {scan.cardPlayer || scan.id}
                    </p>
                    <p className="text-xs text-[#8B98AB] truncate">
                      {scan.id} · {scan.capture_mode.replace('_', '/')} ·{' '}
                      {formatRelativeTime(scan.created_at)}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p
                    className={`text-xs font-medium ${
                      scan.scan_status === 'completed'
                        ? 'text-emerald-400'
                        : scan.scan_status === 'failed'
                          ? 'text-red-400'
                          : scan.scan_status === 'needs_review'
                            ? 'text-amber-400'
                            : 'text-blue-400'
                    }`}
                  >
                    {scan.scan_status === 'needs_review'
                      ? 'Needs review'
                      : scan.scan_status.charAt(0).toUpperCase() + scan.scan_status.slice(1)}
                  </p>
                  {scan.cardConfidence !== null && scan.cardConfidence !== undefined && (
                    <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {formatConfidence(scan.cardConfidence)} conf.
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
}

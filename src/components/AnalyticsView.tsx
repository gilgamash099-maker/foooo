import { BarChart3 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, formatCurrency } from '../lib/api';

interface AnalyticsData {
  totals: {
    totalCards: number;
    totalQuantity: number;
    totalEstimatedValue: number;
    totalPurchaseCost: number;
    pendingReview: number;
    verifiedCards: number;
  };
  bySport: Array<{ sport: string; totalQuantity: number; totalValue: number }>;
  byTeam: Array<{ team: string; sport: string; totalQuantity: number; totalValue: number }>;
  byYear: Array<{ year: string; totalQuantity: number; totalValue: number }>;
  byManufacturer: Array<{ manufacturer: string; cardCount: number; totalValue: number }>;
  byCardType: Array<{ cardType: string; cardCount: number; totalValue: number }>;
}

const CHART_COLORS = ['#3B82F6', '#22C55E', '#F59E0B', '#A855F7', '#EF4444', '#06B6D4', '#EC4899'];

export function AnalyticsView({ refreshSignal }: { refreshSignal: number }) {
  const [data, setData] = useState<AnalyticsData | null>(null);

  useEffect(() => {
    apiFetch<AnalyticsData>('/api/analytics').then(setData);
  }, [refreshSignal]);

  if (!data) {
    return <div className="h-96 rounded-lg border border-[#232B3A] bg-[#141923] animate-pulse" />;
  }

  if (data.totals.totalCards === 0) {
    return (
      <div className="rounded-lg border border-[#232B3A] bg-[#141923] py-20 px-6 text-center space-y-2">
        <BarChart3 className="w-8 h-8 text-[#475569] mx-auto" />
        <p className="text-sm font-medium text-white">Analytics require cataloged cards</p>
        <p className="text-xs text-[#8B98AB]">
          Once cards are stored in SQLite, real sport, year, team, manufacturer, and card-type charts render here.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#232B3A] rounded-lg bg-[#141923] divide-y lg:divide-y-0 lg:divide-x divide-[#232B3A]">
        <div className="p-5">
          <p className="text-xs text-[#8B98AB]">Total Inventory</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-white mt-1">
            {data.totals.totalQuantity}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#8B98AB]">Collection Value</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-emerald-400 mt-1">
            {formatCurrency(data.totals.totalEstimatedValue, false)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#8B98AB]">Total Purchase Cost</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-[#E2E8F0] mt-1">
            {formatCurrency(data.totals.totalPurchaseCost, false)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#8B98AB]">Verified vs Review</p>
          <p className="font-mono tabular-nums text-2xl font-semibold text-blue-400 mt-1">
            {data.totals.verifiedCards} / {data.totals.pendingReview}
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <ChartCard title="Value by Sport">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.bySport}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2634" />
              <XAxis dataKey="sport" stroke="#64748B" fontSize={11} />
              <YAxis stroke="#64748B" fontSize={11} tickFormatter={(v) => `$${v}`} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0D1117', border: '1px solid #232B3A', fontSize: 12 }}
              />
              <Bar dataKey="totalValue" name="Est. Value ($)" fill="#22C55E" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Card Type Distribution">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie
                data={data.byCardType}
                dataKey="cardCount"
                nameKey="cardType"
                cx="50%"
                cy="50%"
                outerRadius={90}
                label={({ name, value }) => `${name} (${value})`}
              >
                {data.byCardType.map((_, idx) => (
                  <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{ backgroundColor: '#0D1117', border: '1px solid #232B3A', fontSize: 12 }}
              />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Cards by Year">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.byYear}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2634" />
              <XAxis dataKey="year" stroke="#64748B" fontSize={11} />
              <YAxis stroke="#64748B" fontSize={11} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0D1117', border: '1px solid #232B3A', fontSize: 12 }}
              />
              <Bar dataKey="totalQuantity" name="Copies" fill="#3B82F6" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="Manufacturer Distribution">
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={data.byManufacturer} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="#1E2634" />
              <XAxis type="number" stroke="#64748B" fontSize={11} />
              <YAxis dataKey="manufacturer" type="category" stroke="#64748B" fontSize={11} width={100} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0D1117', border: '1px solid #232B3A', fontSize: 12 }}
              />
              <Bar dataKey="cardCount" name="Cards" fill="#F59E0B" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* Top Teams Table */}
      <section className="rounded-lg border border-[#232B3A] bg-[#141923] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#232B3A] text-sm font-semibold text-white">
          Inventory by Team
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#232B3A] text-[#8B98AB] text-left">
                <th className="py-2.5 px-5 font-medium">Team</th>
                <th className="py-2.5 px-3 font-medium">Sport</th>
                <th className="py-2.5 px-3 font-medium text-right">Copies</th>
                <th className="py-2.5 px-5 font-medium text-right">Est. Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2634]">
              {data.byTeam.map((t) => (
                <tr key={`${t.team}-${t.sport}`}>
                  <td className="py-2.5 px-5 text-white font-medium">{t.team}</td>
                  <td className="py-2.5 px-3 text-[#94A3B8]">{t.sport}</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                    {t.totalQuantity}
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono tabular-nums text-emerald-400">
                    {formatCurrency(t.totalValue, false)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-[#232B3A] bg-[#141923] p-5 space-y-3">
      <h3 className="font-display text-sm font-semibold text-white">{title}</h3>
      {children}
    </section>
  );
}

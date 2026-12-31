import {
  Activity,
  BarChart3,
  Boxes,
  Camera,
  CheckSquare,
  Copy,
  Download,
  LayoutDashboard,
  Layers,
  ListChecks,
  Menu,
  Settings,
  TrendingUp,
  Wifi,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { NavTab } from '../types';

interface NavItem {
  id: NavTab;
  label: string;
  icon: typeof LayoutDashboard;
  badgeKey?: 'pendingReview' | 'queued';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'scanner', label: 'Live Scanner', icon: Camera },
  { id: 'queue', label: 'Scan Queue', icon: ListChecks, badgeKey: 'queued' },
  { id: 'review', label: 'Review Center', icon: CheckSquare, badgeKey: 'pendingReview' },
  { id: 'inventory', label: 'Card Inventory', icon: Layers },
  { id: 'valuation', label: 'Valuation', icon: TrendingUp },
  { id: 'sorting', label: 'Sorting Center', icon: Boxes },
  { id: 'duplicates', label: 'Duplicates', icon: Copy },
  { id: 'exports', label: 'Exports & Backup', icon: Download },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'network', label: 'Network Manager', icon: Wifi },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const MOBILE_TABS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'scanner', label: 'Scan', icon: Camera },
  { id: 'queue', label: 'Queue', icon: ListChecks },
  { id: 'review', label: 'Review', icon: CheckSquare },
  { id: 'inventory', label: 'Vault', icon: Layers },
];

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  socketConnected: boolean;
  pendingReviewCount: number;
  queuedCount: number;
  children: ReactNode;
}

export function Layout({
  activeTab,
  onSelectTab,
  socketConnected,
  pendingReviewCount,
  queuedCount,
  children,
}: LayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeItem = NAV_ITEMS.find((i) => i.id === activeTab) || NAV_ITEMS[0];

  const getBadgeCount = (item: NavItem) => {
    if (item.badgeKey === 'pendingReview') return pendingReviewCount;
    if (item.badgeKey === 'queued') return queuedCount;
    return 0;
  };

  const handleNav = (id: NavTab) => {
    onSelectTab(id);
    setDrawerOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#0D1117] text-[#F1F5F9] flex">
      {/* Desktop Persistent Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-[#232B3A] bg-[#10151E] sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#232B3A] shrink-0">
          <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-white" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight text-white whitespace-nowrap shrink-0">
            aiSCAN
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const count = getBadgeCount(item);
            return (
              <button
                key={item.id}
                onClick={() => handleNav(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600/15 text-blue-400'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#171E2B]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {count > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      item.badgeKey === 'pendingReview' ? 'text-amber-400' : 'text-blue-400'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-3.5 border-t border-[#232B3A] text-xs text-[#8B98AB] flex items-center justify-between">
          <span className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${socketConnected ? 'bg-emerald-500' : 'bg-red-500'}`}
            />
            <span>{socketConnected ? 'Server live' : 'Reconnecting'}</span>
          </span>
          <span className="font-mono text-[11px] text-[#64748B]">Wi-Fi</span>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#10151E] border-r border-[#232B3A] h-full flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#232B3A]">
              <span className="font-display font-bold text-lg text-white">aiSCAN</span>
              <button
                onClick={() => setDrawerOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#94A3B8] hover:text-white"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const count = getBadgeCount(item);
                return (
                  <button
                    key={item.id}
                    onClick={() => handleNav(item.id)}
                    className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                      active
                        ? 'bg-blue-600/15 text-blue-400'
                        : 'text-[#94A3B8] hover:text-white hover:bg-[#171E2B]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-amber-400">{count}</span>
                    )}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (strict single-row, compact on mobile to stay well under 15% cap) */}
        <header className="no-print h-14 lg:h-16 sticky top-0 z-30 bg-[#0D1117]/95 backdrop-blur-md border-b border-[#232B3A] px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-2 flex items-center justify-center text-[#94A3B8] hover:text-white"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-[#64748B] whitespace-nowrap shrink-0">
                Collection
              </span>
              <span className="hidden sm:inline text-[#334155]">/</span>
              <h1 className="font-display font-semibold text-base lg:text-lg text-[#F1F5F9] truncate">
                {activeItem.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden sm:flex items-center gap-2 text-xs text-[#8B98AB] whitespace-nowrap shrink-0">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  socketConnected ? 'bg-emerald-500' : 'bg-red-500'
                }`}
              />
              <span>{socketConnected ? 'Live sync' : 'Offline'}</span>
            </span>

            {activeTab !== 'scanner' && (
              <button
                onClick={() => handleNav('scanner')}
                className="px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-500 active:scale-[0.99] text-white text-xs sm:text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>Open Scanner</span>
              </button>
            )}
          </div>
        </header>

        {/* Content Viewport */}
        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (56px height, well inside 15% cap) */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#10151E]/95 backdrop-blur-md border-t border-[#232B3A] grid grid-cols-5">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => handleNav(tab.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                active ? 'text-blue-400' : 'text-[#8B98AB]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[10px] font-medium whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

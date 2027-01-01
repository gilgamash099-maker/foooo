import { Activity, Camera, Menu, Radio, Wifi, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { NavTab } from '../types';

interface NavItem {
  id: NavTab;
  label: string;
  icon: typeof Radio;
  badgeKey?: 'queued';
}

const CORE_NAV: NavItem[] = [
  { id: 'dashboard', label: 'Live Host', icon: Radio, badgeKey: 'queued' },
  { id: 'scanner', label: 'Scanner', icon: Camera },
  { id: 'network', label: 'Pair Phone', icon: Wifi },
];

const MOBILE_TABS: Array<{ id: NavTab; label: string; icon: typeof Radio }> = [
  { id: 'dashboard', label: 'Host', icon: Radio },
  { id: 'scanner', label: 'Scan', icon: Camera },
  { id: 'network', label: 'Pair', icon: Wifi },
];

interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  socketConnected: boolean;
  queuedCount: number;
  children: ReactNode;
}

export function Layout({
  activeTab,
  onSelectTab,
  socketConnected,
  queuedCount,
  children,
}: LayoutProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const activeItem = CORE_NAV.find((i) => i.id === activeTab) || CORE_NAV[0];

  const handleNav = (id: NavTab) => {
    onSelectTab(id);
    setDrawerOpen(false);
  };

  const renderNavButton = (item: NavItem) => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const count = item.badgeKey === 'queued' ? queuedCount : 0;
    return (
      <button
        key={item.id}
        onClick={() => handleNav(item.id)}
        className={`w-full flex items-center justify-between gap-3 px-3 min-h-[42px] py-2 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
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
          <span className="font-mono text-xs tabular-nums text-blue-400">{count}</span>
        )}
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#0D1117] text-[#F1F5F9] flex">
      {/* Desktop Focused Sidebar (3 core destinations) */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-52 lg:shrink-0 border-r border-[#232B3A] bg-[#10151E] sticky top-0 h-screen">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-[#232B3A] shrink-0">
          <div className="w-7 h-7 rounded-md bg-blue-600 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-white" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight text-white whitespace-nowrap shrink-0">
            aiSCAN
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {CORE_NAV.map((item) => renderNavButton(item))}
        </nav>

        <div className="px-5 py-3.5 border-t border-[#232B3A] text-xs text-[#8B98AB] flex items-center gap-2">
          <span
            className={`w-2 h-2 rounded-full ${socketConnected ? 'bg-emerald-500' : 'bg-red-500'}`}
          />
          <span>{socketConnected ? 'Live sync' : 'Reconnecting'}</span>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-[#10151E] border-r border-[#232B3A] h-full flex flex-col z-10">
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
              {CORE_NAV.map((item) => renderNavButton(item))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Minimal Top Header */}
        <header className="no-print h-14 sticky top-0 z-30 bg-[#0D1117]/95 backdrop-blur-md border-b border-[#232B3A] px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden min-h-[40px] min-w-[40px] -ml-2 flex items-center justify-center text-[#94A3B8] hover:text-white"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display font-semibold text-base text-[#F1F5F9] truncate">
              {activeItem.label}
            </h1>
          </div>

          <span className="flex items-center gap-2 text-xs text-[#8B98AB] whitespace-nowrap shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                socketConnected ? 'bg-emerald-500' : 'bg-red-500'
              }`}
            />
            <span>{socketConnected ? 'Live' : 'Offline'}</span>
          </span>
        </header>

        {/* Content Viewport */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation (3 core items) */}
      <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#10151E]/95 backdrop-blur-md border-t border-[#232B3A] grid grid-cols-3">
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

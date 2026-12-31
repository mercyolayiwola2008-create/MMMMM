import React, { useState } from 'react';
import {
  BarChart3,
  Clock,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Receipt,
  RefreshCw,
  Settings,
  ShoppingBag,
  Tag,
  Truck,
  Upload,
  X,
} from 'lucide-react';
import type { NavPage, RoleRecord } from '../lib/types';

interface NavItem {
  id: NavPage;
  label: string;
  icon: React.FC<{ className?: string }>;
  ownerOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'inventory', label: 'Inventory', icon: Package },
  { id: 'sales', label: 'Sales', icon: ShoppingBag },
  { id: 'purchases', label: 'Purchases', icon: Truck },
  { id: 'expiry', label: 'Expiry', icon: Clock },
  { id: 'reorder', label: 'Reorder', icon: RefreshCw },
  { id: 'pricing', label: 'Pricing', icon: Tag, ownerOnly: true },
  { id: 'expenses', label: 'Expenses', icon: Receipt, ownerOnly: true },
  { id: 'reports', label: 'Reports', icon: BarChart3, ownerOnly: true },
  { id: 'import', label: 'Import', icon: Upload, ownerOnly: true },
  { id: 'settings', label: 'Settings', icon: Settings, ownerOnly: true },
];

export function SidebarLayout({
  activePage,
  onNavigate,
  userRole,
  onSignOut,
  children,
}: {
  activePage: NavPage;
  onNavigate: (page: NavPage) => void;
  userRole: RoleRecord;
  onSignOut: () => void;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const visibleItems = NAV_ITEMS.filter((item) => !item.ownerOnly || userRole.role === 'owner');
  const activeItem = visibleItems.find((i) => i.id === activePage) ?? visibleItems[0];

  const handleSelect = (page: NavPage) => {
    onNavigate(page);
    setMobileOpen(false);
  };

  const renderNav = () => (
    <div className="flex flex-col h-full bg-[#FFF4EC] border-r border-[#EFE0D6]">
      <div className="px-6 py-6 flex items-center justify-between">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#F4A27A] flex items-center justify-center text-[#1A1614] font-extrabold text-base shrink-0">
            M
          </div>
          <span className="text-[17px] font-bold tracking-tight text-[#1A1614] whitespace-nowrap truncate">
            M.Pharm Store
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-2 rounded-xl text-[#63534B] hover:bg-[#FFE5D4]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-1 space-y-1 overflow-y-auto peach-scroll" aria-label="Main navigation">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#F4A27A] text-[#1A1614] font-semibold shadow-[0_2px_8px_-2px_rgba(196,102,58,0.28)]'
                  : 'text-[#5C4D46] hover:bg-[#FFE5D4]/80 hover:text-[#1A1614]'
              }`}
            >
              <Icon className="w-4.5 h-4.5 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-[#EFE0D6]">
        <div className="px-2 pb-3">
          <p className="text-sm font-semibold text-[#1A1614] truncate">{userRole.displayName}</p>
          <p className="text-xs text-[#63534B] truncate">
            {userRole.role === 'owner' ? 'Store Owner' : 'Staff Member'} · {userRole.email}
          </p>
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="w-full flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-[#5C4D46] hover:bg-[#FFE5D4] hover:text-[#1A1614] transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#FFE5D4] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[252px] shrink-0 sticky top-0 h-screen no-print">
        {renderNav()}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden bg-[#1A1614]/40 backdrop-blur-[1px] no-print"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <aside className="w-[268px] max-w-[82vw] h-full shadow-2xl">{renderNav()}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 bg-[#FFF4EC]/95 backdrop-blur-sm border-b border-[#EFE0D6] px-4 py-3 flex items-center justify-between gap-3 no-print">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            className="p-2 -ml-1 rounded-xl text-[#1A1614] hover:bg-[#FFE5D4] transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="text-base font-bold text-[#1A1614] truncate">{activeItem.label}</span>
          <span className="text-xs font-semibold text-[#63534B] whitespace-nowrap">
            {userRole.role === 'owner' ? 'Owner' : 'Staff'}
          </span>
        </header>

        <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-9 py-6 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}

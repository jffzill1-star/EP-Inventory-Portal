import React, { useState } from 'react';
import {
  Shield,
  UserCheck,
  ChevronDown,
  ArrowLeft,
  Home,
  Check,
  Boxes,
  ClipboardList,
  BarChart3,
  Settings,
  Map as MapIcon,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types/inventory';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  currentView: string;
  onNavigateHome: () => void;
  onNavigateView?: (view: 'inventory' | 'browse' | 'map' | 'analytics' | 'admin') => void;
  onBack?: () => void;
  title?: string;
}

export const Header: React.FC<HeaderProps> = ({
  currentView,
  onNavigateHome,
  onNavigateView,
  onBack,
  title,
}) => {
  const { role: assignedRole } = useAuth();
  const { activeRole, setActiveRole } = useInventory();
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);

  const canPreviewRoles = assignedRole === 'Administrator';
  const canAccessAdmin =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';

  const roles: { role: UserRole; desc: string; icon: typeof UserCheck }[] = [
    {
      role: 'Staff',
      desc: 'Search, scan, view & flag issues',
      icon: UserCheck,
    },
    {
      role: 'Inventory Coordinator',
      desc: 'All Staff + locations, aliases, flags & storage units',
      icon: Boxes,
    },
    {
      role: 'Administrator',
      desc: 'Full system control, syncs, user roles & wipe',
      icon: Shield,
    },
  ];

  const renderRoleIcon = (role: UserRole) => {
    if (role === 'Administrator') {
      return <Shield className="w-3.5 h-3.5 text-amber-300" />;
    }
    if (role === 'Inventory Coordinator') {
      return <Boxes className="w-3.5 h-3.5 text-blue-200" />;
    }
    return <UserCheck className="w-3.5 h-3.5 text-green-200" />;
  };

  const getShortRoleLabel = (role: UserRole) => {
    if (role === 'Administrator') return 'Admin';
    if (role === 'Inventory Coordinator') return 'Coord';
    return 'Staff';
  };

  const navPills: {
    id: 'inventory' | 'browse' | 'map' | 'analytics' | 'admin';
    label: string;
    icon: typeof ClipboardList;
    active: boolean;
  }[] = [
    {
      id: 'inventory',
      label: 'Inventory',
      icon: ClipboardList,
      active: currentView === 'inventory' || currentView === 'inventory-unlocated',
    },
    {
      id: 'browse',
      label: 'Storage',
      icon: Boxes,
      active: currentView === 'browse',
    },
    {
      id: 'map',
      label: 'Floor Map',
      icon: MapIcon,
      active: currentView === 'map',
    },
    {
      id: 'analytics',
      label: 'Reports',
      icon: BarChart3,
      active: currentView === 'analytics',
    },
    ...(canAccessAdmin
      ? [
          {
            id: 'admin' as const,
            label: 'Admin',
            icon: Settings,
            active: currentView === 'admin',
          },
        ]
      : []),
  ];

  return (
    <header className="sticky top-0 z-40 bg-[#0078D4] text-white shadow-md">
      {/* Top Banner */}
      <div className="max-w-6xl mx-auto px-4 py-2.5 flex items-center justify-between gap-2">
        {/* Left: Brand / Navigation */}
        <div className="flex items-center gap-2 min-w-0">
          {currentView !== 'home' ? (
            <button
              onClick={onBack || onNavigateHome}
              className="p-2 -ml-1 rounded-xl bg-white/10 hover:bg-white/20 active:bg-white/30 text-white transition flex items-center justify-center shrink-0"
              aria-label="Go back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          ) : (
            <img
              src="/logo.png"
              alt="EP Portal Logo"
              className="w-9 h-9 rounded-xl object-cover border border-white/25 shadow-sm shrink-0 bg-[#0B1A33]"
            />
          )}

          <button
            onClick={onNavigateHome}
            className="text-left truncate hover:opacity-95 transition"
            aria-label="EP Inventory Portal Home"
          >
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-base tracking-tight truncate">
                {title || 'EP Inventory Portal'}
              </span>
              <span className="hidden sm:inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full bg-white/20 text-white tracking-wide uppercase">
                Clinical
              </span>
            </div>
            <div className="text-[11px] text-blue-100 flex items-center gap-1 truncate font-medium">
              <span>EP</span>
              <span className="opacity-50">•</span>
              <span>Cath Lab</span>
              <span className="opacity-50">•</span>
              <span>IR</span>
            </div>
          </button>
        </div>

        {/* Right Controls: PWA Install + Role Badge/Switcher */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />

          {canPreviewRoles ? (
            <div className="relative">
              <button
                onClick={() => setRoleMenuOpen(!roleMenuOpen)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 active:bg-white/30 border border-white/20 text-xs font-semibold text-white transition"
                aria-expanded={roleMenuOpen}
                aria-label="Switch User Role"
              >
                {renderRoleIcon(activeRole)}
                <span className="hidden sm:inline">{activeRole}</span>
                <span className="sm:hidden">{getShortRoleLabel(activeRole)}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-80" />
              </button>

              {roleMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setRoleMenuOpen(false)}
                  />
                  <div className="absolute right-0 mt-2 w-72 rounded-2xl bg-white shadow-2xl border border-gray-100 py-2 text-gray-800 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                    <div className="px-3.5 py-2 border-b border-gray-100">
                      <p className="text-xs font-bold uppercase text-gray-400 tracking-wider">
                        Select Clinical Role
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Preview permission workflows
                      </p>
                    </div>

                    <div className="py-1">
                      {roles.map((item) => {
                        const Icon = item.icon;
                        const isSelected = activeRole === item.role;
                        return (
                          <button
                            key={item.role}
                            onClick={() => {
                              setActiveRole(item.role);
                              setRoleMenuOpen(false);
                            }}
                            className={`w-full text-left px-3.5 py-2.5 flex items-start gap-3 hover:bg-blue-50/70 transition ${
                              isSelected ? 'bg-blue-50/90 text-[#0078D4]' : 'text-gray-700'
                            }`}
                          >
                            <div
                              className={`p-1.5 rounded-lg mt-0.5 shrink-0 ${
                                item.role === 'Administrator'
                                  ? 'bg-amber-100 text-amber-800'
                                  : item.role === 'Inventory Coordinator'
                                  ? 'bg-blue-100 text-[#0078D4]'
                                  : 'bg-green-100 text-green-800'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-xs leading-none">
                                  {item.role}
                                </span>
                                {isSelected && <Check className="w-4 h-4 text-[#0078D4]" />}
                              </div>
                              <p className="text-[11px] text-gray-500 mt-1 leading-snug">
                                {item.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/15 border border-white/20 text-xs font-semibold text-white">
              {renderRoleIcon(activeRole)}
              <span className="hidden sm:inline">{activeRole}</span>
              <span className="sm:hidden">{getShortRoleLabel(activeRole)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Compact Quick-Nav Pill Strip */}
      {onNavigateView && (
        <div className="bg-[#0066B8] border-t border-white/10">
          <div className="max-w-6xl mx-auto px-4 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={onNavigateHome}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 shrink-0 transition ${
                currentView === 'home'
                  ? 'bg-white text-[#0078D4] shadow-2xs'
                  : 'bg-white/10 hover:bg-white/20 text-white'
              }`}
            >
              <Home className="w-3.5 h-3.5" />
              <span>Home</span>
            </button>

            {navPills.map((pill) => {
              const Icon = pill.icon;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => onNavigateView(pill.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 shrink-0 transition ${
                    pill.active
                      ? 'bg-white text-[#0078D4] shadow-2xs'
                      : 'bg-white/10 hover:bg-white/20 text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{pill.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </header>
  );
};
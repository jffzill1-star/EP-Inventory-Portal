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
  Menu,
  X,
  QrCode,
} from 'lucide-react';
import { useInventory } from '../../context/InventoryContext';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types/inventory';
import { PWAInstallButton } from './PWAInstallButton';
import { ShareAppQRModal } from './ShareAppQRModal';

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
  const [navMenuOpen, setNavMenuOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);

  const canPreviewRoles = assignedRole === 'Administrator';
  const canBrowseStorage =
    activeRole === 'Inventory Coordinator' || activeRole === 'Administrator';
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

  const navItems: {
    id: 'inventory' | 'browse' | 'map' | 'analytics' | 'admin';
    label: string;
    desc: string;
    icon: typeof ClipboardList;
    active: boolean;
  }[] = [
    {
      id: 'inventory',
      label: 'Master Inventory',
      desc: 'Search catalog, filters & pars',
      icon: ClipboardList,
      active: currentView === 'inventory' || currentView === 'inventory-unlocated',
    },
    ...(canBrowseStorage
      ? [
          {
            id: 'browse' as const,
            label: 'Browse Storage',
            desc: 'Area → Cart → Shelf hierarchy',
            icon: Boxes,
            active: currentView === 'browse',
          },
        ]
      : []),
    {
      id: 'map',
      label: 'Floor Map',
      desc: 'Department visual layout',
      icon: MapIcon,
      active: currentView === 'map',
    },
    {
      id: 'analytics',
      label: 'Analytics & Reports',
      desc: 'KPIs, huddle, burn & cost compare',
      icon: BarChart3,
      active: currentView === 'analytics',
    },
    ...(canAccessAdmin
      ? [
          {
            id: 'admin' as const,
            label: activeRole === 'Administrator' ? 'Administration' : 'Coordinator',
            desc: 'Uploads, flags, hierarchy & access',
            icon: Settings,
            active: currentView === 'admin',
          },
        ]
      : []),
  ];

  return (
    <>
      <header className="sticky top-0 z-40 bg-[#0078D4] text-white shadow-md">
        <div className="max-w-6xl mx-auto px-4 py-2.5 flex items-center justify-between gap-2">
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
              onClick={() => {
                setNavMenuOpen(false);
                onNavigateHome();
              }}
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

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />

            {canPreviewRoles ? (
              <div className="relative">
                <button
                  onClick={() => {
                    setNavMenuOpen(false);
                    setRoleMenuOpen(!roleMenuOpen);
                  }}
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

            {onNavigateView && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setRoleMenuOpen(false);
                    setNavMenuOpen((prev) => !prev);
                  }}
                  aria-expanded={navMenuOpen}
                  aria-label="Open navigation menu"
                  className="p-2 rounded-xl bg-white/15 hover:bg-white/25 active:bg-white/30 border border-white/20 text-white transition flex items-center justify-center"
                >
                  {navMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
                </button>

                {navMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setNavMenuOpen(false)}
                    />
                    <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-white shadow-2xl border border-gray-100 py-2 text-gray-800 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                      <div className="px-3.5 py-2 border-b border-gray-100">
                        <p className="text-[11px] font-bold uppercase text-gray-400 tracking-wider">
                          Portal Navigation
                        </p>
                      </div>

                      <div className="py-1">
                        <button
                          type="button"
                          onClick={() => {
                            setNavMenuOpen(false);
                            onNavigateHome();
                          }}
                          className={`w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-blue-50/70 transition ${
                            currentView === 'home'
                              ? 'bg-blue-50 text-[#0078D4] font-bold'
                              : 'text-gray-700'
                          }`}
                        >
                          <div className="p-1.5 rounded-lg bg-blue-50 text-[#0078D4] shrink-0">
                            <Home className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold leading-none">Home</div>
                            <div className="text-[11px] text-gray-500 mt-0.5">
                              Quick lookup &amp; scanners
                            </div>
                          </div>
                        </button>

                        {navItems.map((item) => {
                          const Icon = item.icon;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setNavMenuOpen(false);
                                onNavigateView(item.id);
                              }}
                              className={`w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-blue-50/70 transition ${
                                item.active
                                  ? 'bg-blue-50 text-[#0078D4] font-bold'
                                  : 'text-gray-700'
                              }`}
                            >
                              <div
                                className={`p-1.5 rounded-lg shrink-0 ${
                                  item.active
                                    ? 'bg-[#0078D4] text-white'
                                    : 'bg-gray-100 text-gray-600'
                                }`}
                              >
                                <Icon className="w-4 h-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-bold leading-none">{item.label}</div>
                                <div className="text-[11px] text-gray-500 mt-0.5 truncate">
                                  {item.desc}
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <div className="pt-1 mt-1 border-t border-gray-100">
                        <button
                          type="button"
                          onClick={() => {
                            setNavMenuOpen(false);
                            setQrModalOpen(true);
                          }}
                          className="w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-emerald-50/70 text-gray-700 transition"
                        >
                          <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700 shrink-0">
                            <QrCode className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold leading-none text-gray-900">
                              Share App QR
                            </div>
                            <div className="text-[11px] text-gray-500 mt-0.5 truncate">
                              Invite a new team member
                            </div>
                          </div>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <ShareAppQRModal isOpen={qrModalOpen} onClose={() => setQrModalOpen(false)} />
    </>
  );
};
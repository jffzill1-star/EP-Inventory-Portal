import React from 'react';
import { Clock, ShieldAlert, LogOut, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';

export const PendingApprovalView: React.FC = () => {
  const { user, logout } = useAuth();

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA] px-4 py-8 font-sans">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-md border border-gray-200 overflow-hidden">
        <div className="bg-[#0078D4] px-6 py-5 text-white text-center flex flex-col items-center">
          <img
            src="/logo.png"
            alt="EP Portal Logo"
            className="w-16 h-16 rounded-2xl object-cover border-2 border-white/25 shadow-md mb-2.5 bg-[#0B1A33]"
          />
          <h1 className="text-xl font-bold tracking-tight">EP Inventory Portal</h1>
          <p className="text-xs text-blue-100 mt-1">
            Clinical Supply &amp; Location Management
          </p>
        </div>

        <div className="p-6 space-y-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 mx-auto flex items-center justify-center">
            <Clock className="w-7 h-7" />
          </div>

          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-amber-100 text-amber-800">
              <ShieldAlert className="w-3 h-3" /> Pending Approval
            </span>
            <h2 className="text-lg font-extrabold text-gray-900">
              Account Awaiting Verification
            </h2>
            <p className="text-xs text-gray-600 leading-relaxed">
              Your registration has been received, but an <strong>Administrator</strong> must activate your clinical access before you can view inventory locations or preference cards.
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 text-left text-xs space-y-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
              Signed In As
            </div>
            <div className="font-bold text-gray-900">
              {user?.displayName || 'New Staff Member'}
            </div>
            <div className="text-gray-600 truncate">{user?.email}</div>
          </div>

          <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-100 text-[11px] text-blue-900 flex items-start gap-2 text-left">
            <CheckCircle2 className="w-4 h-4 text-[#0078D4] shrink-0 mt-0.5" />
            <span>
              <strong>No need to refresh:</strong> Let your EP Inventory Lead know you signed up. This screen will unlock automatically the moment your access is approved.
            </span>
          </div>

          <button
            type="button"
            onClick={logout}
            className="w-full py-2.5 px-4 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-bold flex items-center justify-center gap-2 transition"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out or Switch Account</span>
          </button>
        </div>
      </div>
    </div>
  );
};
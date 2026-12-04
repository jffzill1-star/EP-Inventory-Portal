import React, { useState } from 'react';
import { Eye, EyeOff, Mail, Lock, User, CheckCircle2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { isFirebaseConfigured } from '../../lib/firebase';

export const LoginView: React.FC = () => {
  const {
    loginWithGoogle,
    loginWithEmail,
    registerAccount,
    sendPasswordReset,
    signingIn,
    error,
    clearError,
  } = useAuth();

  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetSentMessage, setResetSentMessage] = useState<string | null>(null);

  const switchMode = (nextMode: 'signin' | 'register') => {
    setMode(nextMode);
    setResetSentMessage(null);
    clearError();
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetSentMessage(null);
    if (!email.trim() || !password) return;

    if (mode === 'register') {
      await registerAccount(fullName, email, password);
    } else {
      await loginWithEmail(email, password);
    }
  };

  const handleForgotPassword = async () => {
    setResetSentMessage(null);
    const sent = await sendPasswordReset(email);
    if (sent) {
      setResetSentMessage(
        `Password reset email sent to ${email.trim()}. Check your inbox (and spam folder).`
      );
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA] px-4 py-8 font-sans">
      <div className="max-w-md w-full bg-white rounded-2xl shadow-md border border-gray-200 overflow-hidden">
        {/* Header */}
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

        <div className="p-6 space-y-4">
          {!isFirebaseConfigured && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
              Firebase environment variables (<code>VITE_FIREBASE_API_KEY</code>,{' '}
              <code>VITE_FIREBASE_APP_ID</code>) are not configured yet.
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-[#DC2626] break-words">
              {error}
            </div>
          )}

          {resetSentMessage && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{resetSentMessage}</span>
            </div>
          )}

          {/* 1. Primary Option: Continue with Google */}
          <button
            onClick={loginWithGoogle}
            type="button"
            disabled={!isFirebaseConfigured || signingIn}
            className="w-full flex items-center justify-center gap-3 px-4 py-3 border border-gray-300 rounded-xl shadow-2xs bg-white text-gray-800 text-sm font-bold hover:bg-gray-50 disabled:opacity-50 transition"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
              />
            </svg>
            {signingIn ? 'Signing in...' : 'Continue with Google'}
          </button>

          {/* Divider */}
          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-gray-200" />
            <span className="shrink mx-3 text-[11px] font-semibold uppercase tracking-wider text-gray-400">
              or
            </span>
            <div className="flex-grow border-t border-gray-200" />
          </div>

          {/* 2. Secondary Option: Email & Password Form */}
          <form onSubmit={handleEmailSubmit} className="space-y-3">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-gray-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Jane Doe, RN"
                    className="w-full pl-9 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-gray-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@hospital.org"
                  className="w-full pl-9 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-gray-700">
                  Password
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    disabled={!isFirebaseConfigured || signingIn}
                    className="text-[11px] font-semibold text-[#0078D4] hover:underline disabled:opacity-50"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-3 pointer-events-none" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 6 characters' : 'Enter password'}
                  className="w-full pl-9 pr-10 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-600"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={!isFirebaseConfigured || signingIn}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-50 text-white text-sm font-bold shadow-xs transition"
            >
              {signingIn
                ? mode === 'register'
                  ? 'Creating Account...'
                  : 'Signing In...'
                : mode === 'register'
                ? 'Create Staff Account'
                : 'Sign In with Email'}
            </button>
          </form>

          {/* 3. Bottom Option: Toggle between Sign In and Create Account */}
          <div className="pt-2 border-t border-gray-100 text-center">
            {mode === 'signin' ? (
              <div className="space-y-1.5">
                <p className="text-xs text-gray-500">New staff member without a Google account?</p>
                <button
                  type="button"
                  onClick={() => switchMode('register')}
                  disabled={signingIn}
                  className="w-full py-2 px-4 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-bold text-[#0078D4] transition"
                >
                  Create Account
                </button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-xs text-gray-500">Already have a staff account?</p>
                <button
                  type="button"
                  onClick={() => switchMode('signin')}
                  disabled={signingIn}
                  className="w-full py-2 px-4 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-bold text-[#0078D4] transition"
                >
                  Back to Sign In
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
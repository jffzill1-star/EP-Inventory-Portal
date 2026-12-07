import React, { useState } from 'react';
import { X, QrCode, Copy, Check, Share2, Printer } from 'lucide-react';

interface ShareAppQRModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ShareAppQRModal: React.FC<ShareAppQRModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const appUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=280x280&margin=12&data=${encodeURIComponent(
    appUrl
  )}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(appUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'EP Inventory Portal',
          text: 'Sign in to the EP Inventory Portal:',
          url: appUrl,
        });
      } catch {
        // ignore share cancel
      }
    } else {
      handleCopy();
    }
  };

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=480,height=620');
    if (!win) return;
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>EP Inventory Portal — Sign-In QR</title>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; text-align: center; padding: 36px; color: #0f172a; }
            .card { border: 2px solid #cbd5e1; border-radius: 20px; padding: 28px; max-width: 340px; margin: 0 auto; }
            h1 { font-size: 20px; margin: 0 0 6px; color: #0078D4; }
            p { font-size: 13px; color: #475569; margin: 0 0 18px; }
            img { width: 240px; height: 240px; border-radius: 12px; border: 1px solid #e2e8f0; }
            .url { margin-top: 14px; font-family: monospace; font-size: 11px; color: #334155; word-break: break-all; }
          </style>
        </head>
        <body>
          <div class="card">
            <h1>EP Inventory Portal</h1>
            <p>Scan with your phone camera to open the login page and request staff access.</p>
            <img src="${qrImageUrl}" alt="EP Inventory Portal QR Code" />
            <div class="url">${appUrl}</div>
          </div>
          <script>window.onload = () => { window.print(); };</script>
        </body>
      </html>
    `);
    win.document.close();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-gray-100 overflow-hidden text-gray-800 animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-[#0078D4] text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5" />
            <div>
              <h2 className="text-sm font-bold leading-none">Share App Login QR</h2>
              <p className="text-[11px] text-blue-100 mt-1">
                Scan to open the portal login page
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR modal"
            className="p-1.5 rounded-full text-white/80 hover:text-white hover:bg-white/20 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 flex flex-col items-center text-center space-y-4">
          <div className="p-3 bg-white rounded-2xl border-2 border-blue-100 shadow-sm">
            <img
              src={qrImageUrl}
              alt="QR code to open EP Inventory Portal login"
              className="w-56 h-56 rounded-xl"
            />
          </div>

          <div className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-gray-200 font-mono text-[11px] text-gray-600 break-all">
            {appUrl}
          </div>

          <p className="text-xs text-gray-500 leading-relaxed">
            New team members will sign in and appear under{' '}
            <strong className="text-gray-700">Admin → Staff Access</strong> as{' '}
            <strong className="text-amber-700">Pending</strong> for one-tap approval.
          </p>

          <div className="grid grid-cols-3 gap-2 w-full pt-1">
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold flex items-center justify-center gap-1.5 transition"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleNativeShare}
              className="px-3 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] text-xs font-bold flex items-center justify-center gap-1.5 transition"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-2.5 rounded-xl bg-[#0078D4] hover:bg-[#106EBE] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ScanText,
  Camera,
  Upload,
  ArrowRight,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Pause,
  Play,
  Flashlight,
  RefreshCw,
  SwitchCamera,
  ExternalLink,
} from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { DecodeHintType, BarcodeFormat } from '@zxing/library';
import type { Worker } from 'tesseract.js';
import { useInventory } from '../../context/InventoryContext';
import type { Supply } from '../../types/inventory';
import {
  extractInfoFromOCR,
  normalizeCatalogBase,
  resolveScannedSupply,
  sanitizeRawBarcode,
  searchSupplies,
} from '../../utils/inventoryLogic';
import { QuickSearchBar } from '../common/QuickSearchBar';
import { useSmartCamera } from '../../hooks/useSmartCamera';

/**
 * Disabled and hidden by default per user preference; flip to true if embedded iframe
 * camera permissions ever become an issue in the future.
 */
const SHOW_IFRAME_OPEN_TAB_BANNER = false;

interface LabelScannerViewProps {
  onProductFound: (catalogNo: string) => void;
  onOpenBarcodeScanner: () => void;
  onCancel: () => void;
}

interface LabelApiData {
  catalogNo: string;
  alternateCodes: string[];
  productName: string;
  manufacturer: string;
  lot: string;
  exp: string;
}

const AUTO_SNAP_STORAGE_KEY = 'ep_portal_label_autosnap_v1';
const MAX_AUTO_CAPTURES_PER_SESSION = 10;
const AUTO_CAPTURE_COOLDOWN_MS = 2600;
const STEADY_TICKS_REQUIRED = 3; // ~480ms held steady

function normalizeForFuzzyCode(code: string): string {
  return normalizeCatalogBase(code)
    .toUpperCase()
    .replace(/[\s\-_]/g, '')
    .replace(/O/g, '0')
    .replace(/I/g, '1');
}

function analyzeThumbnailFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number
): { signature: Uint8Array; sharpness: number; meanLuma: number } {
  const img = ctx.getImageData(0, 0, w, h).data;
  let edgeSum = 0;
  let lumaSum = 0;
  let samples = 0;

  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const idx = (y * w + x) * 4;
      const l = 0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2];
      const idxR = idx + 4;
      const lR = 0.299 * img[idxR] + 0.587 * img[idxR + 1] + 0.114 * img[idxR + 2];
      const idxD = idx + w * 4;
      const lD = 0.299 * img[idxD] + 0.587 * img[idxD + 1] + 0.114 * img[idxD + 2];
      edgeSum += Math.abs(l - lR) + Math.abs(l - lD);
      lumaSum += l;
      samples += 1;
    }
  }

  const sig = new Uint8Array(64);
  const cellW = Math.floor(w / 8);
  const cellH = Math.floor(h / 8);
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const px = Math.min(w - 1, gx * cellW + Math.floor(cellW / 2));
      const py = Math.min(h - 1, gy * cellH + Math.floor(cellH / 2));
      const idx = (py * w + px) * 4;
      sig[gy * 8 + gx] = Math.round(0.299 * img[idx] + 0.587 * img[idx + 1] + 0.114 * img[idx + 2]);
    }
  }

  return {
    signature: sig,
    sharpness: samples > 0 ? edgeSum / samples : 0,
    meanLuma: samples > 0 ? lumaSum / samples : 0,
  };
}

function signatureDiff(a: Uint8Array | null, b: Uint8Array): number {
  if (!a || a.length !== b.length) return 999;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / a.length;
}

export const LabelScannerView: React.FC<LabelScannerViewProps> = ({
  onProductFound,
  onOpenBarcodeScanner,
  onCancel,
}) => {
  const { supplies } = useInventory();
  const suppliesRef = useRef(supplies);
  suppliesRef.current = supplies;

  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const zxingReaderRef = useRef<BrowserMultiFormatReader | null>(null);

  const isScanningRef = useRef(false);
  const hasAutoOpenedRef = useRef(false);
  const lastCaptureTimeRef = useRef(0);
  const lastScannedSigRef = useRef<Uint8Array | null>(null);
  const prevThumbSigRef = useRef<Uint8Array | null>(null);
  const steadyTickCountRef = useRef(0);
  const autoScanCountRef = useRef(0);

  const [autoScanActive, setAutoScanActive] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(AUTO_SNAP_STORAGE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [autoSnapPausedForCap, setAutoSnapPausedForCap] = useState(false);
  const [steadyProgress, setSteadyProgress] = useState(0);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [isReadingFrame, setIsReadingFrame] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Hold full label inside square frame...');

  const [extractedRef, setExtractedRef] = useState('');
  const [extractedName, setExtractedName] = useState('');
  const [extractedLot, setExtractedLot] = useState('');
  const [extractedExp, setExtractedExp] = useState('');
  const [matchedSupply, setMatchedSupply] = useState<Supply | null>(null);
  const [candidateMatches, setCandidateMatches] = useState<Supply[]>([]);
  const [noMatchHint, setNoMatchHint] = useState<string | null>(null);

  const {
    videoRef,
    cameraReady,
    cameraError,
    isInIframe,
    rearLenses,
    digitalZoomScale,
    torchSupported,
    torchOn,
    focusIndicator,
    lensSwitchNotice,
    switchToNextLens,
    toggleTorch,
    restartCamera,
    captureCroppedCanvas,
    viewfinderGestureProps,
  } = useSmartCamera({
    storageKey: 'ep_portal_label_lens_v1',
    initialZoom: 1.0,
    idealWidth: 1920,
    idealHeight: 1080,
  });

  useEffect(() => {
    return () => {
      if (workerRef.current) {
        workerRef.current.terminate().catch(() => {});
        workerRef.current = null;
      }
    };
  }, []);

  const toggleAutoRead = () => {
    setMatchedSupply(null);
    hasAutoOpenedRef.current = false;
    lastScannedSigRef.current = null;
    autoScanCountRef.current = 0;

    if (autoSnapPausedForCap) {
      setAutoSnapPausedForCap(false);
      setAutoScanActive(true);
      setStatusMessage('Hold full label inside square frame...');
      return;
    }

    setAutoScanActive((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_SNAP_STORAGE_KEY, String(next));
      } catch {
        // ignore
      }
      setStatusMessage(
        next ? 'Hold full label inside square frame...' : 'Auto-read paused — tap Capture Frame Now'
      );
      return next;
    });
  };

  const findCatalogMatches = useCallback(
    (params: {
      catalogNo?: string;
      alternateCodes?: string[];
      productName?: string;
      rawText?: string;
    }): { exactMatch: Supply | null; candidates: Supply[] } => {
      const allSupplies = suppliesRef.current;

      const codeList = [params.catalogNo, ...(params.alternateCodes || [])]
        .map((c) => (c || '').trim())
        .filter((c) => c.length >= 3);

      for (const code of codeList) {
        const udiMatch = resolveScannedSupply(allSupplies, code);
        if (udiMatch.supply) {
          return { exactMatch: udiMatch.supply, candidates: [udiMatch.supply] };
        }

        const base = normalizeCatalogBase(code).toLowerCase();
        const compact = base.replace(/[\s\-_]/g, '');
        const fuzzy = normalizeForFuzzyCode(code);

        const direct = allSupplies.find((s) => {
          const sCat = s.catalogNo.trim();
          const sBase = normalizeCatalogBase(sCat).toLowerCase();
          return (
            sCat.toLowerCase() === code.toLowerCase() ||
            sBase === base ||
            (compact.length >= 4 && sBase.replace(/[\s\-_]/g, '') === compact) ||
            (fuzzy.length >= 5 && normalizeForFuzzyCode(sCat) === fuzzy)
          );
        });

        if (direct) {
          return { exactMatch: direct, candidates: [direct] };
        }
      }

      if (params.rawText) {
        const tokens = params.rawText
          .toUpperCase()
          .split(/[^A-Z0-9\-_/]+/)
          .filter((t) => t.length >= 4 && t.length <= 24);

        for (const tok of tokens) {
          const baseTok = normalizeCatalogBase(tok).toLowerCase();
          const fuzzyTok = normalizeForFuzzyCode(tok);
          const found = allSupplies.find(
            (s) =>
              s.catalogNo.toLowerCase() === tok.toLowerCase() ||
              normalizeCatalogBase(s.catalogNo).toLowerCase() === baseTok ||
              (fuzzyTok.length >= 5 && normalizeForFuzzyCode(s.catalogNo) === fuzzyTok)
          );
          if (found) {
            return { exactMatch: found, candidates: [found] };
          }
        }
      }

      const candidateMap = new Map<string, Supply>();
      for (const code of codeList) {
        for (const hit of searchSupplies(allSupplies, code).slice(0, 6)) {
          candidateMap.set(hit.catalogNo, hit);
        }
      }
      if (params.productName && params.productName.trim().length >= 4) {
        const nameHits = searchSupplies(allSupplies, params.productName.trim()).slice(0, 6);
        if (nameHits.length === 1 && candidateMap.size === 0) {
          return { exactMatch: nameHits[0], candidates: [nameHits[0]] };
        }
        for (const hit of nameHits) {
          candidateMap.set(hit.catalogNo, hit);
        }
      }

      return {
        exactMatch: null,
        candidates: Array.from(candidateMap.values()).slice(0, 6),
      };
    },
    []
  );

  const confirmAndAutoOpenMatch = useCallback(
    (supply: Supply) => {
      if (hasAutoOpenedRef.current) return;
      hasAutoOpenedRef.current = true;
      navigator.vibrate?.(50);
      setMatchedSupply(supply);
      setCandidateMatches([]);
      setNoMatchHint(null);
      setExtractedRef(supply.catalogNo);
      setExtractedName(supply.description);
      setStatusMessage(`Matched Catalog Item: ${supply.catalogNo}`);

      window.setTimeout(() => {
        onProductFound(supply.catalogNo);
      }, 320);
    },
    [onProductFound]
  );

  const tryInstantBarcodeOnCanvas = useCallback(
    async (canvas: HTMLCanvasElement): Promise<string | null> => {
      if ('BarcodeDetector' in window && window.BarcodeDetector) {
        try {
          const detector = new window.BarcodeDetector({
            formats: [
              'code_128',
              'code_39',
              'ean_13',
              'ean_8',
              'upc_a',
              'upc_e',
              'data_matrix',
              'qr_code',
            ],
          });
          const detected = await detector.detect(canvas);
          if (detected.length > 0 && detected[0].rawValue) {
            return detected[0].rawValue;
          }
        } catch {
          // Fall through to ZXing check
        }
      }

      try {
        if (!zxingReaderRef.current) {
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [
            BarcodeFormat.CODE_128,
            BarcodeFormat.DATA_MATRIX,
            BarcodeFormat.CODE_39,
            BarcodeFormat.EAN_13,
            BarcodeFormat.UPC_A,
            BarcodeFormat.QR_CODE,
          ]);
          zxingReaderRef.current = new BrowserMultiFormatReader(hints);
        }
        const res = zxingReaderRef.current.decodeFromCanvas(canvas);
        const text = res?.getText?.();
        if (text) return text;
      } catch {
        // No barcode visible in this label frame — continue to AI / OCR reader
      }

      return null;
    },
    []
  );

  const runLocalOcrFallback = useCallback(async (canvas: HTMLCanvasElement): Promise<string> => {
    if (!workerRef.current) {
      setStatusMessage('Loading offline text reader...');
      const { createWorker } = await import('tesseract.js');
      workerRef.current = await createWorker('eng');
    }

    const ocrCanvas = document.createElement('canvas');
    const scale = Math.min(1, 800 / Math.max(canvas.width, canvas.height));
    const w = Math.max(64, Math.round(canvas.width * scale));
    const h = Math.max(64, Math.round(canvas.height * scale));
    ocrCanvas.width = w;
    ocrCanvas.height = h;

    const ctx = ocrCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';
    ctx.drawImage(canvas, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const contrast = 1.45;
    const intercept = 128 * (1 - contrast);
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const boosted = Math.min(255, Math.max(0, gray * contrast + intercept));
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);

    const {
      data: { text },
    } = await workerRef.current.recognize(ocrCanvas);
    return (text || '').trim();
  }, []);

  const processCapturedCanvas = useCallback(
    async (canvas: HTMLCanvasElement, sourceSig: Uint8Array | null, isAutoTrigger: boolean) => {
      if (isScanningRef.current || hasAutoOpenedRef.current) return;

      isScanningRef.current = true;
      lastCaptureTimeRef.current = Date.now();
      if (sourceSig) lastScannedSigRef.current = sourceSig;
      if (isAutoTrigger) {
        autoScanCountRef.current += 1;
        if (autoScanCountRef.current >= MAX_AUTO_CAPTURES_PER_SESSION) {
          setAutoSnapPausedForCap(true);
        }
      }

      setIsReadingFrame(true);
      setNoMatchHint(null);
      setShutterFlash(true);
      window.setTimeout(() => setShutterFlash(false), 160);

      try {
        // Tier 0: Instant zero-cost barcode check
        setStatusMessage('Reading label...');
        const barcodeRaw = await tryInstantBarcodeOnCanvas(canvas);
        if (barcodeRaw) {
          const cleanBarcode = sanitizeRawBarcode(barcodeRaw);
          if (cleanBarcode) {
            const resolved = resolveScannedSupply(suppliesRef.current, cleanBarcode);
            if (resolved.supply) {
              confirmAndAutoOpenMatch(resolved.supply);
              return;
            }
          }
        }

        // Tier 1: Fast free-tier server AI reader (/api/scan-label)
        let usedFallbackOcr = false;
        let aiData: LabelApiData | null = null;

        if (navigator.onLine) {
          try {
            const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.82);
            const res = await fetch('/api/scan-label', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                imageBase64: jpegDataUrl,
                mimeType: 'image/jpeg',
              }),
            });

            if (res.ok) {
              const json = (await res.json()) as {
                ok?: boolean;
                fallbackToLocalOcr?: boolean;
                data?: LabelApiData;
              };
              if (json.ok && json.data) {
                aiData = json.data;
              } else if (json.fallbackToLocalOcr) {
                usedFallbackOcr = true;
              }
            } else {
              usedFallbackOcr = true;
            }
          } catch {
            usedFallbackOcr = true;
          }
        } else {
          usedFallbackOcr = true;
        }

        if (aiData) {
          if (aiData.catalogNo) setExtractedRef(aiData.catalogNo);
          if (aiData.productName) setExtractedName(aiData.productName);
          if (aiData.lot) setExtractedLot(aiData.lot);
          if (aiData.exp) setExtractedExp(aiData.exp);

          const { exactMatch, candidates } = findCatalogMatches({
            catalogNo: aiData.catalogNo,
            alternateCodes: aiData.alternateCodes,
            productName: aiData.productName,
          });

          if (exactMatch) {
            confirmAndAutoOpenMatch(exactMatch);
            return;
          }

          if (candidates.length > 0) {
            setCandidateMatches(candidates);
            setStatusMessage('Tap the matching item below');
            return;
          }

          if (aiData.catalogNo || aiData.productName) {
            setCandidateMatches([]);
            setNoMatchHint(
              `Captured "${aiData.catalogNo || aiData.productName}" — verify or edit below.`
            );
            setStatusMessage(
              aiData.catalogNo
                ? `Captured REF: ${aiData.catalogNo} (verify below)`
                : 'Label read — verify below'
            );
            return;
          }

          setStatusMessage('Hold full label inside square frame...');
          return;
        }

        // Tier 2: Offline / quota fallback to local Tesseract OCR
        if (usedFallbackOcr) {
          setStatusMessage('Reading label offline...');
          const rawOcr = await runLocalOcrFallback(canvas);
          if (rawOcr) {
            const parsed = extractInfoFromOCR(rawOcr);
            if (parsed.catalogNo) setExtractedRef(parsed.catalogNo);
            if (parsed.suggestedName) setExtractedName(parsed.suggestedName);
            if (parsed.lot) setExtractedLot(parsed.lot);

            const { exactMatch, candidates } = findCatalogMatches({
              catalogNo: parsed.catalogNo,
              productName: parsed.suggestedName,
              rawText: rawOcr,
            });

            if (exactMatch) {
              confirmAndAutoOpenMatch(exactMatch);
              return;
            }

            if (candidates.length > 0) {
              setCandidateMatches(candidates);
              setStatusMessage('Tap the matching item below');
              return;
            }

            if (parsed.catalogNo) {
              setNoMatchHint(`Captured REF "${parsed.catalogNo}" — verify or edit below.`);
              setStatusMessage(`Captured REF: ${parsed.catalogNo} (verify below)`);
              return;
            }
          }
          setStatusMessage('Hold full label inside square frame...');
        }
      } catch (err) {
        console.warn('Label capture error:', err);
        setStatusMessage('Tap Capture Frame Now to retry');
      } finally {
        isScanningRef.current = false;
        setIsReadingFrame(false);
        setSteadyProgress(0);
        steadyTickCountRef.current = 0;
      }
    },
    [confirmAndAutoOpenMatch, findCatalogMatches, runLocalOcrFallback, tryInstantBarcodeOnCanvas]
  );

  const captureAndReadFrame = useCallback(() => {
    const canvas = captureCanvasRef.current;
    if (!canvas || !cameraReady || isScanningRef.current) return;
    const captured = captureCroppedCanvas(canvas, 0.88, 0.78, 900);
    if (!captured) return;
    setAutoSnapPausedForCap(false);
    void processCapturedCanvas(canvas, prevThumbSigRef.current, false);
  }, [cameraReady, captureCroppedCanvas, processCapturedCanvas]);

  // Steady-hold auto-snap monitor (quota-safe: checks sharpness, stillness, duplicate frame, cooldown)
  useEffect(() => {
    if (
      !cameraReady ||
      cameraError ||
      !autoScanActive ||
      autoSnapPausedForCap ||
      matchedSupply
    ) {
      setSteadyProgress(0);
      steadyTickCountRef.current = 0;
      return;
    }

    const timer = window.setInterval(() => {
      if (isScanningRef.current || hasAutoOpenedRef.current) return;
      if (Date.now() - lastCaptureTimeRef.current < AUTO_CAPTURE_COOLDOWN_MS) {
        setSteadyProgress(0);
        steadyTickCountRef.current = 0;
        return;
      }

      const thumbCanvas = thumbCanvasRef.current;
      const captureCanvas = captureCanvasRef.current;
      if (!thumbCanvas || !captureCanvas) return;

      const drawn = captureCroppedCanvas(thumbCanvas, 0.84, 0.72, 160);
      if (!drawn) return;

      const ctx = thumbCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      const { signature, sharpness, meanLuma } = analyzeThumbnailFrame(
        ctx,
        drawn.width,
        drawn.height
      );

      if (meanLuma < 28 || sharpness < 10.5) {
        prevThumbSigRef.current = signature;
        steadyTickCountRef.current = 0;
        setSteadyProgress(0);
        return;
      }

      if (lastScannedSigRef.current && signatureDiff(lastScannedSigRef.current, signature) < 11) {
        prevThumbSigRef.current = signature;
        steadyTickCountRef.current = 0;
        setSteadyProgress(0);
        return;
      }

      const frameDelta = signatureDiff(prevThumbSigRef.current, signature);
      prevThumbSigRef.current = signature;

      if (frameDelta < 9.5) {
        steadyTickCountRef.current += 1;
        const pct = Math.min(
          100,
          Math.round((steadyTickCountRef.current / STEADY_TICKS_REQUIRED) * 100)
        );
        setSteadyProgress(pct);
        if (steadyTickCountRef.current === 1) {
          setStatusMessage('Hold steady...');
        }

        if (steadyTickCountRef.current >= STEADY_TICKS_REQUIRED) {
          const captured = captureCroppedCanvas(captureCanvas, 0.88, 0.78, 900);
          if (captured) {
            void processCapturedCanvas(captureCanvas, signature, true);
          }
        }
      } else {
        steadyTickCountRef.current = 0;
        setSteadyProgress(0);
        setStatusMessage('Hold full label inside square frame...');
      }
    }, 160);

    return () => window.clearInterval(timer);
  }, [
    autoScanActive,
    autoSnapPausedForCap,
    cameraError,
    cameraReady,
    captureCroppedCanvas,
    matchedSupply,
    processCapturedCanvas,
  ]);

  const handleImageFileFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !captureCanvasRef.current) return;

    const imgUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Invalid image'));
        img.src = imgUrl;
      });

      const canvas = captureCanvasRef.current;
      const scale = Math.min(1, 900 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      canvas.width = Math.max(64, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(64, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        await processCapturedCanvas(canvas, null, false);
      }
    } catch {
      setStatusMessage('Unable to read text from uploaded image.');
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  };

  const handleLookup = (e?: React.FormEvent) => {
    e?.preventDefault();
    const target = (matchedSupply?.catalogNo || extractedRef).trim();
    if (!target) return;

    const { exactMatch, candidates } = findCatalogMatches({
      catalogNo: target,
      productName: extractedName,
    });
    if (exactMatch) {
      onProductFound(exactMatch.catalogNo);
      return;
    }
    if (candidates.length === 1) {
      onProductFound(candidates[0].catalogNo);
      return;
    }
    if (candidates.length > 1) {
      setCandidateMatches(candidates);
      return;
    }
    onProductFound(target);
  };

  return (
    <div className="max-w-2xl mx-auto px-4 pt-3 pb-6 space-y-4">
      <QuickSearchBar
        onSelectProduct={onProductFound}
        onOpenBarcodeScanner={onOpenBarcodeScanner}
        activeMode="label"
      />

      {/* Classic View Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <ScanText className="w-5 h-5 text-indigo-600" />
            Capture Label
          </h1>
          <p className="text-xs text-gray-500">
            Frame the whole label inside the square box — captures REF &amp; name automatically
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200"
        >
          Cancel
        </button>
      </div>

      {/* Live Camera Viewport Card (Classic layout + taller portrait window + pinch-to-zoom) */}
      <div className="bg-white rounded-3xl overflow-hidden border border-gray-200/90 shadow-md">
        <div
          {...viewfinderGestureProps}
          className="relative bg-black aspect-[3/4] sm:aspect-[4/3] min-h-[380px] sm:min-h-[420px] w-full overflow-hidden select-none touch-none cursor-pointer"
          title="Tap to focus or pinch with two fingers to zoom"
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            style={
              digitalZoomScale > 1.01
                ? { transform: `scale(${digitalZoomScale})`, transformOrigin: 'center center' }
                : undefined
            }
            className={`w-full h-full object-cover transition-opacity duration-200 ${
              cameraReady && !cameraError ? 'opacity-100' : 'opacity-0'
            }`}
          />

          <canvas ref={captureCanvasRef} className="hidden" />
          <canvas ref={thumbCanvasRef} className="hidden" />

          {shutterFlash && (
            <div className="absolute inset-0 bg-white/40 pointer-events-none z-30 transition-opacity" />
          )}

          {focusIndicator && (
            <div
              key={focusIndicator.id}
              style={{ left: `${focusIndicator.xPct}%`, top: `${focusIndicator.yPct}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 rounded-2xl border-2 border-emerald-400 shadow-[0_0_18px_rgba(52,211,153,0.7)] pointer-events-none animate-ping z-20"
            />
          )}

          {cameraReady && !cameraError && (
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center pt-6 pb-2">
              <div
                className={`w-[88%] h-[78%] rounded-2xl border-2 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] relative flex flex-col justify-between p-2.5 transition-colors duration-150 ${
                  matchedSupply
                    ? 'border-emerald-400'
                    : steadyProgress > 0
                    ? 'border-emerald-400/90'
                    : 'border-indigo-400/90'
                }`}
              >
                <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-white rounded-tl-xl" />
                <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-white rounded-tr-xl" />
                <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-white rounded-bl-xl" />
                <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-white rounded-br-xl" />

                <div className="self-center flex flex-col items-center gap-1.5">
                  <span className="bg-black/60 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full backdrop-blur-xs">
                    {matchedSupply
                      ? `Locked: ${matchedSupply.catalogNo}`
                      : 'Fit entire label inside frame'}
                  </span>
                  {steadyProgress > 0 && !isReadingFrame && !matchedSupply && (
                    <div className="w-28 h-1 bg-black/50 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${steadyProgress}%` }}
                        className="h-full bg-emerald-400 transition-all duration-150 rounded-full"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Classic Top Status Pill + Compact Round Lens & Flashlight Buttons */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20"
          >
            <span className="px-3 py-1 rounded-full bg-black/75 text-white text-[11px] font-semibold backdrop-blur-xs flex items-center gap-1.5 truncate">
              {isReadingFrame ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400 shrink-0" />
              ) : matchedSupply ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Camera className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              )}
              <span className="truncate">{statusMessage}</span>
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {rearLenses.length > 1 && (
                <button
                  type="button"
                  onClick={switchToNextLens}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90 backdrop-blur-xs transition"
                  title="Switch Camera Lens"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full backdrop-blur-xs transition ${
                    torchOn
                      ? 'bg-amber-400 text-gray-900'
                      : 'bg-black/70 text-white hover:bg-black/90'
                  }`}
                  title="Toggle Flashlight"
                >
                  <Flashlight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {lensSwitchNotice && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1 rounded-full bg-indigo-600/90 text-white text-[11px] font-bold shadow-md backdrop-blur-xs pointer-events-none">
              {lensSwitchNotice}
            </div>
          )}
        </div>

        {/* Classic Compact Action Bar BELOW the Viewfinder */}
        <div className="px-4 py-3 bg-slate-900 flex items-center justify-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={toggleAutoRead}
            className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1.5 border border-slate-700"
          >
            {autoScanActive && !autoSnapPausedForCap ? (
              <>
                <Pause className="w-3.5 h-3.5 text-amber-400" />
                <span>Pause Auto-Read</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-400" />
                <span>Resume Capture</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!cameraReady || isReadingFrame}
            onClick={captureAndReadFrame}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-md flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isReadingFrame ? 'animate-spin' : ''}`} />
            <span>Capture Frame Now</span>
          </button>

          <input
            type="file"
            ref={fileInputRef}
            onChange={handleImageFileFallback}
            accept="image/*"
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 border border-white/15"
            title="Fallback: upload saved photo"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Photo</span>
          </button>
        </div>

        {cameraError && (
          <div className="p-3.5 bg-amber-50 border-b border-amber-200 text-amber-900 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p>{cameraError}</p>
              <button
                type="button"
                onClick={restartCamera}
                className="mt-1.5 text-indigo-700 font-bold underline"
              >
                Retry Camera Access
              </button>
            </div>
          </div>
        )}

        {/* Extracted & Matched Result Box */}
        <form onSubmit={handleLookup} className="p-5 space-y-3.5">
          {matchedSupply && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Catalog Match Found</span>
                </div>
                <div className="font-mono text-sm font-black text-gray-900 mt-0.5">
                  {matchedSupply.catalogNo}
                </div>
                <div className="text-xs text-gray-700 truncate">{matchedSupply.description}</div>
              </div>

              <button
                type="button"
                onClick={() => onProductFound(matchedSupply.catalogNo)}
                className="min-h-[44px] px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-xs shrink-0 flex items-center gap-1.5"
              >
                <span>Open Item</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {!matchedSupply && candidateMatches.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-gray-700">
                Matching Items ({candidateMatches.length}) — tap to open:
              </p>
              <div className="divide-y divide-gray-100 rounded-xl border border-indigo-200 overflow-hidden bg-white">
                {candidateMatches.map((item) => (
                  <button
                    key={item.catalogNo}
                    type="button"
                    onClick={() => onProductFound(item.catalogNo)}
                    className="w-full min-h-[52px] px-3.5 py-2.5 text-left hover:bg-indigo-50 transition flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-xs text-[#0078D4]">
                        {item.catalogNo}
                      </div>
                      <div className="text-xs text-gray-800 truncate">{item.description}</div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-indigo-600 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {noMatchHint && (
            <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-900">
              {noMatchHint}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Captured REF / Catalog #
              </label>
              <input
                type="text"
                value={extractedRef}
                onChange={(e) => {
                  setExtractedRef(e.target.value);
                  setMatchedSupply(null);
                }}
                placeholder="e.g. AFR-00001"
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm font-mono font-bold text-indigo-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Captured Product Name
              </label>
              <input
                type="text"
                value={extractedName}
                onChange={(e) => setExtractedName(e.target.value)}
                placeholder="e.g. Sphere-9 Catheter"
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {(extractedLot || extractedExp) && (
            <div className="flex items-center gap-4 text-xs text-gray-500 flex-wrap">
              {extractedLot && (
                <span>
                  <span className="font-semibold text-gray-700">Lot Number:</span> {extractedLot}
                </span>
              )}
              {extractedExp && (
                <span>
                  <span className="font-semibold text-gray-700">Exp:</span> {extractedExp}
                </span>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={!extractedRef.trim() && !extractedName.trim() && !matchedSupply}
            className="w-full min-h-[48px] py-3 bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition flex items-center justify-center gap-2"
          >
            <span>Lookup Storage Location</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* Disabled & hidden by default via SHOW_IFRAME_OPEN_TAB_BANNER; kept intact for future use */}
      {SHOW_IFRAME_OPEN_TAB_BANNER && (isInIframe || cameraError) && (
        <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-between gap-3 text-xs">
          <p className="text-blue-900 font-medium">
            Embedded preview frames often block camera permissions. Open in a full tab for live
            scanning.
          </p>
          <a
            href={window.location.href}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 min-h-[44px] px-3.5 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-xl flex items-center gap-1 shadow-xs"
          >
            <span>Open Tab</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}
    </div>
  );
};
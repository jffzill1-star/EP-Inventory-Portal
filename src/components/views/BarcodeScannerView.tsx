import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Camera,
  Barcode,
  ArrowRight,
  Sparkles,
  CheckCircle2,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
  Link2,
  Search,
  Calendar,
  Hash,
  ZoomIn,
  Flashlight,
  SwitchCamera,
  Focus,
  Loader2,
  PlusCircle,
} from 'lucide-react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { DecodeHintType, BarcodeFormat } from '@zxing/library';
import { useInventory } from '../../context/InventoryContext';
import {
  resolveScannedSupply,
  sanitizeRawBarcode,
  searchSupplies,
  toCore12Digits,
  guessDepartment,
} from '../../utils/inventoryLogic';
import { QuickSearchBar } from '../common/QuickSearchBar';
import { useSmartCamera } from '../../hooks/useSmartCamera';

interface BarcodeScannerViewProps {
  onBarcodeDetected: (catalogNo: string) => void;
  onOpenLabelScanner: () => void;
  onCancel: () => void;
}

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorInstance {
  detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorInstance;
  }
}

async function lookupGtinInFdaGudid(gtin: string): Promise<{
  catalogNo?: string;
  versionModelNumber?: string;
  brandName?: string;
  companyName?: string;
  packageDIs?: string[];
} | null> {
  const gtin14 = gtin.replace(/\D/g, '').padStart(14, '0');

  try {
    const proxyRes = await fetch(`/api/udi-lookup/${gtin14}`);
    if (proxyRes.ok) {
      const data = await proxyRes.json();
      if (data && data.found) {
        return data;
      }
    }
  } catch {
    // Fall through to direct browser fetch
  }

  try {
    const directRes = await fetch(
      `https://accessgudid.nlm.nih.gov/api/v3/devices/lookup.json?di=${encodeURIComponent(gtin14)}`,
      { headers: { Accept: 'application/json' } }
    );
    if (!directRes.ok) return null;
    const raw = await directRes.json();
    const device = raw?.gudid?.device;
    if (!device) return null;

    const packageDIs: string[] = [];
    const idList = device?.identifiers?.identifier;
    if (Array.isArray(idList)) {
      idList.forEach((entry: { deviceId?: string }) => {
        if (entry?.deviceId) packageDIs.push(entry.deviceId.trim());
      });
    }

    return {
      catalogNo: (device.catalogNumber || device.versionModelNumber || '').trim() || undefined,
      versionModelNumber: (device.versionModelNumber || '').trim() || undefined,
      brandName: (device.brandName || '').trim() || undefined,
      companyName: (device.companyName || '').trim() || undefined,
      packageDIs,
    };
  } catch {
    return null;
  }
}

export const BarcodeScannerView: React.FC<BarcodeScannerViewProps> = ({
  onBarcodeDetected,
  onOpenLabelScanner,
  onCancel,
}) => {
  const { supplies, updateSupply, addSupply, logFailedScan } = useInventory();
  const suppliesRef = useRef(supplies);
  suppliesRef.current = supplies;

  const pauseProcessingRef = useRef(false);

  const [manualInput, setManualInput] = useState('');
  const [isResolvingGudid, setIsResolvingGudid] = useState(false);

  const [unmappedScan, setUnmappedScan] = useState<{
    raw: string;
    gtin?: string;
    expirationDate?: string;
    lotNumber?: string;
    detectedManufacturer?: string;
    gudidCatalogNo?: string;
    gudidBrand?: string;
    normalized: string;
  } | null>(null);
  const [linkSearchQuery, setLinkSearchQuery] = useState('');
  const [scanningStatus, setScanningStatus] = useState<string>(
    'Point camera at barcode — pinch or tap zoom anytime'
  );

  const [showManualAddForm, setShowManualAddForm] = useState(false);
  const [newCatNo, setNewCatNo] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newMfg, setNewMfg] = useState('');
  const [newQty, setNewQty] = useState('0');

  const {
    videoRef,
    cameraReady,
    cameraError,
    isInIframe,
    rearLenses,
    activeLens,
    activeLensIndex,
    zoom,
    zoomMin,
    zoomMax,
    zoomPresets,
    digitalZoomScale,
    torchSupported,
    torchOn,
    focusIndicator,
    lensSwitchNotice,
    setZoom,
    switchToNextLens,
    toggleTorch,
    triggerFocus,
    restartCamera,
    viewfinderGestureProps,
  } = useSmartCamera({
    storageKey: 'ep_portal_barcode_lens_v1',
    initialZoom: 1.8,
    idealWidth: 1920,
    idealHeight: 1080,
  });

  const linkableCandidates = useMemo(() => {
    if (linkSearchQuery.trim()) {
      return searchSupplies(supplies, linkSearchQuery).slice(0, 50);
    }

    if (!unmappedScan) return [];

    const core12 = unmappedScan.gtin ? toCore12Digits(unmappedScan.gtin) : '';
    const companyPrefix = core12.length >= 7 ? core12.slice(0, 7) : '';

    const mfgFirstWord = (unmappedScan.detectedManufacturer || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)[0];

    const matched = supplies.filter((s) => {
      if (companyPrefix && s.productId) {
        const tokens = s.productId.split(/[,;|/\s]+/);
        for (const tok of tokens) {
          const d = tok.replace(/\D/g, '');
          if (d.length >= 11 && toCore12Digits(d).slice(0, 7) === companyPrefix) {
            return true;
          }
        }
      }

      if (mfgFirstWord && mfgFirstWord.length >= 3) {
        const sMfg = (s.manufacturer || '').toLowerCase();
        const sDesc = s.description.toLowerCase();
        if (sMfg.includes(mfgFirstWord) || sDesc.includes(mfgFirstWord)) {
          return true;
        }
      }

      return false;
    });

    return matched.sort((a, b) =>
      a.catalogNo.localeCompare(b.catalogNo, undefined, { numeric: true, sensitivity: 'base' })
    );
  }, [supplies, linkSearchQuery, unmappedScan]);

  const appendGtinToSupply = useCallback(
    (catalogNo: string, newGtin: string) => {
      const target = suppliesRef.current.find(
        (s) => s.catalogNo.toLowerCase() === catalogNo.toLowerCase()
      );
      const existingIds = target?.productId
        ? target.productId
            .split(/[,;|]+/)
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
      if (!existingIds.includes(newGtin)) {
        existingIds.push(newGtin);
        updateSupply(catalogNo, { productId: existingIds.join(', ') });
      }
    },
    [updateSupply]
  );

  const openManualAddWithScan = useCallback(
    (scan: {
      gtin?: string;
      gudidCatalogNo?: string;
      gudidBrand?: string;
      detectedManufacturer?: string;
      normalized: string;
    }) => {
      setNewCatNo(scan.gudidCatalogNo || scan.normalized || '');
      setNewDesc(scan.gudidBrand || scan.gudidCatalogNo || '');
      setNewMfg(scan.detectedManufacturer || '');
      setNewQty('0');
      setShowManualAddForm(true);
    },
    []
  );

  const processScannedCode = useCallback(
    async (rawCode: string) => {
      const cleanRaw = sanitizeRawBarcode(rawCode);
      if (!cleanRaw) return;

      pauseProcessingRef.current = true;
      setShowManualAddForm(false);

      const resolved = resolveScannedSupply(suppliesRef.current, cleanRaw);
      if (resolved.supply) {
        navigator.vibrate?.(45);
        setScanningStatus(
          resolved.extractedGtin
            ? `Matched ${resolved.supply.catalogNo}`
            : `Matched: ${resolved.supply.catalogNo}`
        );
        onBarcodeDetected(resolved.supply.catalogNo);
        return;
      }

      if (resolved.extractedGtin) {
        setIsResolvingGudid(true);
        setScanningStatus(`Checking FDA database for ${resolved.extractedGtin}...`);

        const gudidInfo = await lookupGtinInFdaGudid(resolved.extractedGtin);
        setIsResolvingGudid(false);

        if (gudidInfo) {
          const candidateCodes = [
            gudidInfo.catalogNo,
            gudidInfo.versionModelNumber,
            ...(gudidInfo.packageDIs || []),
          ].filter(Boolean) as string[];

          for (const code of candidateCodes) {
            const matchByGudid = resolveScannedSupply(suppliesRef.current, code);
            if (matchByGudid.supply) {
              navigator.vibrate?.(45);
              appendGtinToSupply(matchByGudid.supply.catalogNo, resolved.extractedGtin);
              setScanningStatus(`Matched: ${matchByGudid.supply.catalogNo}`);
              onBarcodeDetected(matchByGudid.supply.catalogNo);
              return;
            }
          }

          if (gudidInfo.catalogNo) {
            const fuzzyHits = searchSupplies(suppliesRef.current, gudidInfo.catalogNo);
            if (fuzzyHits.length === 1) {
              navigator.vibrate?.(45);
              appendGtinToSupply(fuzzyHits[0].catalogNo, resolved.extractedGtin);
              setScanningStatus(`Matched: ${fuzzyHits[0].catalogNo}`);
              onBarcodeDetected(fuzzyHits[0].catalogNo);
              return;
            }
          }

          if (gudidInfo.catalogNo || gudidInfo.brandName) {
            setLinkSearchQuery(gudidInfo.catalogNo || gudidInfo.brandName || '');
          }

          logFailedScan(cleanRaw, resolved.extractedGtin);

          setUnmappedScan({
            raw: cleanRaw,
            gtin: resolved.extractedGtin,
            expirationDate: resolved.expirationDate,
            lotNumber: resolved.lotNumber,
            detectedManufacturer: gudidInfo.companyName || resolved.detectedManufacturer,
            gudidCatalogNo: gudidInfo.catalogNo,
            gudidBrand: gudidInfo.brandName,
            normalized: gudidInfo.catalogNo || resolved.normalizedCode,
          });
          setScanningStatus(
            gudidInfo.catalogNo
              ? `Found Catalog #: ${gudidInfo.catalogNo} (Not in Inventory)`
              : `Decoded Barcode: ${resolved.extractedGtin}`
          );
          return;
        }
      }

      logFailedScan(cleanRaw, resolved.extractedGtin);

      setUnmappedScan({
        raw: cleanRaw,
        gtin: resolved.extractedGtin,
        expirationDate: resolved.expirationDate,
        lotNumber: resolved.lotNumber,
        detectedManufacturer: resolved.detectedManufacturer,
        normalized: resolved.normalizedCode,
      });
      setScanningStatus(
        resolved.extractedGtin
          ? `Decoded GTIN: ${resolved.extractedGtin}`
          : `Read Barcode: ${resolved.normalizedCode}`
      );
    },
    [onBarcodeDetected, appendGtinToSupply, logFailedScan]
  );

  // Attach native BarcodeDetector (or ZXing fallback) whenever the live camera stream is ready or switches lenses
  useEffect(() => {
    if (!cameraReady || cameraError || !videoRef.current) return;

    let isCancelled = false;
    let detectorInterval: number | null = null;
    let zxingControls: { stop: () => void } | null = null;
    const videoEl = videoRef.current;

    const startDecoder = async () => {
      let usingNativeDetector = false;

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

          usingNativeDetector = true;
          detectorInterval = window.setInterval(async () => {
            if (
              pauseProcessingRef.current ||
              isCancelled ||
              !videoRef.current ||
              videoRef.current.readyState < 2
            ) {
              return;
            }
            try {
              const barcodes = await detector.detect(videoRef.current);
              if (barcodes.length > 0 && barcodes[0].rawValue) {
                void processScannedCode(barcodes[0].rawValue);
              }
            } catch {
              // Ignore single-frame decode errors
            }
          }, 140);
        } catch {
          usingNativeDetector = false;
        }
      }

      if (!usingNativeDetector && !isCancelled) {
        try {
          const hints = new Map();
          hints.set(DecodeHintType.POSSIBLE_FORMATS, [
            BarcodeFormat.CODE_128,
            BarcodeFormat.DATA_MATRIX,
            BarcodeFormat.CODE_39,
            BarcodeFormat.EAN_13,
            BarcodeFormat.UPC_A,
            BarcodeFormat.QR_CODE,
          ]);
          hints.set(DecodeHintType.TRY_HARDER, true);

          const codeReader = new BrowserMultiFormatReader(hints);
          zxingControls = await codeReader.decodeFromVideoElement(videoEl, (result) => {
            if (pauseProcessingRef.current || isCancelled) return;
            if (result && result.getText()) {
              void processScannedCode(result.getText());
            }
          });
        } catch {
          // Ignore decoder startup errors while stream transitions
        }
      }
    };

    void startDecoder();

    return () => {
      isCancelled = true;
      if (detectorInterval) window.clearInterval(detectorInterval);
      if (zxingControls) {
        try {
          zxingControls.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [cameraReady, cameraError, activeLens?.deviceId, processScannedCode, videoRef]);

  const handleSaveManualGudidItem = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCat = newCatNo.trim();
    const cleanDesc = newDesc.trim() || cleanCat;
    if (!cleanCat) return;

    const cleanMfg = newMfg.trim() || undefined;
    const qtyNum = Math.max(0, parseInt(newQty, 10) || 0);

    addSupply({
      catalogNo: cleanCat,
      productId: unmappedScan?.gtin,
      description: cleanDesc,
      manufacturer: cleanMfg,
      quantityOnHand: qtyNum,
      quantityOnOrder: 0,
      notes: unmappedScan?.gudidCatalogNo
        ? 'Added manually from FDA GUDID barcode scan.'
        : 'Added manually from barcode scan.',
      department: guessDepartment(cleanDesc, undefined, undefined, undefined),
    });

    setShowManualAddForm(false);
    setUnmappedScan(null);
    onBarcodeDetected(cleanCat);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    setUnmappedScan(null);
    setShowManualAddForm(false);
    void processScannedCode(manualInput);
  };

  const handleResumeScanning = () => {
    setUnmappedScan(null);
    setShowManualAddForm(false);
    setLinkSearchQuery('');
    pauseProcessingRef.current = false;
    setScanningStatus('Point camera at barcode — pinch or tap zoom anytime');
  };

  const handleLinkGtinToSupply = (catalogNo: string) => {
    if (!unmappedScan) return;
    const gtinToSave = unmappedScan.gtin || unmappedScan.normalized;
    appendGtinToSupply(catalogNo, gtinToSave);
    onBarcodeDetected(catalogNo);
  };

  return (
    <div className="max-w-2xl mx-auto px-4 pt-3 pb-8 space-y-4">
      <QuickSearchBar
        onSelectProduct={onBarcodeDetected}
        onOpenLabelScanner={onOpenLabelScanner}
        activeMode="barcode"
      />

      {/* View Header */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-extrabold text-gray-900 flex items-center gap-2">
            <Barcode className="w-5 h-5 text-[#0078D4]" />
            Scan Barcode
          </h1>
          <p className="text-xs text-gray-600">
            Zoom in or pinch to focus — lenses switch automatically on every phone
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setUnmappedScan(null);
              setShowManualAddForm(false);
              pauseProcessingRef.current = false;
              restartCamera();
            }}
            className="min-h-[44px] px-3 rounded-xl bg-blue-50 text-[#0078D4] hover:bg-blue-100 text-xs font-bold flex items-center gap-1.5"
            title="Restart camera stream"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Reset</span>
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-3.5 rounded-xl bg-gray-100 text-gray-800 hover:bg-gray-200 text-xs font-bold"
          >
            Close
          </button>
        </div>
      </div>

      {isResolvingGudid && (
        <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex items-center gap-3 text-sm text-[#0078D4] font-bold animate-pulse">
          <Loader2 className="w-5 h-5 animate-spin shrink-0" />
          <span>Looking up package barcode in FDA device database…</span>
        </div>
      )}

      {unmappedScan && !isResolvingGudid && (
        <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 space-y-3 text-xs animate-in fade-in">
          <div className="flex items-start gap-2.5 text-amber-950">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div>
                  <p className="font-extrabold text-sm">
                    {unmappedScan.gudidCatalogNo
                      ? 'Found in FDA GUDID — Not Yet in Inventory'
                      : 'Barcode Decoded — Link to Catalog Item'}
                  </p>
                  {unmappedScan.gudidCatalogNo && (
                    <p className="text-xs font-bold text-[#0078D4] mt-0.5">
                      FDA Catalog #: {unmappedScan.gudidCatalogNo}{' '}
                      {unmappedScan.gudidBrand ? `(${unmappedScan.gudidBrand})` : ''}
                    </p>
                  )}
                </div>

                {!showManualAddForm && (
                  <button
                    type="button"
                    onClick={() => openManualAddWithScan(unmappedScan)}
                    className="min-h-[44px] px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl flex items-center gap-1.5 shadow-xs shrink-0"
                  >
                    <PlusCircle className="w-4 h-4" />
                    <span>Add to Inventory</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <div className="p-2.5 bg-white rounded-xl border border-amber-200">
                  <span className="text-[10px] font-bold uppercase text-gray-400 block">
                    (01) GTIN / Product ID
                  </span>
                  <span className="font-mono font-extrabold text-[#0078D4] text-xs">
                    {unmappedScan.gtin || unmappedScan.normalized}
                  </span>
                </div>

                {unmappedScan.expirationDate && (
                  <div className="p-2.5 bg-white rounded-xl border border-amber-200">
                    <span className="text-[10px] font-bold uppercase text-gray-400 flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-emerald-600" /> Use By Exp
                    </span>
                    <span className="font-mono font-bold text-gray-900 text-xs">
                      {unmappedScan.expirationDate}
                    </span>
                  </div>
                )}

                {unmappedScan.lotNumber && (
                  <div className="p-2.5 bg-white rounded-xl border border-amber-200">
                    <span className="text-[10px] font-bold uppercase text-gray-400 flex items-center gap-1">
                      <Hash className="w-3 h-3 text-indigo-600" /> Lot Number
                    </span>
                    <span className="font-mono font-bold text-gray-900 text-xs">
                      {unmappedScan.lotNumber}
                    </span>
                  </div>
                )}
              </div>

              {showManualAddForm && (
                <form
                  onSubmit={handleSaveManualGudidItem}
                  className="p-3.5 bg-white rounded-xl border-2 border-emerald-300 space-y-2.5 mt-2"
                >
                  <div className="font-extrabold text-emerald-900 flex items-center gap-1.5">
                    <PlusCircle className="w-4 h-4 text-emerald-600" />
                    <span>Create New Inventory Record</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-gray-500 mb-0.5">
                        Catalog # (REF) *
                      </label>
                      <input
                        type="text"
                        required
                        value={newCatNo}
                        onChange={(e) => setNewCatNo(e.target.value)}
                        className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-lg font-mono font-bold text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-gray-500 mb-0.5">
                        Manufacturer
                      </label>
                      <input
                        type="text"
                        value={newMfg}
                        onChange={(e) => setNewMfg(e.target.value)}
                        className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] font-bold uppercase text-gray-500 mb-0.5">
                        Description *
                      </label>
                      <input
                        type="text"
                        required
                        value={newDesc}
                        onChange={(e) => setNewDesc(e.target.value)}
                        className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-gray-500 mb-0.5">
                        Initial Qty On Hand
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={newQty}
                        onChange={(e) => setNewQty(e.target.value)}
                        className="w-full px-2.5 py-2 bg-gray-50 border border-gray-200 rounded-lg text-xs font-bold"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowManualAddForm(false)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-gray-100 text-gray-700 font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                    >
                      Save &amp; Open Item
                    </button>
                  </div>
                </form>
              )}

              <div className="pt-2 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#0078D4]" />
                    <span>
                      Or Link to Existing Item
                      {unmappedScan.detectedManufacturer
                        ? ` (${unmappedScan.detectedManufacturer})`
                        : ''}
                      :
                    </span>
                  </label>
                  <span className="text-[11px] font-semibold text-amber-800">
                    {linkableCandidates.length} matching item
                    {linkableCandidates.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-3 pointer-events-none" />
                  <input
                    type="text"
                    value={linkSearchQuery}
                    onChange={(e) => setLinkSearchQuery(e.target.value)}
                    placeholder="Filter by catalog # (e.g. PLS-1009, 9Fr, Prelude)..."
                    className="w-full pl-9 pr-3 py-2.5 bg-white border border-amber-300 rounded-xl text-sm font-medium text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                  />
                </div>

                {linkableCandidates.length > 0 && (
                  <div className="max-h-64 overflow-y-auto bg-white rounded-xl border border-amber-200 divide-y divide-gray-100 shadow-sm">
                    {linkableCandidates.map((item, idx) => (
                      <button
                        key={`${item.catalogNo}-${idx}`}
                        type="button"
                        onClick={() => handleLinkGtinToSupply(item.catalogNo)}
                        className="w-full min-h-[52px] text-left px-3 py-2.5 hover:bg-blue-50 transition flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#0078D4] text-xs">
                              {item.catalogNo}
                            </span>
                            {item.manufacturer && (
                              <span className="text-[10px] text-gray-500">{item.manufacturer}</span>
                            )}
                          </div>
                          <p className="text-xs text-gray-800 font-medium truncate">
                            {item.description}
                          </p>
                        </div>
                        <span className="shrink-0 px-3 py-1.5 bg-[#0078D4] text-white font-bold text-xs rounded-lg">
                          Link &amp; Open
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-amber-200/80">
            <button
              type="button"
              onClick={handleResumeScanning}
              className="min-h-[44px] px-4 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-xl flex items-center gap-1.5 shadow-xs"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Scan Again</span>
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(unmappedScan.gtin || unmappedScan.normalized);
              }}
              className="min-h-[44px] px-3.5 bg-white border border-amber-300 text-amber-900 font-bold rounded-xl hover:bg-amber-100"
            >
              Copy GTIN ({unmappedScan.gtin || unmappedScan.normalized})
            </button>
          </div>
        </div>
      )}

      {/* Camera Viewfinder Area (Larger Portrait Window + Pinch-to-Zoom + Tap-to-Focus) */}
      <div
        {...viewfinderGestureProps}
        className="relative bg-slate-950 rounded-3xl overflow-hidden aspect-[3/4] sm:aspect-[4/3] min-h-[380px] sm:min-h-[420px] flex flex-col items-center justify-center border-4 border-slate-900 shadow-2xl cursor-pointer select-none touch-none"
        title="Tap to focus, or pinch to zoom & switch lens"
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

        {(!cameraReady || cameraError) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-300 space-y-3 bg-slate-950">
            <div className="w-16 h-16 rounded-2xl bg-white/10 flex items-center justify-center mx-auto text-[#00A3E0]">
              <Camera className="w-8 h-8" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Barcode &amp; UDI Camera</p>
              <p className="text-xs text-slate-300 mt-1 max-w-xs mx-auto">
                {cameraError || 'Starting rear camera…'}
              </p>
            </div>
          </div>
        )}

        {/* Tap-to-Focus Ring */}
        {focusIndicator && (
          <div
            key={focusIndicator.id}
            style={{ left: `${focusIndicator.xPct}%`, top: `${focusIndicator.yPct}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-2xl border-2 border-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.75)] pointer-events-none animate-ping"
          />
        )}

        {/* Top Floating Controls Bar (Accessible 44px+ hitboxes) */}
        {cameraReady && !cameraError && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-20"
          >
            <button
              type="button"
              onClick={() => triggerFocus(50, 50)}
              className="min-h-[44px] px-3 rounded-xl bg-slate-950/75 hover:bg-slate-950/90 text-white text-xs font-bold backdrop-blur-md flex items-center gap-1.5 border border-white/20"
            >
              <Focus className="w-4 h-4 text-cyan-400" />
              <span>Focus</span>
            </button>

            <div className="flex items-center gap-2">
              {rearLenses.length > 1 && (
                <button
                  type="button"
                  onClick={switchToNextLens}
                  className="min-h-[44px] px-3 rounded-xl bg-slate-950/75 hover:bg-slate-950/90 text-white text-xs font-bold backdrop-blur-md flex items-center gap-1.5 border border-white/20"
                  title="Switch to another rear camera lens"
                >
                  <SwitchCamera className="w-4 h-4 text-cyan-400" />
                  <span>
                    Lens {activeLensIndex + 1}/{rearLenses.length}
                  </span>
                </button>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-bold backdrop-blur-md flex items-center gap-1.5 border transition ${
                    torchOn
                      ? 'bg-amber-400 text-slate-950 border-amber-200 shadow-md'
                      : 'bg-slate-950/75 text-white border-white/20 hover:bg-slate-950/90'
                  }`}
                >
                  <Flashlight className="w-4 h-4" />
                  <span>{torchOn ? 'Light On' : 'Light'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Auto-Lens Switch Confirmation Toast */}
        {lensSwitchNotice && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-indigo-600/95 text-white text-xs font-bold shadow-lg backdrop-blur-md pointer-events-none">
            {lensSwitchNotice}
          </div>
        )}

        {/* Aiming Reticle */}
        <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
          <div
            className={`w-11/12 max-w-md h-36 border-2 rounded-2xl relative transition-all duration-200 ${
              focusIndicator
                ? 'border-emerald-400 scale-[0.98] shadow-[0_0_28px_rgba(52,211,153,0.6)]'
                : 'border-[#00A3E0] shadow-[0_0_20px_rgba(0,163,224,0.3)]'
            }`}
          >
            <div className="absolute -top-1 -left-1 w-6 h-6 border-t-4 border-l-4 border-white rounded-tl-lg" />
            <div className="absolute -top-1 -right-1 w-6 h-6 border-t-4 border-r-4 border-white rounded-tr-lg" />
            <div className="absolute -bottom-1 -left-1 w-6 h-6 border-b-4 border-l-4 border-white rounded-bl-lg" />
            <div className="absolute -bottom-1 -right-1 w-6 h-6 border-b-4 border-r-4 border-white rounded-br-lg" />
            <div className="w-full h-0.5 bg-red-500 shadow-[0_0_8px_#ef4444] absolute top-1/2 -translate-y-1/2 animate-pulse" />
          </div>
          <div className="mt-3 bg-slate-950/80 backdrop-blur-md px-4 py-1.5 rounded-full text-white text-xs font-bold flex items-center gap-2 border border-white/10">
            {cameraReady ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <Sparkles className="w-4 h-4 text-cyan-400 shrink-0" />
            )}
            <span>{scanningStatus}</span>
          </div>
        </div>
      </div>

      {/* Universal Smart Zoom & Auto-Lens Bar (Works on ALL phones — iPhone, Galaxy S/Fold/Flip, Pixel) */}
      {cameraReady && (
        <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-extrabold text-gray-800 flex items-center gap-1.5">
              <ZoomIn className="w-4 h-4 text-[#0078D4]" />
              <span>Zoom &amp; Auto-Lens ({zoom.toFixed(1)}x)</span>
            </span>
            <span className="text-[11px] font-semibold text-gray-500">
              {activeLens ? activeLens.shortLabel : 'Auto Camera'}
            </span>
          </div>

          <div className="grid grid-cols-4 gap-2">
            {zoomPresets.map((preset) => {
              const isSelected = Math.abs(zoom - preset) < 0.22;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setZoom(preset, true)}
                  className={`min-h-[44px] rounded-xl text-sm font-extrabold transition border ${
                    isSelected
                      ? 'bg-[#0078D4] text-white border-[#0078D4] shadow-sm'
                      : 'bg-slate-50 text-gray-800 border-gray-200 hover:bg-blue-50'
                  }`}
                >
                  {preset < 1 ? '0.6x' : `${preset}x`}
                </button>
              );
            })}
          </div>

          <input
            type="range"
            aria-label="Camera zoom"
            min={zoomMin}
            max={zoomMax}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(parseFloat(e.target.value), false)}
            className="w-full accent-[#0078D4] h-2 bg-gray-200 rounded-lg cursor-pointer"
          />

          <p className="text-xs text-gray-600">
            Hold phone <strong>6–10 inches away</strong> and tap <strong>2x</strong> (or pinch the
            screen) — your phone automatically picks the sharpest lens.
          </p>
        </div>
      )}

      {/* Manual / Hardware Bluetooth Scanner Entry */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        <h2 className="text-xs font-bold uppercase text-gray-500 tracking-wider">
          Handheld Scanner / Type Catalog #
        </h2>
        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Barcode className="w-4 h-4 text-gray-400 absolute left-3 top-3.5" />
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="e.g. 00884450468012 or PLS-1009"
              className="w-full min-h-[46px] pl-9 pr-3 bg-gray-50 border border-gray-200 rounded-xl text-sm font-mono text-gray-900 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            />
          </div>
          <button
            type="submit"
            disabled={!manualInput.trim()}
            className="min-h-[46px] px-4 bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-50 text-white rounded-xl text-sm font-bold shadow-xs transition flex items-center gap-1.5"
          >
            <span>Find</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* Embedded Preview Helper relocated to the bottom out of the way */}
      {(isInIframe || cameraError) && (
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
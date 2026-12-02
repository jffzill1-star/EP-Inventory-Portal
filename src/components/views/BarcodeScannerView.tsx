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

interface BarcodeScannerViewProps {
  onBarcodeDetected: (catalogNo: string) => void;
  onOpenLabelScanner: () => void;
  onCancel: () => void;
}

interface DetectedBarcode {
  rawValue: string;
}

interface BarcodeDetectorInstance {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorInstance;
  }
}

interface ExtendedMediaTrackCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step: number };
  torch?: boolean;
  focusMode?: string[];
  focusDistance?: { min: number; max: number; step: number };
}

/**
 * Queries the FDA AccessGUDID API via our Express proxy (/api/udi-lookup/:gtin)
 * to resolve an individual sterile pouch (01) GTIN to its manufacturer Catalog Number.
 */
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

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const pauseProcessingRef = useRef(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isInIframe, setIsInIframe] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [isResolvingGudid, setIsResolvingGudid] = useState(false);

  // Hardware Camera Controls
  const [zoomRange, setZoomRange] = useState<{ min: number; max: number; step: number } | null>(
    null
  );
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceIndex, setSelectedDeviceIndex] = useState<number>(0);
  const [focusPulse, setFocusPulse] = useState(false);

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
    'Initializing clinical camera...'
  );
  const [scannerRestartKey, setScannerRestartKey] = useState(0);

  // Manual Add from FDA GUDID inline form state (#6)
  const [showManualAddForm, setShowManualAddForm] = useState(false);
  const [newCatNo, setNewCatNo] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newMfg, setNewMfg] = useState('');
  const [newQty, setNewQty] = useState('0');

  const sampleBarcodes = [
    {
      label: 'Merit Prelude SNAP 9Fr Pouch (PLS-1009)',
      code: '01008844504680121729082510I3284767',
      dept: 'EP',
    },
    {
      label: 'Terumo Pinnacle 5Fr (RSS501 - 14-digit GTIN)',
      code: '01003897010072431728103110LOT99',
      dept: 'EP / Cath',
    },
    { label: 'Farawave PFA Catheter', code: 'M004FARAWAVE31', dept: 'EP' },
    { label: 'Cryoballoon 28mm', code: 'AFAPRO28', dept: 'EP' },
    { label: 'HD Grid SE Catheter', code: 'D133602', dept: 'EP' },
    { label: 'Watchman FLX 27mm', code: 'WFLX27', dept: 'EP' },
  ];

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

      // Step 1: 0ms Strict Local Match (exact 14-digit GTIN, exact 12-digit core, or normalized CAT#)
      const resolved = resolveScannedSupply(suppliesRef.current, cleanRaw);
      if (resolved.supply) {
        setScanningStatus(
          resolved.extractedGtin
            ? `UDI (01) ${resolved.extractedGtin} → ${resolved.supply.catalogNo}`
            : `Matched: ${resolved.supply.catalogNo}`
        );
        onBarcodeDetected(resolved.supply.catalogNo);
        return;
      }

      // Step 2: Automatic FDA AccessGUDID Lookup for sterile pouches whose GTIN differs from outer Box GTIN
      if (resolved.extractedGtin) {
        setIsResolvingGudid(true);
        setScanningStatus(`Resolving UDI ${resolved.extractedGtin} via FDA GUDID...`);

        const gudidInfo = await lookupGtinInFdaGudid(resolved.extractedGtin);
        setIsResolvingGudid(false);

        if (gudidInfo) {
          const candidateCodes = [
            gudidInfo.catalogNo,
            gudidInfo.versionModelNumber,
            ...(gudidInfo.packageDIs || []),
          ].filter(Boolean) as string[];

          // Try strict normalized lookup for every hydrated GUDID code
          for (const code of candidateCodes) {
            const matchByGudid = resolveScannedSupply(suppliesRef.current, code);
            if (matchByGudid.supply) {
              appendGtinToSupply(matchByGudid.supply.catalogNo, resolved.extractedGtin);
              setScanningStatus(
                `FDA UDI Auto-Matched: ${resolved.extractedGtin} → ${matchByGudid.supply.catalogNo}`
              );
              onBarcodeDetected(matchByGudid.supply.catalogNo);
              return;
            }
          }

          // Fallback: if GUDID hydrated a catalogNo, check tokenized search for exact single hit
          if (gudidInfo.catalogNo) {
            const fuzzyHits = searchSupplies(suppliesRef.current, gudidInfo.catalogNo);
            if (fuzzyHits.length === 1) {
              appendGtinToSupply(fuzzyHits[0].catalogNo, resolved.extractedGtin);
              setScanningStatus(
                `FDA CAT# Auto-Matched: ${gudidInfo.catalogNo} → ${fuzzyHits[0].catalogNo}`
              );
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
              ? `FDA GUDID Identified Catalog #: ${gudidInfo.catalogNo} (Not in Inventory)`
              : `Parsed (01) GTIN: ${resolved.extractedGtin}`
          );
          return;
        }
      }

      // Step 3: Offline fallback — log failed scan & show linker / manual add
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
          ? `Parsed (01) GTIN: ${resolved.extractedGtin}`
          : `Read Barcode: ${resolved.normalizedCode}`
      );
    },
    [onBarcodeDetected, appendGtinToSupply, logFailedScan]
  );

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

  const applyCameraZoom = async (targetZoom: number) => {
    const track = videoTrackRef.current;
    if (!track || !zoomRange) return;
    const clamped = Math.min(zoomRange.max, Math.max(zoomRange.min, targetZoom));
    setZoomLevel(clamped);
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as unknown as MediaTrackConstraintSet],
      });
    } catch (e) {
      console.warn('Zoom constraint failed:', e);
    }
  };

  const toggleTorch = async () => {
    const track = videoTrackRef.current;
    if (!track || !torchSupported) return;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextState } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(nextState);
    } catch (e) {
      console.warn('Torch toggle failed:', e);
    }
  };

  const triggerRefocus = async () => {
    const track = videoTrackRef.current;
    if (!track) return;
    setFocusPulse(true);
    setTimeout(() => setFocusPulse(false), 600);

    try {
      const caps = (track.getCapabilities?.() || {}) as ExtendedMediaTrackCapabilities;
      if (caps.focusMode && caps.focusMode.includes('single-shot')) {
        await track.applyConstraints({
          advanced: [{ focusMode: 'single-shot' } as unknown as MediaTrackConstraintSet],
        });
      }
      if (caps.focusMode && caps.focusMode.includes('continuous')) {
        setTimeout(async () => {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
            });
          } catch {
            // ignore
          }
        }, 250);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }

    pauseProcessingRef.current = false;
    let stream: MediaStream | null = null;
    let detectorInterval: number | null = null;
    let zxingControls: { stop: () => void } | null = null;
    let isCancelled = false;

    const startCameraAndDecoders = async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError(
            'Camera API unavailable. Ensure you are using HTTPS or open the app in a full browser tab.'
          );
          return;
        }

        let targetDeviceId: string | undefined;
        try {
          const allDevices = await navigator.mediaDevices.enumerateDevices();
          const rearCams = allDevices.filter(
            (d) =>
              d.kind === 'videoinput' &&
              !/front|user|facetime/i.test(d.label)
          );
          const camsToUse =
            rearCams.length > 0
              ? rearCams
              : allDevices.filter((d) => d.kind === 'videoinput');
          setVideoDevices(camsToUse);
          if (camsToUse.length > 0) {
            const idx = selectedDeviceIndex % camsToUse.length;
            targetDeviceId = camsToUse[idx]?.deviceId || undefined;
          }
        } catch {
          // Ignore enumeration error before permission grant
        }

        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            ...(targetDeviceId
              ? { deviceId: { exact: targetDeviceId } }
              : { facingMode: { ideal: 'environment' } }),
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (isCancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const videoTrack = stream.getVideoTracks()[0];
        videoTrackRef.current = videoTrack || null;

        if (videoTrack && typeof videoTrack.getCapabilities === 'function') {
          const caps = videoTrack.getCapabilities() as ExtendedMediaTrackCapabilities;
          const advancedConstraints: Record<string, unknown>[] = [];

          if (caps.focusMode && caps.focusMode.includes('continuous')) {
            advancedConstraints.push({ focusMode: 'continuous' });
          }

          if (caps.zoom && typeof caps.zoom.min === 'number' && typeof caps.zoom.max === 'number') {
            setZoomRange({
              min: caps.zoom.min,
              max: Math.min(caps.zoom.max, 5),
              step: caps.zoom.step || 0.1,
            });
            const idealStartZoom = Math.min(
              Math.max(1.8, caps.zoom.min),
              Math.min(caps.zoom.max, 2.0)
            );
            setZoomLevel(Number(idealStartZoom.toFixed(1)));
            advancedConstraints.push({ zoom: idealStartZoom });
          } else {
            setZoomRange(null);
          }

          setTorchSupported(Boolean(caps.torch));
          setTorchOn(false);

          if (advancedConstraints.length > 0) {
            try {
              await videoTrack.applyConstraints({
                advanced: advancedConstraints as unknown as MediaTrackConstraintSet[],
              });
            } catch (e) {
              console.warn('Could not apply initial advanced track constraints:', e);
            }
          }
        }

        const videoEl = videoRef.current;
        if (!videoEl) return;

        videoEl.srcObject = stream;
        await videoEl.play();

        setCameraActive(true);
        setCameraError(null);
        setScanningStatus('Hold 7–10 inches away — tap video to refocus');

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
            }, 150);
          } catch {
            usingNativeDetector = false;
          }
        }

        if (!usingNativeDetector) {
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
        }
      } catch (err: unknown) {
        console.warn('Camera stream error:', err);
        setCameraActive(false);
        setCameraError(
          'Camera access was blocked or unavailable in this preview frame. Tap "Open Tab" above or grant camera permission.'
        );
      }
    };

    startCameraAndDecoders();

    return () => {
      isCancelled = true;
      videoTrackRef.current = null;
      if (detectorInterval) window.clearInterval(detectorInterval);
      if (zxingControls) {
        try {
          zxingControls.stop();
        } catch {
          // ignore
        }
      }
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [processScannedCode, scannerRestartKey, selectedDeviceIndex]);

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
    setScanningStatus('Hold 7–10 inches away — tap video to refocus');
  };

  const handleLinkGtinToSupply = (catalogNo: string) => {
    if (!unmappedScan) return;
    const gtinToSave = unmappedScan.gtin || unmappedScan.normalized;
    appendGtinToSupply(catalogNo, gtinToSave);
    onBarcodeDetected(catalogNo);
  };

  return (
    <div className="max-w-2xl mx-auto px-4 pt-3 pb-6 space-y-4">
      <QuickSearchBar
        onSelectProduct={onBarcodeDetected}
        onOpenLabelScanner={onOpenLabelScanner}
        activeMode="barcode"
      />

      {/* View Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
            <Barcode className="w-5 h-5 text-[#0078D4]" />
            Scan UDI / Barcode
          </h1>
          <p className="text-xs text-gray-500">
            Strict 14-digit &amp; 12-digit core GTIN matching + automatic FDA GUDID resolution
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setUnmappedScan(null);
              setShowManualAddForm(false);
              setScannerRestartKey((k) => k + 1);
            }}
            className="text-xs font-semibold px-2.5 py-1.5 rounded-lg bg-blue-50 text-[#0078D4] hover:bg-blue-100 flex items-center gap-1"
            title="Restart camera stream"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
          <button
            onClick={onCancel}
            className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200"
          >
            Cancel
          </button>
        </div>
      </div>

      {/* Loading Indicator during automatic FDA GUDID lookup */}
      {isResolvingGudid && (
        <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 flex items-center gap-3 text-xs text-[#0078D4] font-bold animate-pulse">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>Querying FDA GUDID database to match sterile pouch GTIN to Catalog No...</span>
        </div>
      )}

      {/* Parsed UDI Breakdown + Offline Fallback Linker + Manual Add from GUDID */}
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
                      : 'Individual Pouch UDI Decoded — Link to Catalog Item'}
                  </p>
                  {unmappedScan.gudidCatalogNo && (
                    <p className="text-xs font-bold text-[#0078D4] mt-0.5">
                      FDA GUDID Catalog #: {unmappedScan.gudidCatalogNo}{' '}
                      {unmappedScan.gudidBrand ? `(${unmappedScan.gudidBrand})` : ''}
                    </p>
                  )}
                </div>

                {!showManualAddForm && (
                  <button
                    type="button"
                    onClick={() => openManualAddWithScan(unmappedScan)}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl flex items-center gap-1.5 shadow-xs shrink-0"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>Add to Inventory</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <div className="p-2 bg-white rounded-xl border border-amber-200">
                  <span className="text-[10px] font-bold uppercase text-gray-400 block">
                    (01) GTIN / Product ID
                  </span>
                  <span className="font-mono font-extrabold text-[#0078D4] text-xs">
                    {unmappedScan.gtin || unmappedScan.normalized}
                  </span>
                </div>

                {unmappedScan.expirationDate && (
                  <div className="p-2 bg-white rounded-xl border border-amber-200">
                    <span className="text-[10px] font-bold uppercase text-gray-400 flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-emerald-600" /> (17) Use By Exp
                    </span>
                    <span className="font-mono font-bold text-gray-900 text-xs">
                      {unmappedScan.expirationDate}
                    </span>
                  </div>
                )}

                {unmappedScan.lotNumber && (
                  <div className="p-2 bg-white rounded-xl border border-amber-200">
                    <span className="text-[10px] font-bold uppercase text-gray-400 flex items-center gap-1">
                      <Hash className="w-3 h-3 text-indigo-600" /> (10) Lot Number
                    </span>
                    <span className="font-mono font-bold text-gray-900 text-xs">
                      {unmappedScan.lotNumber}
                    </span>
                  </div>
                )}
              </div>

              {/* Inline Manual Add Form (Pre-filled from FDA GUDID) */}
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
                        className="w-full px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg font-mono font-bold text-xs"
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
                        className="w-full px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs"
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
                        className="w-full px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs"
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
                        className="w-full px-2.5 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs font-bold"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowManualAddForm(false)}
                      className="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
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
                    {linkableCandidates.length} matching item{linkableCandidates.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={linkSearchQuery}
                    onChange={(e) => setLinkSearchQuery(e.target.value)}
                    placeholder="Filter by catalog # (e.g. PLS-1009, 9Fr, Prelude)..."
                    className="w-full pl-9 pr-3 py-2 bg-white border border-amber-300 rounded-xl text-xs font-medium text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
                  />
                </div>

                {linkableCandidates.length > 0 && (
                  <div className="max-h-64 overflow-y-auto bg-white rounded-xl border border-amber-200 divide-y divide-gray-100 shadow-sm">
                    {linkableCandidates.map((item, idx) => (
                      <button
                        key={`${item.catalogNo}-${idx}`}
                        type="button"
                        onClick={() => handleLinkGtinToSupply(item.catalogNo)}
                        className="w-full text-left px-3 py-2.5 hover:bg-blue-50 transition flex items-center justify-between gap-2"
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
                        <span className="shrink-0 px-2.5 py-1 bg-[#0078D4] text-white font-bold text-[11px] rounded-lg">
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
              className="px-3.5 py-2 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-xl flex items-center gap-1.5 shadow-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Scan Again</span>
            </button>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(unmappedScan.gtin || unmappedScan.normalized);
              }}
              className="px-3 py-2 bg-white border border-amber-300 text-amber-900 font-bold rounded-xl hover:bg-amber-100"
            >
              Copy GTIN ({unmappedScan.gtin || unmappedScan.normalized})
            </button>
          </div>
        </div>
      )}

      {/* Iframe Warning Banner */}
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
            className="shrink-0 px-3 py-1.5 bg-[#0078D4] hover:bg-[#106EBE] text-white font-bold rounded-xl flex items-center gap-1 shadow-xs"
          >
            <span>Open Tab</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      )}

      {/* Camera Viewfinder Area */}
      <div
        onClick={triggerRefocus}
        className="relative bg-slate-950 rounded-3xl overflow-hidden aspect-video flex flex-col items-center justify-center border-4 border-slate-900 shadow-2xl cursor-pointer select-none"
        title="Tap screen to refocus camera"
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={`w-full h-full object-cover transition-opacity duration-200 ${
            cameraActive && !cameraError ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {(!cameraActive || cameraError) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-300 space-y-3 bg-slate-950">
            <div className="w-16 h-16 rounded-2xl bg-white/10 flex items-center justify-center mx-auto text-[#00A3E0]">
              <Camera className="w-8 h-8" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">Clinical UDI / Barcode Scanner</p>
              <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">
                {cameraError || 'Initializing camera stream...'}
              </p>
            </div>
          </div>
        )}

        {/* Top Floating Hardware Controls */}
        {cameraActive && !cameraError && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2 z-20"
          >
            <button
              type="button"
              onClick={triggerRefocus}
              className="px-2.5 py-1.5 rounded-xl bg-black/60 hover:bg-black/80 text-white text-[11px] font-semibold backdrop-blur-xs flex items-center gap-1 border border-white/15"
            >
              <Focus className="w-3.5 h-3.5 text-cyan-400" />
              <span>Tap to Focus</span>
            </button>

            <div className="flex items-center gap-1.5">
              {videoDevices.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedDeviceIndex((i) => (i + 1) % videoDevices.length)}
                  className="px-2.5 py-1.5 rounded-xl bg-black/60 hover:bg-black/80 text-white text-[11px] font-semibold backdrop-blur-xs flex items-center gap-1 border border-white/15"
                  title="Switch rear camera lens"
                >
                  <SwitchCamera className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    Lens {selectedDeviceIndex + 1}/{videoDevices.length}
                  </span>
                </button>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold backdrop-blur-xs flex items-center gap-1 border transition ${
                    torchOn
                      ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-md'
                      : 'bg-black/60 text-white border-white/15 hover:bg-black/80'
                  }`}
                >
                  <Flashlight className="w-3.5 h-3.5" />
                  <span>{torchOn ? 'Light On' : 'Light'}</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Target Overlay */}
        <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center p-4">
          <div
            className={`w-11/12 max-w-md h-28 border-2 rounded-2xl relative transition-all duration-200 ${
              focusPulse
                ? 'border-emerald-400 scale-[0.98] shadow-[0_0_28px_rgba(52,211,153,0.6)]'
                : 'border-[#00A3E0] shadow-[0_0_20px_rgba(0,163,224,0.3)]'
            }`}
          >
            <div className="absolute -top-1 -left-1 w-5 h-5 border-t-4 border-l-4 border-white rounded-tl" />
            <div className="absolute -top-1 -right-1 w-5 h-5 border-t-4 border-r-4 border-white rounded-tr" />
            <div className="absolute -bottom-1 -left-1 w-5 h-5 border-b-4 border-l-4 border-white rounded-bl" />
            <div className="absolute -bottom-1 -right-1 w-5 h-5 border-b-4 border-r-4 border-white rounded-br" />
            <div className="w-full h-0.5 bg-red-500 shadow-[0_0_8px_#ef4444] absolute top-1/2 -translate-y-1/2 animate-pulse" />
          </div>
          <div className="mt-3 bg-black/70 backdrop-blur-xs px-3.5 py-1.5 rounded-full text-white text-xs font-semibold flex items-center gap-2">
            {cameraActive ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            )}
            <span>{scanningStatus}</span>
          </div>
        </div>
      </div>

      {/* Step-Back Macro Zoom Bar */}
      {cameraActive && zoomRange && (
        <div className="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-gray-700 flex items-center gap-1.5">
              <ZoomIn className="w-4 h-4 text-[#0078D4]" />
              <span>Focus Helper: Step Back &amp; Use 2x Zoom</span>
            </span>
            <div className="flex items-center gap-1">
              {[1, 1.5, 2, 3]
                .filter((z) => z >= zoomRange.min && z <= zoomRange.max)
                .map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyCameraZoom(preset)}
                    className={`px-2 py-0.5 rounded-lg text-[11px] font-extrabold transition ${
                      Math.abs(zoomLevel - preset) < 0.15
                        ? 'bg-[#0078D4] text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {preset}x
                  </button>
                ))}
            </div>
          </div>
          <input
            type="range"
            min={zoomRange.min}
            max={zoomRange.max}
            step={zoomRange.step}
            value={zoomLevel}
            onChange={(e) => applyCameraZoom(parseFloat(e.target.value))}
            className="w-full accent-[#0078D4] h-1.5 bg-gray-200 rounded-lg cursor-pointer"
          />
          <p className="text-[11px] text-gray-500">
            Tip: Hold phone <strong>7–10 inches away</strong> at <strong>2x zoom</strong> so the
            camera lens can focus sharply on small barcode bars.
          </p>
        </div>
      )}

      {/* Manual / Hardware Bluetooth Scanner Entry */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        <h2 className="text-xs font-bold uppercase text-gray-500 tracking-wider">
          Handheld Scanner / UDI String / Manual Catalog #
        </h2>
        <form onSubmit={handleManualSubmit} className="flex gap-2">
          <div className="relative flex-1">
            <Barcode className="w-4 h-4 text-gray-400 absolute left-3 top-3.5" />
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              placeholder="e.g. 00884450468012 or PLS-1009"
              className="w-full pl-9 pr-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-mono text-gray-800 placeholder-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0078D4]"
            />
          </div>
          <button
            type="submit"
            disabled={!manualInput.trim()}
            className="px-4 py-2.5 bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5"
          >
            <span>Lookup</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </form>
      </div>

      {/* Simulated Quick-Scan Test Barcodes */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase text-gray-500 tracking-wider flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            Quick Test Barcodes (1-Tap Simulation)
          </h2>
          <span className="text-[11px] text-gray-400 font-medium">Tap to simulate scan</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {sampleBarcodes.map((item) => (
            <button
              key={item.code}
              onClick={() => void processScannedCode(item.code)}
              className="p-3 text-left rounded-xl bg-gray-50 hover:bg-blue-50 border border-gray-200/70 hover:border-blue-200 transition group flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-bold text-[#0078D4] group-hover:underline truncate">
                    {item.code}
                  </span>
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-200/60 text-gray-600 shrink-0">
                    {item.dept}
                  </span>
                </div>
                <p className="text-xs font-medium text-gray-700 truncate mt-0.5">{item.label}</p>
              </div>
              <ArrowRight className="w-4 h-4 text-gray-300 group-hover:text-[#0078D4] group-hover:translate-x-0.5 transition shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
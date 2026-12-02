import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  ScanText,
  Camera,
  Upload,
  ArrowRight,
  CheckCircle2,
  Sparkles,
  Loader2,
  AlertCircle,
  Pause,
  Play,
  Flashlight,
  RefreshCw,
  SwitchCamera,
} from 'lucide-react';
import { createWorker, Worker } from 'tesseract.js';
import { useInventory } from '../../context/InventoryContext';
import {
  extractInfoFromOCR,
  normalizeCatalogBase,
  searchSupplies,
} from '../../utils/inventoryLogic';
import { QuickSearchBar } from '../common/QuickSearchBar';

interface LabelScannerViewProps {
  onProductFound: (catalogNo: string) => void;
  onOpenBarcodeScanner: () => void;
  onCancel: () => void;
}

export const LabelScannerView: React.FC<LabelScannerViewProps> = ({
  onProductFound,
  onOpenBarcodeScanner,
  onCancel,
}) => {
  const { supplies } = useInventory();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const isProcessingFrameRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [ocrEngineReady, setOcrEngineReady] = useState(false);
  const [autoScanActive, setAutoScanActive] = useState(true);
  const [isReadingFrame, setIsReadingFrame] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [extractedRef, setExtractedRef] = useState('');
  const [extractedName, setExtractedName] = useState('');
  const [extractedLot, setExtractedLot] = useState('');
  const [rawOcrSnippet, setRawOcrSnippet] = useState('');
  const [matchedCatalogNo, setMatchedCatalogNo] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Initializing camera & text reader...'
  );

  const matchExtractedAgainstCatalog = useCallback(
    (refCandidate?: string, nameCandidate?: string, rawText?: string) => {
      const normalizeForFuzzyCode = (code: string) =>
        normalizeCatalogBase(code)
          .toUpperCase()
          .replace(/[\s\-_]/g, '')
          .replace(/O/g, '0')
          .replace(/I/g, '1');

      if (refCandidate) {
        const cleanRef = refCandidate.trim();
        const baseRef = normalizeCatalogBase(cleanRef).toLowerCase();
        const compactRef = baseRef.replace(/[\s\-_]/g, '');
        const fuzzyRef = normalizeForFuzzyCode(cleanRef);

        const directMatch = supplies.find((s) => {
          const sCat = s.catalogNo.trim();
          const sBase = normalizeCatalogBase(sCat).toLowerCase();
          return (
            sCat.toLowerCase() === cleanRef.toLowerCase() ||
            sBase === baseRef ||
            (compactRef.length >= 4 && sBase.replace(/[\s\-_]/g, '') === compactRef) ||
            (fuzzyRef.length >= 5 && normalizeForFuzzyCode(sCat) === fuzzyRef)
          );
        });

        if (directMatch) {
          return directMatch;
        }
      }

      if (rawText) {
        const tokens = rawText
          .toUpperCase()
          .split(/[^A-Z0-9\-_/]+/)
          .filter((t) => t.length >= 4 && t.length <= 24);

        for (const tok of tokens) {
          const baseTok = normalizeCatalogBase(tok).toLowerCase();
          const fuzzyTok = normalizeForFuzzyCode(tok);

          const found = supplies.find(
            (s) =>
              s.catalogNo.toLowerCase() === tok.toLowerCase() ||
              normalizeCatalogBase(s.catalogNo).toLowerCase() === baseTok ||
              (fuzzyTok.length >= 5 && normalizeForFuzzyCode(s.catalogNo) === fuzzyTok)
          );
          if (found) return found;
        }
      }

      if (nameCandidate && nameCandidate.trim().length >= 5) {
        const matches = searchSupplies(supplies, nameCandidate.trim());
        if (matches.length === 1) {
          return matches[0];
        }
      }

      return undefined;
    },
    [supplies]
  );

  const applyOcrTextResult = useCallback(
    (rawText: string) => {
      const cleanedRaw = rawText.trim();
      if (!cleanedRaw) return false;

      setRawOcrSnippet(cleanedRaw.replace(/\s+/g, ' ').slice(0, 160));
      const parsed = extractInfoFromOCR(cleanedRaw);
      const matched = matchExtractedAgainstCatalog(
        parsed.catalogNo,
        parsed.suggestedName,
        cleanedRaw
      );

      if (matched) {
        setMatchedCatalogNo(matched.catalogNo);
        setExtractedRef(matched.catalogNo);
        setExtractedName(matched.description);
        if (parsed.lot) setExtractedLot(parsed.lot);
        setStatusMessage(`Matched Catalog Item: ${matched.catalogNo}`);
        setAutoScanActive(false);
        return true;
      }

      if (parsed.catalogNo) {
        setExtractedRef(parsed.catalogNo);
        setStatusMessage(`Captured REF: ${parsed.catalogNo} (verify below)`);
      }
      if (parsed.suggestedName) {
        setExtractedName(parsed.suggestedName);
      }
      if (parsed.lot) {
        setExtractedLot(parsed.lot);
      }
      return false;
    },
    [matchExtractedAgainstCatalog]
  );

  useEffect(() => {
    let mounted = true;
    let workerInstance: Worker | null = null;

    const initWorker = async () => {
      try {
        workerInstance = await createWorker('eng');
        if (!mounted) {
          await workerInstance.terminate();
          return;
        }
        workerRef.current = workerInstance;
        setOcrEngineReady(true);
        setStatusMessage('Hold full label inside square frame...');
      } catch (err) {
        console.error('Tesseract worker init failed:', err);
        if (mounted) {
          setCameraError(
            'Local text engine failed to initialize. Check network connection on first load or enter REF manually below.'
          );
        }
      }
    };

    initWorker();

    return () => {
      mounted = false;
      if (workerRef.current) {
        workerRef.current.terminate().catch(() => {});
        workerRef.current = null;
      }
    };
  }, []);

  const startCamera = useCallback(async (preferredDeviceId?: string) => {
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }

      const videoConstraints: MediaTrackConstraints = preferredDeviceId
        ? {
            deviceId: { exact: preferredDeviceId },
            width: { ideal: 1920 },
            height: { ideal: 1920 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1920 },
          };

      const stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      streamRef.current = stream;

      if (navigator.mediaDevices?.enumerateDevices) {
        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const cams = allDevices.filter((d) => d.kind === 'videoinput');
        setVideoDevices(cams);

        const activeTrack = stream.getVideoTracks()[0];
        const activeId = activeTrack?.getSettings?.().deviceId;
        if (activeId) {
          setSelectedDeviceId(activeId);
        }
      }

      const track = stream.getVideoTracks()[0];
      if (track) {
        const capabilities = (track.getCapabilities?.() || {}) as {
          torch?: boolean;
          focusMode?: string[];
        };
        setTorchSupported(Boolean(capabilities.torch));
        if (capabilities.focusMode?.includes('continuous')) {
          track
            .applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            })
            .catch(() => {});
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraReady(true);
      }
    } catch (err) {
      console.error('Camera access error:', err);
      setCameraReady(false);
      setCameraError(
        'Unable to access live camera. Please grant camera permissions in your browser settings or upload a photo below.'
      );
    }
  }, []);

  useEffect(() => {
    startCamera();
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [startCamera]);

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) return;
    const currentIdx = videoDevices.findIndex((d) => d.deviceId === selectedDeviceId);
    const nextIdx = (currentIdx + 1) % videoDevices.length;
    const nextDevice = videoDevices[nextIdx];
    if (nextDevice) {
      setTorchOn(false);
      startCamera(nextDevice.deviceId);
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextState } as MediaTrackConstraintSet],
      });
      setTorchOn(nextState);
    } catch {
      // Ignore if device rejects torch constraint
    }
  };

  const captureAndReadFrame = useCallback(async () => {
    if (
      isProcessingFrameRef.current ||
      !videoRef.current ||
      !canvasRef.current ||
      !workerRef.current ||
      videoRef.current.readyState < 2
    ) {
      return;
    }

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    isProcessingFrameRef.current = true;
    setIsReadingFrame(true);

    try {
      const cropW = Math.floor(vw * 0.88);
      const cropH = Math.floor(vh * 0.78);
      const cropX = Math.floor((vw - cropW) / 2);
      const cropY = Math.floor((vh - cropH) / 2);

      canvas.width = cropW;
      canvas.height = cropH;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      const imgData = ctx.getImageData(0, 0, cropW, cropH);
      const data = imgData.data;
      const contrast = 1.4;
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
      } = await workerRef.current.recognize(canvas);

      if (text && text.trim()) {
        applyOcrTextResult(text);
      }
    } catch (err) {
      console.warn('Frame capture error:', err);
    } finally {
      isProcessingFrameRef.current = false;
      setIsReadingFrame(false);
    }
  }, [applyOcrTextResult]);

  useEffect(() => {
    if (!cameraReady || !ocrEngineReady || !autoScanActive) return;

    const intervalId = window.setInterval(() => {
      captureAndReadFrame();
    }, 1100);

    return () => window.clearInterval(intervalId);
  }, [cameraReady, ocrEngineReady, autoScanActive, captureAndReadFrame]);

  const handleImageFileFallback = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !workerRef.current) return;

    setAutoScanActive(false);
    setIsReadingFrame(true);
    setStatusMessage('Reading uploaded label image...');

    try {
      const {
        data: { text },
      } = await workerRef.current.recognize(file);
      applyOcrTextResult(text || '');
    } catch {
      setCameraError('Unable to read text from uploaded image.');
    } finally {
      setIsReadingFrame(false);
      e.target.value = '';
    }
  };

  const sampleLabels = [
    {
      title: 'Affera Sphere-9 Catheter Label',
      mfg: 'Medtronic Affera',
      rawText: `MEDTRONIC AFFERA\nSPHERE-9 MAPPING AND ABLATION CATHETER\nREF: AFR-00001\nLOT: 4410982-B`,
    },
    {
      title: 'Farawave PFA Catheter Box Label',
      mfg: 'Boston Scientific',
      rawText: `BOSTON SCIENTIFIC CORP\nFARAWAVE PULSED FIELD ABLATION CATHETER 31MM\nREF: M004FARAWAVE31\nLOT: 4410982-B`,
    },
    {
      title: 'Advisor HD Grid Sensor Enabled',
      mfg: 'Abbott',
      rawText: `ABBOTT MEDICAL\nADVISOR HD GRID MAPPING CATHETER SENSOR ENABLED\nREF D133602\nLOT 99210-A`,
    },
  ];

  const handleLookup = () => {
    const target = (matchedCatalogNo || extractedRef).trim();
    if (!target) return;
    onProductFound(target);
  };

  return (
    <div className="max-w-2xl mx-auto px-4 pt-3 pb-6 space-y-4">
      <QuickSearchBar
        onSelectProduct={onProductFound}
        onOpenBarcodeScanner={onOpenBarcodeScanner}
        activeMode="label"
      />

      {/* View Header */}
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

      {/* Live Camera Viewport Card */}
      <div className="bg-white rounded-3xl overflow-hidden border border-gray-200/90 shadow-md">
        <div className="relative bg-black aspect-[3/4] sm:aspect-[4/3] w-full overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />

          <canvas ref={canvasRef} className="hidden" />

          {cameraReady && (
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center pt-6 pb-2">
              <div className="w-[88%] h-[78%] rounded-2xl border-2 border-indigo-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] relative flex flex-col justify-between p-2.5">
                <span className="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-white rounded-tl-xl" />
                <span className="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-white rounded-tr-xl" />
                <span className="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-white rounded-bl-xl" />
                <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-white rounded-br-xl" />

                <div className="self-center">
                  <span className="bg-black/60 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full backdrop-blur-xs">
                    {matchedCatalogNo
                      ? `Locked: ${matchedCatalogNo}`
                      : 'Fit entire label inside frame'}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2">
            <span className="px-3 py-1 rounded-full bg-black/75 text-white text-[11px] font-semibold backdrop-blur-xs flex items-center gap-1.5 truncate">
              {isReadingFrame || !ocrEngineReady ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400 shrink-0" />
              ) : matchedCatalogNo ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Camera className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              )}
              <span className="truncate">{statusMessage}</span>
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {videoDevices.length > 1 && (
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  className="p-2 rounded-full bg-black/70 text-white hover:bg-black/90 backdrop-blur-xs transition"
                  title="Switch Camera Lens"
                >
                  <SwitchCamera className="w-4 h-4" />
                </button>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={handleToggleTorch}
                  className={`p-2 rounded-full backdrop-blur-xs transition ${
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
        </div>

        {/* Dedicated Camera Action Bar BELOW the Viewfinder */}
        <div className="px-4 py-3 bg-slate-900 flex items-center justify-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setMatchedCatalogNo(null);
              setAutoScanActive((prev) => !prev);
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1.5 border border-slate-700"
          >
            {autoScanActive ? (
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
            disabled={!cameraReady || !ocrEngineReady || isReadingFrame}
            onClick={captureAndReadFrame}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-md flex items-center gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isReadingFrame ? 'animate-spin' : ''}`}
            />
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
            className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 border border-white/15"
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
                onClick={() => startCamera()}
                className="mt-1.5 text-indigo-700 font-bold underline"
              >
                Retry Camera Access
              </button>
            </div>
          </div>
        )}

        {/* Extracted & Matched Result Box */}
        <div className="p-5 space-y-3.5">
          {matchedCatalogNo && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Catalog Match Found</span>
                </div>
                <div className="font-mono text-sm font-black text-gray-900 mt-0.5">
                  {matchedCatalogNo}
                </div>
                <div className="text-xs text-gray-700 truncate">
                  {extractedName}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onProductFound(matchedCatalogNo)}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-xs shrink-0 flex items-center gap-1.5"
              >
                <span>Open Item</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          )}

          {rawOcrSnippet && (
            <div className="px-3 py-2 rounded-xl bg-gray-50 border border-gray-200/80 text-[11px] font-mono text-gray-500 truncate">
              <span className="font-bold text-gray-700">Captured Text: </span>
              {rawOcrSnippet}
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
                  setMatchedCatalogNo(null);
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

          {extractedLot && (
            <div className="text-xs text-gray-500">
              <span className="font-semibold text-gray-700">Lot Number:</span>{' '}
              {extractedLot}
            </div>
          )}

          <button
            type="button"
            onClick={handleLookup}
            disabled={!extractedRef.trim() && !matchedCatalogNo}
            className="w-full py-3 bg-[#0078D4] hover:bg-[#106EBE] disabled:opacity-50 text-white font-bold rounded-xl text-sm shadow-md transition flex items-center justify-center gap-2"
          >
            <span>Lookup Storage Location</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Simulated Sample Box Labels (1-Tap Test) */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase text-gray-500 tracking-wider flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            Test Parser With Sample Label Text
          </h2>
        </div>

        <div className="space-y-2">
          {sampleLabels.map((sample, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => applyOcrTextResult(sample.rawText)}
              className="w-full text-left p-3 rounded-xl bg-gray-50 hover:bg-indigo-50/70 border border-gray-200/70 hover:border-indigo-200 transition group flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-gray-800 group-hover:text-indigo-600">
                    {sample.title}
                  </span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-200/70 text-gray-600 font-medium">
                    {sample.mfg}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-gray-500 truncate mt-1">
                  {sample.rawText.replace(/\n/g, ' • ')}
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-gray-300 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition shrink-0" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
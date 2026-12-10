import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import type React from 'react';

export type LensRole = 'ultrawide' | 'wide' | 'telephoto' | 'rear';

export interface SmartLensInfo {
  deviceId: string;
  rawLabel: string;
  role: LensRole;
  displayName: string;
  shortLabel: string;
}

interface ExtendedMediaTrackCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
  focusMode?: string[];
  focusDistance?: { min: number; max: number; step?: number };
  facingMode?: string[];
}

export interface UseSmartCameraOptions {
  /** Storage key for remembering the user's preferred working rear lens */
  storageKey?: string;
  /** Desired starting zoom level (e.g. 1.5 for barcode, 1.0 for label) */
  initialZoom?: number;
  /** Ideal stream width/height */
  idealWidth?: number;
  idealHeight?: number;
  /** Callback fired whenever a live video stream attaches & plays */
  onStreamReady?: (videoEl: HTMLVideoElement, stream: MediaStream) => void;
}

export interface FocusIndicator {
  xPct: number;
  yPct: number;
  id: number;
}

const DEFAULT_STORAGE_KEY = 'ep_portal_smart_camera_lens_v1';

const FRONT_CAM_REGEX = /front|user|facetime|selfie|truedepth|infrared|\bir\b|depth|tof/i;
const ULTRAWIDE_REGEX = /ultra[\s-]?wide|macro|0\.5x?|0\.6x?|super[\s-]?wide/i;
const TELEPHOTO_REGEX = /tele|telephoto|periscope|optical[\s-]?zoom|2x|3x|5x|10x/i;
const WIDE_MAIN_REGEX = /triple|dual|main|standard|back camera|rear camera|camera2?\s*0\b/i;

function classifyRearLens(
  device: MediaDeviceInfo,
  indexAmongRear: number,
  totalRear: number
): SmartLensInfo {
  const raw = (device.label || '').trim();
  const lower = raw.toLowerCase();

  let role: LensRole = 'rear';
  if (ULTRAWIDE_REGEX.test(lower)) {
    role = 'ultrawide';
  } else if (TELEPHOTO_REGEX.test(lower)) {
    role = 'telephoto';
  } else if (WIDE_MAIN_REGEX.test(lower) || indexAmongRear === 0) {
    role = 'wide';
  } else if (totalRear >= 2 && indexAmongRear === 1) {
    // On Samsung Galaxy S21-S25 / Android Chrome, "camera2 2, facing back" is frequently
    // the secondary close-up/wide or telephoto lens (what staff know as "Lens 2").
    role = 'telephoto';
  } else if (totalRear >= 3 && indexAmongRear === 2) {
    role = 'ultrawide';
  }

  let displayName = `Lens ${indexAmongRear + 1}`;
  let shortLabel = `Lens ${indexAmongRear + 1}`;

  if (role === 'wide') {
    displayName = totalRear > 1 ? `Lens ${indexAmongRear + 1} · Main` : 'Main Camera';
    shortLabel = 'Main (1x)';
  } else if (role === 'ultrawide') {
    displayName = `Lens ${indexAmongRear + 1} · Close-Up`;
    shortLabel = 'Close-Up';
  } else if (role === 'telephoto') {
    displayName = `Lens ${indexAmongRear + 1} · Zoom`;
    shortLabel = 'Lens 2 (Zoom)';
  }

  return {
    deviceId: device.deviceId,
    rawLabel: raw,
    role,
    displayName,
    shortLabel,
  };
}

function scoreMainRearLens(lens: SmartLensInfo): number {
  const lower = lens.rawLabel.toLowerCase();
  // Strongly prefer unified logical multi-camera on iOS/Android when present (seamless optical zoom 0.5x-10x)
  if (/triple|dual|auto/i.test(lower)) return 100;
  if (lens.role === 'wide') return 80;
  if (/camera2?\s*0\b/i.test(lower)) return 75;
  if (lens.role === 'rear') return 50;
  if (lens.role === 'telephoto') return 30;
  return 10;
}

export function useSmartCamera(options: UseSmartCameraOptions = {}) {
  const {
    storageKey = DEFAULT_STORAGE_KEY,
    initialZoom = 1,
    idealWidth = 1920,
    idealHeight = 1080,
    onStreamReady,
  } = options;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const onStreamReadyRef = useRef(onStreamReady);
  onStreamReadyRef.current = onStreamReady;

  const [cameraReady, setCameraReady] = useState(false);
  const [isStarting, setIsStarting] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isInIframe, setIsInIframe] = useState(false);

  const [rearLenses, setRearLenses] = useState<SmartLensInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string>('');
  const [hardwareZoomRange, setHardwareZoomRange] = useState<{
    min: number;
    max: number;
    step: number;
  } | null>(null);
  const [zoom, setZoomState] = useState<number>(initialZoom);
  const [digitalZoomScale, setDigitalZoomScale] = useState<number>(1);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [focusIndicator, setFocusIndicator] = useState<FocusIndicator | null>(null);
  const [lensSwitchNotice, setLensSwitchNotice] = useState<string | null>(null);

  const rearLensesRef = useRef<SmartLensInfo[]>([]);
  rearLensesRef.current = rearLenses;
  const activeDeviceIdRef = useRef<string>('');
  activeDeviceIdRef.current = activeDeviceId;
  const hardwareZoomRangeRef = useRef<{ min: number; max: number; step: number } | null>(null);
  hardwareZoomRangeRef.current = hardwareZoomRange;
  const zoomRef = useRef<number>(initialZoom);
  zoomRef.current = zoom;

  // Refs for pinch-to-zoom & debounced physical lens swap
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const autoSwitchTimerRef = useRef<number | null>(null);
  const switchNoticeTimerRef = useRef<number | null>(null);
  const isSwitchingStreamRef = useRef(false);
  const isMountedRef = useRef(true);

  const showSwitchNotice = useCallback((msg: string) => {
    setLensSwitchNotice(msg);
    if (switchNoticeTimerRef.current) {
      window.clearTimeout(switchNoticeTimerRef.current);
    }
    switchNoticeTimerRef.current = window.setTimeout(() => {
      if (isMountedRef.current) setLensSwitchNotice(null);
    }, 1800);
  }, []);

  const stopCurrentStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    trackRef.current = null;
  }, []);

  const discoverRearLenses = useCallback(async (activeTrack?: MediaStreamTrack | null) => {
    if (!navigator.mediaDevices?.enumerateDevices) return [] as SmartLensInfo[];

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      const activeSettings = activeTrack?.getSettings?.();
      const activeId = activeSettings?.deviceId;
      const activeFacing = activeSettings?.facingMode;

      let rearCandidates = videoInputs.filter((d) => {
        if (d.deviceId && d.deviceId === activeId && activeFacing === 'user') {
          return false;
        }
        if (d.label && FRONT_CAM_REGEX.test(d.label)) {
          return false;
        }
        return true;
      });

      // Fallback if every camera matched filter or desktop webcam only
      if (rearCandidates.length === 0) {
        rearCandidates = videoInputs;
      }

      // Deduplicate by deviceId
      const unique: MediaDeviceInfo[] = [];
      const seen = new Set<string>();
      for (const cam of rearCandidates) {
        const key = cam.deviceId || cam.label || String(unique.length);
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(cam);
        }
      }

      const classified = unique.map((cam, idx) => classifyRearLens(cam, idx, unique.length));
      if (isMountedRef.current) {
        setRearLenses(classified);
      }
      rearLensesRef.current = classified;
      return classified;
    } catch {
      return [] as SmartLensInfo[];
    }
  }, []);

  const applyZoomToActiveTrack = useCallback(
    async (targetZoom: number, caps?: { min: number; max: number; step: number } | null) => {
      const track = trackRef.current;
      const hw = caps !== undefined ? caps : hardwareZoomRangeRef.current;

      if (track && hw && hw.max > hw.min) {
        const clampedHw = Math.min(hw.max, Math.max(hw.min, targetZoom));
        try {
          await track.applyConstraints({
            advanced: [{ zoom: clampedHw } as unknown as MediaTrackConstraintSet],
          });
          // If user requested zoom beyond optical/hardware range, add subtle digital boost
          const extraDigital = targetZoom > hw.max ? Math.min(2, targetZoom / hw.max) : 1;
          if (isMountedRef.current) {
            setDigitalZoomScale(extraDigital);
          }
          return true;
        } catch {
          // Fall back to digital crop zoom below
        }
      }

      // Digital zoom fallback (works on every iPhone/Android/WebView even without hardware zoom API)
      const safeDigital = Math.max(1, Math.min(3.5, targetZoom));
      if (isMountedRef.current) {
        setDigitalZoomScale(safeDigital);
      }
      return false;
    },
    []
  );

  const startStream = useCallback(
    async (opts?: {
      deviceId?: string;
      desiredZoom?: number;
      rememberPreference?: boolean;
      noticeLabel?: string;
    }) => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Camera is unavailable in this browser. Open the app in Safari or Chrome over HTTPS.'
        );
        setIsStarting(false);
        return;
      }

      isSwitchingStreamRef.current = true;
      setCameraError(null);
      setIsStarting(true);

      const desiredZoom = opts?.desiredZoom ?? zoomRef.current ?? initialZoom;
      const requestedDeviceId = opts?.deviceId;

      try {
        stopCurrentStream();

        const makeConstraints = (devId?: string): MediaStreamConstraints => ({
          video: {
            ...(devId
              ? { deviceId: { exact: devId } }
              : { facingMode: { ideal: 'environment' } }),
            width: { ideal: idealWidth },
            height: { ideal: idealHeight },
          },
          audio: false,
        });

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(makeConstraints(requestedDeviceId));
        } catch {
          // If a saved/requested deviceId is stale or busy, fall back cleanly to ideal rear camera
          stream = await navigator.mediaDevices.getUserMedia(makeConstraints(undefined));
        }

        if (!isMountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0] || null;
        trackRef.current = track;

        // CRITICAL FIX for Galaxy S24 / iPhone / Pixel:
        // Re-enumerate devices *AFTER* getUserMedia permission is granted so ALL rear lenses appear!
        const discovered = await discoverRearLenses(track);

        const settings = track?.getSettings?.();
        const resolvedId = settings?.deviceId || requestedDeviceId || discovered[0]?.deviceId || '';
        setActiveDeviceId(resolvedId);
        activeDeviceIdRef.current = resolvedId;

        if (opts?.rememberPreference && resolvedId) {
          try {
            window.localStorage.setItem(storageKey, resolvedId);
          } catch {
            // ignore storage errors
          }
        }

        // Read track capabilities (hardware zoom, continuous focus, torch)
        let hwRange: { min: number; max: number; step: number } | null = null;
        let hasTorch = false;

        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as ExtendedMediaTrackCapabilities;
          const advanced: Record<string, unknown>[] = [];

          if (caps.focusMode && caps.focusMode.includes('continuous')) {
            advanced.push({ focusMode: 'continuous' });
          }

          if (
            caps.zoom &&
            typeof caps.zoom.min === 'number' &&
            typeof caps.zoom.max === 'number' &&
            caps.zoom.max > caps.zoom.min
          ) {
            hwRange = {
              min: Number(caps.zoom.min.toFixed(2)),
              max: Number(Math.min(caps.zoom.max, 6).toFixed(2)),
              step: caps.zoom.step && caps.zoom.step > 0 ? caps.zoom.step : 0.1,
            };
          }

          hasTorch = Boolean(caps.torch);

          if (advanced.length > 0) {
            try {
              await track.applyConstraints({
                advanced: advanced as unknown as MediaTrackConstraintSet[],
              });
            } catch {
              // ignore non-critical constraint failure
            }
          }
        }

        setHardwareZoomRange(hwRange);
        hardwareZoomRangeRef.current = hwRange;
        setTorchSupported(hasTorch);
        setTorchOn(false);

        const clampedZoom = Number(
          Math.max(hwRange?.min ?? 1, Math.min(4, desiredZoom)).toFixed(2)
        );
        setZoomState(clampedZoom);
        zoomRef.current = clampedZoom;
        await applyZoomToActiveTrack(clampedZoom, hwRange);

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play();
          setCameraReady(true);
          onStreamReadyRef.current?.(videoEl, stream);
        }

        if (opts?.noticeLabel) {
          showSwitchNotice(opts.noticeLabel);
        }
      } catch (err) {
        console.warn('Smart camera start error:', err);
        if (isMountedRef.current) {
          setCameraReady(false);
          setCameraError(
            'Camera permission was blocked or unavailable. Tap "Open Tab" above or allow camera access in browser settings.'
          );
        }
      } finally {
        isSwitchingStreamRef.current = false;
        if (isMountedRef.current) {
          setIsStarting(false);
        }
      }
    },
    [
      applyZoomToActiveTrack,
      discoverRearLenses,
      idealHeight,
      idealWidth,
      initialZoom,
      showSwitchNotice,
      stopCurrentStream,
      storageKey,
    ]
  );

  // Initial mount: open remembered lens if saved, otherwise ideal rear camera
  useEffect(() => {
    isMountedRef.current = true;
    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }

    let savedId: string | undefined;
    try {
      const stored = window.localStorage.getItem(storageKey);
      if (stored && stored.trim()) savedId = stored.trim();
    } catch {
      // ignore
    }

    void startStream({ deviceId: savedId, desiredZoom: initialZoom });

    return () => {
      isMountedRef.current = false;
      if (autoSwitchTimerRef.current) window.clearTimeout(autoSwitchTimerRef.current);
      if (switchNoticeTimerRef.current) window.clearTimeout(switchNoticeTimerRef.current);
      stopCurrentStream();
    };
  }, [initialZoom, startStream, stopCurrentStream, storageKey]);

  const activeLensIndex = useMemo(() => {
    if (rearLenses.length === 0) return 0;
    const idx = rearLenses.findIndex((l) => l.deviceId === activeDeviceId);
    return idx >= 0 ? idx : 0;
  }, [rearLenses, activeDeviceId]);

  const activeLens = rearLenses[activeLensIndex] || null;

  // Determine available zoom presets tailored to the user's actual phone hardware + rear lenses
  const zoomPresets = useMemo(() => {
    const hasUltraWide =
      (hardwareZoomRange && hardwareZoomRange.min <= 0.75) ||
      rearLenses.some((l) => l.role === 'ultrawide');
    const presets: number[] = [];
    if (hasUltraWide) presets.push(0.6);
    presets.push(1, 2, 3);
    return presets;
  }, [hardwareZoomRange, rearLenses]);

  const zoomMin = useMemo(() => {
    const hasUltraWideLens = rearLenses.some((l) => l.role === 'ultrawide');
    if (hardwareZoomRange && hardwareZoomRange.min < 1) return hardwareZoomRange.min;
    return hasUltraWideLens ? 0.6 : 1;
  }, [hardwareZoomRange, rearLenses]);

  const zoomMax = useMemo(() => {
    if (hardwareZoomRange && hardwareZoomRange.max >= 3) {
      return Math.min(5, hardwareZoomRange.max);
    }
    return 3.5;
  }, [hardwareZoomRange]);

  /**
   * Smart Zoom: automatically uses native multi-camera optical zoom on phones that support it
   * (Galaxy S24/S25 logical cam, iPhone 11-18 Dual/Triple cam), AND automatically switches to
   * the matching physical rear lens (Ultra-Wide/Macro or Telephoto/Lens 2) when crossing
   * zoom thresholds on phones that expose separate rear lenses!
   */
  const setZoom = useCallback(
    (targetZoom: number, immediateLensSwap = false) => {
      const clamped = Number(Math.max(zoomMin, Math.min(zoomMax, targetZoom)).toFixed(2));
      setZoomState(clamped);
      zoomRef.current = clamped;

      const lenses = rearLensesRef.current;
      const hw = hardwareZoomRangeRef.current;
      const current = lenses.find((l) => l.deviceId === activeDeviceIdRef.current) || lenses[0];

      // Check if we should auto-switch to a better physical rear lens for this zoom level
      let desiredLens: SmartLensInfo | undefined;
      if (lenses.length >= 2 && current) {
        const currentCoversUltraWide = Boolean(hw && hw.min <= 0.75);
        const currentCoversTelephoto = Boolean(
          hw && hw.max >= 3 && /triple|dual|auto/i.test(current.rawLabel)
        );

        if (clamped < 0.9 && !currentCoversUltraWide) {
          const ultra = lenses.find((l) => l.role === 'ultrawide');
          if (ultra && ultra.deviceId !== current.deviceId) {
            desiredLens = ultra;
          }
        } else if (clamped >= 1.95 && !currentCoversTelephoto) {
          const tele =
            lenses.find((l) => l.role === 'telephoto') ||
            lenses.find((l) => l.deviceId !== current.deviceId && l.role !== 'ultrawide');
          if (tele && tele.deviceId !== current.deviceId) {
            desiredLens = tele;
          }
        } else if (clamped >= 0.95 && clamped < 1.9 && current.role !== 'wide') {
          const main = [...lenses].sort((a, b) => scoreMainRearLens(b) - scoreMainRearLens(a))[0];
          if (main && main.deviceId !== current.deviceId) {
            desiredLens = main;
          }
        }
      }

      if (desiredLens && !isSwitchingStreamRef.current) {
        if (autoSwitchTimerRef.current) {
          window.clearTimeout(autoSwitchTimerRef.current);
          autoSwitchTimerRef.current = null;
        }

        const performSwap = () => {
          const postSwapZoom =
            desiredLens!.role === 'ultrawide'
              ? 1
              : desiredLens!.role === 'telephoto'
              ? Math.max(1, Number((clamped / 2).toFixed(2)))
              : clamped;
          void startStream({
            deviceId: desiredLens!.deviceId,
            desiredZoom: postSwapZoom,
            rememberPreference: false,
            noticeLabel: `Auto-switched to ${desiredLens!.shortLabel}`,
          });
        };

        if (immediateLensSwap) {
          performSwap();
          return;
        }

        // Apply digital/hardware zoom immediately for silky feel, then swap physical lens after pinch settles
        void applyZoomToActiveTrack(clamped);
        autoSwitchTimerRef.current = window.setTimeout(performSwap, 260);
        return;
      }

      if (autoSwitchTimerRef.current) {
        window.clearTimeout(autoSwitchTimerRef.current);
        autoSwitchTimerRef.current = null;
      }

      void applyZoomToActiveTrack(clamped);
    },
    [applyZoomToActiveTrack, startStream, zoomMax, zoomMin]
  );

  const switchToNextLens = useCallback(() => {
    const lenses = rearLensesRef.current;
    if (lenses.length < 2 || isSwitchingStreamRef.current) return;
    const curIdx = lenses.findIndex((l) => l.deviceId === activeDeviceIdRef.current);
    const nextIdx = (curIdx + 1 + lenses.length) % lenses.length;
    const nextLens = lenses[nextIdx];
    if (!nextLens) return;

    void startStream({
      deviceId: nextLens.deviceId,
      desiredZoom: 1,
      rememberPreference: true,
      noticeLabel: `Switched to ${nextLens.displayName}`,
    });
  }, [startStream]);

  const toggleTorch = useCallback(async () => {
    const track = trackRef.current;
    if (!track || !torchSupported) return;
    const nextState = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextState } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(nextState);
    } catch {
      // ignore if device rejects torch constraint
    }
  }, [torchOn, torchSupported]);

  const triggerFocus = useCallback(async (xPct = 50, yPct = 50) => {
    const id = Date.now();
    setFocusIndicator({ xPct, yPct, id });
    window.setTimeout(() => {
      setFocusIndicator((prev) => (prev && prev.id === id ? null : prev));
    }, 750);

    const track = trackRef.current;
    if (!track) return;

    try {
      const caps = (track.getCapabilities?.() || {}) as ExtendedMediaTrackCapabilities;
      const pointConstraint = {
        pointsOfInterest: [{ x: Math.max(0, Math.min(1, xPct / 100)), y: Math.max(0, Math.min(1, yPct / 100)) }],
      };
      if (caps.focusMode?.includes('single-shot')) {
        await track.applyConstraints({
          advanced: [
            { focusMode: 'single-shot', ...pointConstraint } as unknown as MediaTrackConstraintSet,
          ],
        });
      }
      if (caps.focusMode?.includes('continuous')) {
        window.setTimeout(async () => {
          try {
            await track.applyConstraints({
              advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
            });
          } catch {
            // ignore
          }
        }, 280);
      }
    } catch {
      // ignore unsupported focus modes
    }
  }, []);

  const restartCamera = useCallback(() => {
    void startStream({ deviceId: activeDeviceIdRef.current || undefined, desiredZoom: zoomRef.current });
  }, [startStream]);

  // Two-finger pinch-to-zoom handlers for the viewfinder container
  const handleTouchStart = useCallback((e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = zoomRef.current;
    }
  }, []);

  const handleTouchMove = useCallback(
    (e: React.TouchEvent<HTMLElement>) => {
      if (e.touches.length === 2 && pinchStartDistRef.current && pinchStartDistRef.current > 10) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const ratio = dist / pinchStartDistRef.current;
        const nextZoom = pinchStartZoomRef.current * ratio;
        setZoom(nextZoom, false);
      }
    },
    [setZoom]
  );

  const handleTouchEnd = useCallback((e: React.TouchEvent<HTMLElement>) => {
    if (e.touches.length < 2) {
      pinchStartDistRef.current = null;
    }
  }, []);

  const handleViewfinderTap = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const xPct = Math.round(((e.clientX - rect.left) / rect.width) * 100);
      const yPct = Math.round(((e.clientY - rect.top) / rect.height) * 100);
      void triggerFocus(xPct, yPct);
    },
    [triggerFocus]
  );

  /**
   * Captures the visible center ROI from the live video feed onto a canvas,
   * respecting any digital zoom fallback and capping output size for super-fast reading.
   */
  const captureCroppedCanvas = useCallback(
    (
      targetCanvas: HTMLCanvasElement,
      cropWidthFrac = 0.88,
      cropHeightFrac = 0.72,
      maxDimension = 900
    ): { width: number; height: number } | null => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return null;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const dScale = Math.max(1, digitalZoomScale);

      const srcW = Math.max(64, Math.floor((vw * cropWidthFrac) / dScale));
      const srcH = Math.max(64, Math.floor((vh * cropHeightFrac) / dScale));
      const srcX = Math.max(0, Math.floor((vw - srcW) / 2));
      const srcY = Math.max(0, Math.floor((vh - srcH) / 2));

      const scaleDown = Math.min(1, maxDimension / Math.max(srcW, srcH));
      const outW = Math.max(64, Math.round(srcW * scaleDown));
      const outH = Math.max(64, Math.round(srcH * scaleDown));

      targetCanvas.width = outW;
      targetCanvas.height = outH;
      const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(video, srcX, srcY, srcW, srcH, 0, 0, outW, outH);
      return { width: outW, height: outH };
    },
    [digitalZoomScale]
  );

  return {
    videoRef,
    cameraReady,
    isStarting,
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
    hasHardwareZoom: Boolean(hardwareZoomRange),
    torchSupported,
    torchOn,
    focusIndicator,
    lensSwitchNotice,
    setZoom,
    switchToNextLens,
    toggleTorch,
    triggerFocus,
    restartCamera,
    captureCroppedCanvas,
    viewfinderGestureProps: {
      onClick: handleViewfinderTap,
      onTouchStart: handleTouchStart,
      onTouchMove: handleTouchMove,
      onTouchEnd: handleTouchEnd,
    },
  };
}

import {
  Camera,
  CameraOff,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Smartphone,
  Upload,
  Volume2,
  VolumeX,
  Zap,
  ZapOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getDeviceToken, setDeviceToken } from '../lib/api';
import {
  captureCardFromVideo,
  compareGrayFrames,
  detectCardRegion,
  grabSmallGrayFrame,
  minHammingWithFlip,
  processUploadedFile,
  type CaptureFramingMode,
  type DetectedCardBounds,
} from '../lib/imageUtils';
import type { NavTab } from '../types';

interface LocalUploadItem {
  localId: string;
  clientCaptureId: string;
  mode: 'auto' | 'manual' | 'batch';
  frontDataUrl: string;
  fingerprint: string;
  fingerprint180: string;
  perspectiveCorrected: boolean;
  dimensions?: string;
  status: 'uploading' | 'queued' | 'failed' | 'duplicate';
  retries: number;
  error?: string;
  scanId?: string;
}

interface ScannerViewProps {
  onNavigate: (tab: NavTab) => void;
  onDevicePaired: (token: string, name: string) => void;
  pendingPairCode: string | null;
  onClearPairCode: () => void;
  socketConnected: boolean;
  onEmitScannerStatus: (status: {
    active: boolean;
    paused: boolean;
    mode: string;
    sessionCaptures: number;
    deviceName?: string;
  }) => void;
}

function playShutterChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.06);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.1);
    window.setTimeout(() => void ctx.close(), 180);
  } catch {
    // audio optional
  }
}

export function ScannerView({
  onNavigate,
  onDevicePaired,
  pendingPairCode,
  onClearPairCode,
  socketConnected,
  onEmitScannerStatus,
}: ScannerViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevGrayRef = useRef<Uint8Array | null>(null);
  const lastCaptureTimeRef = useRef<number>(0);
  const lastFingerprintsRef = useRef<Array<{ fp: string; fp180: string }>>([]);
  const stableStartRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [framingMode, setFramingMode] = useState<CaptureFramingMode>('warp');
  const [rotationDeg, setRotationDeg] = useState(0);
  const [cooldownMs, setCooldownMs] = useState(2200);

  const [detectedBounds, setDetectedBounds] = useState<DetectedCardBounds | null>(null);
  const [stabilityPct, setStabilityPct] = useState(0);
  const [scanStatusLabel, setScanStatusLabel] = useState('Camera stopped');
  const [uploads, setUploads] = useState<LocalUploadItem[]>([]);
  const [lastCapture, setLastCapture] = useState<{
    dataUrl: string;
    perspectiveCorrected: boolean;
    dimensions: string;
    fingerprint: string;
  } | null>(null);
  const [flashActive, setFlashActive] = useState(false);
  const [showOptions, setShowOptions] = useState(false);

  // Inline smartphone pairing form (triggered by QR URL ?pair=CODE)
  const [pairCodeInput, setPairCodeInput] = useState(pendingPairCode || '');
  const [deviceNameInput, setDeviceNameInput] = useState('Smartphone Scanner');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairedName, setPairedName] = useState<string | null>(
    getDeviceToken() ? 'Paired device' : null
  );

  useEffect(() => {
    if (pendingPairCode) setPairCodeInput(pendingPairCode);
  }, [pendingPairCode]);

  // Broadcast live scanner state to desktop dashboard over Socket.IO
  useEffect(() => {
    const queuedCount = uploads.filter((u) => u.status === 'queued').length;
    onEmitScannerStatus({
      active: cameraActive,
      paused,
      mode: 'auto',
      sessionCaptures: queuedCount,
      deviceName: pairedName || 'Browser Scanner',
    });
  }, [cameraActive, paused, uploads.length, pairedName, onEmitScannerStatus]);

  useEffect(() => {
    return () => {
      onEmitScannerStatus({
        active: false,
        paused: false,
        mode: 'auto',
        sessionCaptures: 0,
      });
    };
  }, []);

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairCodeInput.trim()) return;
    setPairBusy(true);
    setPairError(null);
    try {
      const res = await apiFetch<{ deviceToken: string; device: { deviceName: string } }>(
        '/api/devices/pair',
        {
          method: 'POST',
          body: JSON.stringify({ code: pairCodeInput.trim(), deviceName: deviceNameInput.trim() }),
        }
      );
      setDeviceToken(res.deviceToken);
      setPairedName(res.device.deviceName);
      onDevicePaired(res.deviceToken, res.device.deviceName);
      onClearPairCode();
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'Pairing failed.');
    } finally {
      setPairBusy(false);
    }
  };

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchOn(false);
    setTorchSupported(false);
    setStabilityPct(0);
    setDetectedBounds(null);
    setScanStatusLabel('Camera stopped');
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = useCallback(
    async (overrideDeviceId?: string) => {
      setCameraError(null);
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error(
            'Camera API requires HTTPS or localhost. You can still upload photos below.'
          );
        }
        stopCamera();
        const targetId = overrideDeviceId ?? selectedDeviceId;
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: targetId
            ? { deviceId: { exact: targetId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            : {
                facingMode: { ideal: 'environment' },
                width: { ideal: 1920 },
                height: { ideal: 1080 },
              },
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const track = stream.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorchSupported(Boolean(caps.torch));

        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const cams = allDevices.filter((d) => d.kind === 'videoinput');
        setDevices(cams);
        if (!targetId && track.getSettings().deviceId) {
          setSelectedDeviceId(track.getSettings().deviceId || '');
        }

        setCameraActive(true);
        setPaused(false);
        setScanStatusLabel('Align card inside frame');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to start camera.';
        setCameraError(msg);
        setScanStatusLabel('Camera unavailable');
      }
    },
    [selectedDeviceId, stopCamera]
  );

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  };

  const uploadScanItem = useCallback(async (item: LocalUploadItem, skipDup = false) => {
    setUploads((prev) =>
      prev.map((u) =>
        u.localId === item.localId
          ? { ...u, status: 'uploading', error: undefined, retries: u.retries + (u.status === 'failed' ? 1 : 0) }
          : u
      )
    );
    try {
      const res = await apiFetch<{ id: string }>('/api/scans/upload', {
        method: 'POST',
        body: JSON.stringify({
          frontImage: item.frontDataUrl,
          backImage: null,
          captureMode: item.mode,
          imageFingerprint: item.fingerprint,
          imageFingerprint180: item.fingerprint180,
          clientCaptureId: item.clientCaptureId,
          skipDuplicateCheck: skipDup,
          autoProcess: true,
        }),
      });
      setUploads((prev) =>
        prev.map((u) => (u.localId === item.localId ? { ...u, status: 'queued', scanId: res.id } : u))
      );
      setScanStatusLabel(`Transferred ${res.id} — AI queued`);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 409) {
        setUploads((prev) =>
          prev.map((u) =>
            u.localId === item.localId
              ? { ...u, status: 'duplicate', error: 'Duplicate card frame skipped.' }
              : u
          )
        );
        setScanStatusLabel('Same card detected — place next card');
      } else {
        setUploads((prev) =>
          prev.map((u) =>
            u.localId === item.localId
              ? {
                  ...u,
                  status: 'failed',
                  error: err instanceof Error ? err.message : 'Upload failed',
                }
              : u
          )
        );
        setScanStatusLabel('Upload paused — will retry on reconnect');
      }
    }
  }, []);

  // Automatic upload recovery when Socket.IO reconnects after a Wi-Fi blip
  const prevConnectedRef = useRef(socketConnected);
  useEffect(() => {
    if (!prevConnectedRef.current && socketConnected) {
      const failed = uploads.filter((u) => u.status === 'failed' && u.retries < 5);
      failed.forEach((item) => {
        void uploadScanItem(item, true);
      });
    }
    prevConnectedRef.current = socketConnected;
  }, [socketConnected, uploads, uploadScanItem]);

  const triggerCaptureFeedback = useCallback(() => {
    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 160);
    if (soundEnabled) playShutterChime();
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(35);
      } catch {
        // ignore vibrate errors
      }
    }
  }, [soundEnabled]);

  const performCapture = useCallback(
    async (isManual = false) => {
      const video = videoRef.current;
      if (!video || !video.videoWidth) return;

      const captured = captureCardFromVideo(video, {
        crop: detectedBounds,
        framingMode,
        rotateDeg: rotationDeg,
        quality: 0.89,
        maxDimension: 1600,
      });

      // Suppress stationary duplicates in automatic continuous mode (checks 0° and 180°)
      if (!isManual && captured.fingerprint) {
        const isDup = lastFingerprintsRef.current.some(
          (entry) => minHammingWithFlip(entry.fp, entry.fp180, captured.fingerprint) <= 6
        );
        if (isDup) {
          setScanStatusLabel('Same card detected — waiting for next card');
          return;
        }
      }

      triggerCaptureFeedback();
      const dims = `${captured.width}×${captured.height}`;
      setLastCapture({
        dataUrl: captured.dataUrl,
        perspectiveCorrected: captured.perspectiveCorrected,
        dimensions: dims,
        fingerprint: captured.fingerprint,
      });

      lastCaptureTimeRef.current = Date.now();
      if (captured.fingerprint) {
        lastFingerprintsRef.current = [
          { fp: captured.fingerprint, fp180: captured.fingerprint180 },
          ...lastFingerprintsRef.current,
        ].slice(0, 10);
      }

      const item: LocalUploadItem = {
        localId: `cap-${Date.now()}`,
        clientCaptureId: `cc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        mode: isManual ? 'manual' : 'auto',
        frontDataUrl: captured.dataUrl,
        fingerprint: captured.fingerprint,
        fingerprint180: captured.fingerprint180,
        perspectiveCorrected: captured.perspectiveCorrected,
        dimensions: dims,
        status: 'uploading',
        retries: 0,
      };
      setUploads((prev) => [item, ...prev].slice(0, 40));
      await uploadScanItem(item, isManual);
    },
    [
      detectedBounds,
      framingMode,
      rotationDeg,
      triggerCaptureFeedback,
      uploadScanItem,
    ]
  );

  // Continuous local edge + 4-corner quad + focus + stability loop (250ms; NEVER sends video frames to Gemini)
  useEffect(() => {
    if (!cameraActive || paused) {
      setStabilityPct(0);
      return;
    }

    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;

      const bounds = detectCardRegion(video);
      setDetectedBounds(bounds);

      const currentGray = grabSmallGrayFrame(video);
      const sim = compareGrayFrames(prevGrayRef.current, currentGray);
      prevGrayRef.current = currentGray;

      const elapsedSinceLast = Date.now() - lastCaptureTimeRef.current;
      if (elapsedSinceLast < cooldownMs) {
        setStabilityPct(0);
        stableStartRef.current = 0;
        const remain = Math.ceil((cooldownMs - elapsedSinceLast) / 1000);
        setScanStatusLabel(`Cooldown (${remain}s) — swap card`);
        return;
      }

      const sharpEnough = bounds.sharpness >= 18;
      if (bounds.found && sharpEnough && sim >= 0.9) {
        if (!stableStartRef.current) stableStartRef.current = Date.now();
        const holdMs = Date.now() - stableStartRef.current;
        const pct = Math.min(100, Math.round((holdMs / 800) * 100));
        setStabilityPct(pct);
        setScanStatusLabel(pct < 100 ? 'Locked · Holding steady…' : 'Capturing card');

        if (holdMs >= 800) {
          stableStartRef.current = 0;
          setStabilityPct(0);
          void performCapture(false);
        }
      } else {
        stableStartRef.current = 0;
        setStabilityPct(0);
        if (!bounds.found) {
          setScanStatusLabel('Place card on neutral mat');
        } else if (!sharpEnough) {
          setScanStatusLabel('Adjust focus / lighting');
        } else {
          setScanStatusLabel('Card moving — waiting to settle');
        }
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [cameraActive, paused, cooldownMs, performCapture]);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 40);

    for (let i = 0; i < files.length; i++) {
      try {
        const processed = await processUploadedFile(files[i]);
        const item: LocalUploadItem = {
          localId: `file-${Date.now()}-${i}`,
          clientCaptureId: `cc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`,
          mode: files.length > 1 ? 'batch' : 'manual',
          frontDataUrl: processed.dataUrl,
          fingerprint: processed.fingerprint,
          fingerprint180: processed.fingerprint180,
          perspectiveCorrected: false,
          status: 'uploading',
          retries: 0,
        };
        setUploads((prev) => [item, ...prev].slice(0, 40));
        await uploadScanItem(item, true);
      } catch (err) {
        setCameraError(err instanceof Error ? err.message : 'Could not read image file.');
      }
    }
  };

  const quadPointsStr = detectedBounds
    ? detectedBounds.corners.map((c) => `${c.x * 100},${c.y * 100}`).join(' ')
    : '';

  const overlayStrokeColor = !detectedBounds?.found
    ? '#60A5FA'
    : stabilityPct >= 50
      ? '#34D399'
      : detectedBounds.sharpness < 18
        ? '#FBBF24'
        : '#3B82F6';

  return (
    <div className="space-y-5">
      {/* Smartphone Pairing Banner when opened via QR code */}
      {(pendingPairCode || (!pairedName && pairCodeInput)) && (
        <form
          onSubmit={handlePairSubmit}
          className="rounded-lg border border-blue-500/40 bg-blue-950/20 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
        >
          <div className="flex items-start gap-3 flex-1">
            <Smartphone className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <p className="text-sm font-medium text-white">Pair this smartphone with aiSCAN server</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={pairCodeInput}
                  onChange={(e) => setPairCodeInput(e.target.value.toUpperCase())}
                  placeholder="6-char pairing code"
                  className="px-3 py-2 rounded-md bg-[#0D1117] border border-[#2C3648] text-sm font-mono text-white"
                  required
                />
                <input
                  value={deviceNameInput}
                  onChange={(e) => setDeviceNameInput(e.target.value)}
                  placeholder="Device name (e.g. Pixel 9)"
                  className="px-3 py-2 rounded-md bg-[#0D1117] border border-[#2C3648] text-sm text-white"
                  required
                />
              </div>
              {pairError && <p className="text-xs text-red-400">{pairError}</p>}
            </div>
          </div>
          <button
            type="submit"
            disabled={pairBusy}
            className="min-h-[44px] px-4 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium whitespace-nowrap disabled:opacity-50"
          >
            {pairBusy ? 'Pairing…' : 'Connect Device'}
          </button>
        </form>
      )}

      {pairedName && (
        <div className="text-xs text-emerald-400 flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Connected as {pairedName}</span>
        </div>
      )}

      {/* Hidden shared file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Main Layout: Full-width clean viewfinder until captures exist */}
      <div className={`grid gap-6 items-start ${uploads.length > 0 || lastCapture ? 'lg:grid-cols-12' : ''}`}>
        {/* Camera Viewport */}
        <section
          className={`rounded-xl border border-[#232B3A] bg-[#0B0F15] overflow-hidden ${
            uploads.length > 0 || lastCapture ? 'lg:col-span-8' : 'max-w-4xl w-full mx-auto'
          }`}
        >
          <div className="relative aspect-[4/3] sm:aspect-[16/10] bg-black flex items-center justify-center overflow-hidden">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-fill ${cameraActive ? 'block' : 'hidden'}`}
              style={{ transform: `rotate(${rotationDeg}deg)` }}
            />

            {/* Shutter Flash Feedback */}
            {flashActive && (
              <div className="pointer-events-none absolute inset-0 bg-white/35 transition-opacity" />
            )}

            {/* Live 4-Corner Perspective Quad SVG Overlay */}
            {cameraActive && (
              <div className="pointer-events-none absolute inset-0">
                <svg
                  className="w-full h-full"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                >
                  {detectedBounds && (
                    <>
                      <polygon
                        points={quadPointsStr}
                        fill={
                          detectedBounds.found
                            ? stabilityPct >= 50
                              ? 'rgba(52, 211, 153, 0.12)'
                              : 'rgba(59, 130, 246, 0.08)'
                            : 'none'
                        }
                        stroke={overlayStrokeColor}
                        strokeWidth="0.65"
                        strokeDasharray={detectedBounds.found ? undefined : '2 1.5'}
                      />
                      {detectedBounds.found &&
                        detectedBounds.corners.map((pt, idx) => (
                          <circle
                            key={idx}
                            cx={pt.x * 100}
                            cy={pt.y * 100}
                            r="1.15"
                            fill={overlayStrokeColor}
                          />
                        ))}
                    </>
                  )}
                </svg>

                {/* Live Stability Meter */}
                {stabilityPct > 0 && (
                  <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-52 space-y-1">
                    <div className="h-1.5 rounded-full bg-black/70 overflow-hidden">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-150"
                        style={{ width: `${stabilityPct}%` }}
                      />
                    </div>
                    <p className="text-center text-[11px] font-mono text-emerald-300 drop-shadow">
                      Stability {stabilityPct}%
                    </p>
                  </div>
                )}
              </div>
            )}

            {!cameraActive && (
              <div className="flex flex-col items-center justify-center text-center px-6 py-12 max-w-sm space-y-5">
                <div className="w-12 h-12 rounded-full bg-[#141923] border border-[#232B3A] flex items-center justify-center">
                  <Camera className="w-5 h-5 text-[#94A3B8]" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="font-display text-lg font-semibold text-white">
                    {cameraError ? 'Camera Unavailable' : 'Live Card Scanner'}
                  </h3>
                  <p className="text-sm text-[#8B98AB]">
                    {cameraError
                      ? cameraError
                      : 'Place a card flat on a neutral mat to capture automatically.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    onClick={() => void startCamera()}
                    className="min-h-[44px] px-5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center gap-2 transition-colors"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Start Camera</span>
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[44px] px-5 rounded-md border border-[#2C3648] bg-[#141923] hover:bg-[#1A2130] text-[#E2E8F0] text-sm font-medium flex items-center gap-2 transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    <span>Upload Photos</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Live Measured Vision Readout Bar */}
          {cameraActive && detectedBounds && (
            <div className="px-4 py-2 border-t border-[#1E2634] bg-[#10151E] grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
              <div>
                <span className="text-[#64748B]">Bounds: </span>
                <span className={detectedBounds.found ? 'text-emerald-400' : 'text-[#94A3B8]'}>
                  {detectedBounds.found ? 'Locked' : 'Searching'}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">Focus: </span>
                <span className={detectedBounds.sharpness >= 18 ? 'text-white' : 'text-amber-400'}>
                  {detectedBounds.sharpness}%
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">Tilt: </span>
                <span className="text-[#CBD5E1]">{detectedBounds.skewDeg}°</span>
              </div>
              <div className="text-right">
                <span className="text-[#64748B]">Quad: </span>
                <span className="text-[#CBD5E1]">
                  {Math.round(detectedBounds.perspectiveConfidence * 100)}%
                </span>
              </div>
            </div>
          )}

          {/* Scanner Status & Primary Thumb Controls */}
          <div className="p-4 border-t border-[#232B3A] bg-[#141923] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-medium text-[#E2E8F0] flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    cameraActive && !paused ? 'bg-emerald-500' : 'bg-[#64748B]'
                  }`}
                />
                <span>{scanStatusLabel}</span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {cameraActive && (
                  <>
                    <button
                      onClick={() => setPaused((p) => !p)}
                      className="min-h-[44px] px-3.5 rounded-md border border-[#2C3648] bg-[#1A2130] hover:bg-[#222B3D] text-xs font-medium text-white flex items-center gap-1.5"
                    >
                      {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      <span>{paused ? 'Resume' : 'Pause'}</span>
                    </button>

                    <button
                      onClick={() => void performCapture(true)}
                      className="min-h-[44px] px-5 rounded-md bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Capture Now</span>
                    </button>

                    <button
                      onClick={() => setSoundEnabled((s) => !s)}
                      className={`min-h-[44px] min-w-[44px] rounded-md border flex items-center justify-center ${
                        soundEnabled
                          ? 'border-blue-500/40 bg-blue-500/10 text-blue-300'
                          : 'border-[#2C3648] bg-[#1A2130] text-[#8B98AB]'
                      }`}
                      aria-label={soundEnabled ? 'Mute shutter chime' : 'Enable shutter chime'}
                    >
                      {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                    </button>

                    {torchSupported && (
                      <button
                        onClick={() => void toggleTorch()}
                        className={`min-h-[44px] min-w-[44px] rounded-md border flex items-center justify-center ${
                          torchOn
                            ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                            : 'border-[#2C3648] bg-[#1A2130] text-[#CBD5E1]'
                        }`}
                        aria-label="Toggle flash"
                      >
                        {torchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
                      </button>
                    )}

                    <button
                      onClick={() => setRotationDeg((r) => (r + 90) % 360)}
                      className="min-h-[44px] min-w-[44px] rounded-md border border-[#2C3648] bg-[#1A2130] text-[#CBD5E1] flex items-center justify-center"
                      aria-label="Rotate camera 90 degrees"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>

                    <button
                      onClick={stopCamera}
                      className="min-h-[44px] px-3 rounded-md border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs font-medium flex items-center gap-1.5"
                    >
                      <CameraOff className="w-3.5 h-3.5" />
                      <span>Stop</span>
                    </button>
                  </>
                )}

                <button
                  onClick={() => setShowOptions((v) => !v)}
                  className={`min-h-[40px] px-3 rounded-md border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    showOptions
                      ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
                      : 'border-[#232B3A] bg-[#0D1117] hover:bg-[#1A2130] text-[#94A3B8] hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Options</span>
                </button>

                <button
                  onClick={() => onNavigate('queue')}
                  className="min-h-[40px] px-2.5 text-xs font-medium text-[#8B98AB] hover:text-white transition-colors"
                >
                  Queue
                </button>
              </div>
            </div>

            {/* Collapsible Scanner Configuration Row */}
            {showOptions && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-[#1E2634] text-xs">
                <label className="flex flex-col gap-1 text-[#8B98AB]">
                  <span>Camera</span>
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      if (cameraActive) void startCamera(e.target.value);
                    }}
                    className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-xs"
                  >
                    <option value="">Default rear camera</option>
                    {devices.map((d, idx) => (
                      <option key={d.deviceId || idx} value={d.deviceId}>
                        {d.label || `Camera ${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[#8B98AB]">
                  <span>Framing &amp; Correction</span>
                  <select
                    value={framingMode}
                    onChange={(e) => setFramingMode(e.target.value as CaptureFramingMode)}
                    className="px-2.5 py-2 rounded bg-[#0D1117] border border-[#232B3A] text-white text-xs"
                  >
                    <option value="warp">Perspective Warp (4-corner)</option>
                    <option value="crop">Auto Bounding Crop</option>
                    <option value="full">Full Frame</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[#8B98AB]">
                  <span>Capture cooldown ({(cooldownMs / 1000).toFixed(1)}s)</span>
                  <input
                    type="range"
                    min={1000}
                    max={6000}
                    step={200}
                    value={cooldownMs}
                    onChange={(e) => setCooldownMs(Number(e.target.value))}
                    className="accent-blue-500 mt-2"
                  />
                </label>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Shown only once captures exist */}
        {(uploads.length > 0 || lastCapture) && (
          <div className="lg:col-span-4 space-y-4">
            {lastCapture && (
              <section className="rounded-xl border border-[#232B3A] bg-[#141923] p-3.5 flex items-center gap-3">
                <img
                  src={lastCapture.dataUrl}
                  alt="Last captured card"
                  className="w-16 h-22 rounded border border-[#232B3A] object-contain bg-[#0D1117] shrink-0"
                />
                <div className="min-w-0 text-xs space-y-1">
                  <p className="font-medium text-white">Last Capture</p>
                  <p className="text-[#94A3B8]">
                    {lastCapture.perspectiveCorrected ? 'Perspective rectified' : 'Cropped / original'}
                  </p>
                  <p className="font-mono text-[11px] text-[#64748B]">
                    {lastCapture.dimensions} · {lastCapture.fingerprint.slice(0, 8)}
                  </p>
                </div>
              </section>
            )}

            <section className="rounded-xl border border-[#232B3A] bg-[#141923] flex flex-col max-h-[520px]">
              <div className="px-4 py-3.5 border-b border-[#232B3A] flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-white">
                  Session Captures ({uploads.length})
                </h3>
                {uploads.some((u) => u.status === 'failed') && (
                  <button
                    onClick={() => {
                      uploads
                        .filter((u) => u.status === 'failed')
                        .forEach((u) => void uploadScanItem(u, true));
                    }}
                    className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry all</span>
                  </button>
                )}
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-[#1E2634]">
                {uploads.map((item) => (
                  <div key={item.localId} className="p-3 flex items-center gap-3">
                    <img
                      src={item.frontDataUrl}
                      alt="Card capture"
                      className="w-10 h-14 rounded object-cover border border-[#232B3A] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-white truncate">
                        {item.scanId || 'Uploading…'}
                      </p>
                      <p className="text-[11px] text-[#8B98AB]">
                        {item.mode === 'auto' ? 'Auto' : item.mode === 'batch' ? 'Batch' : 'Manual'}
                        {item.perspectiveCorrected ? ' · Warped' : ''}
                      </p>
                      {item.error && (
                        <p className="text-[11px] text-red-400 truncate mt-0.5">{item.error}</p>
                      )}
                    </div>
                    <div className="shrink-0">
                      {item.status === 'uploading' && (
                        <span className="text-xs text-blue-400">Sending…</span>
                      )}
                      {item.status === 'queued' && (
                        <span className="text-xs text-emerald-400">Queued</span>
                      )}
                      {item.status === 'duplicate' && (
                        <span className="text-xs text-amber-400">Skipped</span>
                      )}
                      {item.status === 'failed' && (
                        <button
                          onClick={() => void uploadScanItem(item, true)}
                          className="text-xs text-red-400 hover:text-red-300 underline"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

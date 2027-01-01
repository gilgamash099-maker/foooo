import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Image as ImageIcon,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  SlidersHorizontal,
  Smartphone,
  Upload,
  Volume2,
  VolumeX,
  X,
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
import type { CardRecord, NavTab } from '../types';

export interface ScannerToastEvent {
  nonce: number;
  kind: 'identified' | 'failed';
  card?: CardRecord;
  message?: string;
}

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
  lastToast: ScannerToastEvent | null;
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
  lastToast,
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
  const [visibleToast, setVisibleToast] = useState<ScannerToastEvent | null>(null);

  useEffect(() => {
    if (!lastToast) return;
    setVisibleToast(lastToast);
    const timer = window.setTimeout(() => {
      setVisibleToast((cur) => (cur?.nonce === lastToast.nonce ? null : cur));
    }, 3800);
    return () => window.clearTimeout(timer);
  }, [lastToast]);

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

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
        void videoRef.current.play().catch(() => {});
      }
    }
  }, [cameraActive]);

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

  const bracketColor = !detectedBounds?.found
    ? 'border-white/75'
    : stabilityPct >= 40
      ? 'border-emerald-400'
      : detectedBounds.sharpness < 18
        ? 'border-amber-400'
        : 'border-blue-400';

  const queuedCount = uploads.filter((u) => u.status === 'queued').length;
  const failedCount = uploads.filter((u) => u.status === 'failed').length;

  const shortStatus = paused
    ? 'Auto-scan paused'
    : stabilityPct > 0
      ? 'Hold steady…'
      : !detectedBounds?.found
        ? 'Place card inside frame'
        : detectedBounds.sharpness < 18
          ? 'Hold still to focus'
          : scanStatusLabel;

  return (
    <div className="space-y-5">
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

      {/* Full-Screen Distraction-Free Camera Overlay when Active */}
      {cameraActive && (
        <div className="fixed inset-0 z-50 bg-black flex flex-col select-none">
          {/* Live Edge-to-Edge Video Preview (aspect-ratio preserved, never squished) */}
          <div className="relative flex-1 overflow-hidden bg-black">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
              style={{ transform: `rotate(${rotationDeg}deg)` }}
            />

            {/* Shutter Flash */}
            {flashActive && (
              <div className="pointer-events-none absolute inset-0 bg-white/45 transition-opacity" />
            )}

            {/* Gentle Top Gradient Scrim */}
            <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/65 to-transparent" />

            {/* Minimal Top Bar */}
            <div
              className="absolute inset-x-0 top-0 flex items-center justify-between px-4 pt-4"
              style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}
            >
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/50 backdrop-blur-md text-xs font-medium text-white">
                <span
                  className={`w-2 h-2 rounded-full ${
                    paused ? 'bg-amber-400' : 'bg-emerald-400'
                  }`}
                />
                <span>{paused ? 'Manual' : 'Auto'}</span>
                {queuedCount > 0 && (
                  <span className="font-mono tabular-nums text-white/75">· {queuedCount}</span>
                )}
              </div>

              <button
                onClick={stopCamera}
                className="w-10 h-10 rounded-full bg-black/50 hover:bg-black/70 backdrop-blur-md text-white flex items-center justify-center transition-colors"
                aria-label="Close camera"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Brief Auto-Dismissing Identified Card Toast */}
            {visibleToast && (
              <div
                className="absolute inset-x-4 flex justify-center z-20 pointer-events-none"
                style={{ top: 'max(4.5rem, calc(env(safe-area-inset-top) + 3.5rem))' }}
              >
                {visibleToast.kind === 'identified' && visibleToast.card ? (
                  <div className="w-full max-w-sm rounded-2xl border border-emerald-400/35 bg-[#0D1117]/90 backdrop-blur-lg p-2.5 shadow-2xl flex items-center gap-3">
                    {visibleToast.card.frontImageUrl && (
                      <img
                        src={visibleToast.card.frontImageUrl}
                        alt={visibleToast.card.player}
                        className="w-10 h-14 rounded-lg object-cover border border-white/15 shrink-0"
                      />
                    )}
                    <div className="min-w-0 flex-1 text-left">
                      <p className="text-xs font-semibold text-white truncate">
                        {visibleToast.card.player}
                        {visibleToast.card.cardNumber ? ` #${visibleToast.card.cardNumber}` : ''}
                      </p>
                      <p className="text-[11px] text-[#CBD5E1] truncate mt-0.5">
                        {[
                          visibleToast.card.year,
                          [visibleToast.card.manufacturer, visibleToast.card.setName]
                            .filter(Boolean)
                            .join(' '),
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Identified'}
                      </p>
                      <p className="text-[11px] truncate mt-0.5 flex items-center gap-1.5">
                        <span
                          className={
                            visibleToast.card.parallel
                              ? 'text-blue-400 font-medium'
                              : 'text-[#8B98AB]'
                          }
                        >
                          {visibleToast.card.parallel ||
                            (visibleToast.card.refractor
                              ? 'Refractor'
                              : visibleToast.card.insertCard
                                ? 'Insert'
                                : 'Base')}
                        </span>
                        {visibleToast.card.serialNumber && (
                          <span className="font-mono text-amber-400">
                            {visibleToast.card.serialNumber}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="px-3.5 py-2 rounded-xl border border-red-400/35 bg-[#1B0E11]/90 backdrop-blur-lg text-xs text-red-200 shadow-xl">
                    {visibleToast.message || 'Could not read card — check Host'}
                  </div>
                )}
              </div>
            )}

            {/* Clean Center Card Corner-Bracket Guide */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-8 pb-16 pt-16">
              <div className="relative w-full max-w-[300px] sm:max-w-[340px] aspect-[2.5/3.5]">
                <span
                  className={`absolute top-0 left-0 w-9 h-9 border-t-[3px] border-l-[3px] rounded-tl-xl transition-colors ${bracketColor}`}
                />
                <span
                  className={`absolute top-0 right-0 w-9 h-9 border-t-[3px] border-r-[3px] rounded-tr-xl transition-colors ${bracketColor}`}
                />
                <span
                  className={`absolute bottom-0 left-0 w-9 h-9 border-b-[3px] border-l-[3px] rounded-bl-xl transition-colors ${bracketColor}`}
                />
                <span
                  className={`absolute bottom-0 right-0 w-9 h-9 border-b-[3px] border-r-[3px] rounded-br-xl transition-colors ${bracketColor}`}
                />
              </div>
            </div>

            {/* Floating Right-Edge Minimal Controls */}
            <div className="absolute right-3.5 bottom-24 flex flex-col gap-3">
              <button
                onClick={() => setPaused((p) => !p)}
                className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md text-white flex items-center justify-center transition-colors"
                aria-label={paused ? 'Resume auto scan' : 'Pause auto scan'}
              >
                {paused ? <Play className="w-4 h-4 ml-0.5" /> : <Pause className="w-4 h-4" />}
              </button>

              {torchSupported && (
                <button
                  onClick={() => void toggleTorch()}
                  className={`w-11 h-11 rounded-full backdrop-blur-md flex items-center justify-center transition-colors ${
                    torchOn
                      ? 'bg-amber-400 text-black'
                      : 'bg-black/55 hover:bg-black/75 text-white'
                  }`}
                  aria-label="Toggle flash"
                >
                  {torchOn ? <Zap className="w-4 h-4" /> : <ZapOff className="w-4 h-4" />}
                </button>
              )}

              <button
                onClick={() => setSoundEnabled((s) => !s)}
                className={`w-11 h-11 rounded-full backdrop-blur-md flex items-center justify-center transition-colors ${
                  soundEnabled
                    ? 'bg-black/55 hover:bg-black/75 text-white'
                    : 'bg-black/55 text-white/45'
                }`}
                aria-label={soundEnabled ? 'Mute shutter chime' : 'Enable shutter chime'}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>

              <button
                onClick={() => setShowOptions((v) => !v)}
                className={`w-11 h-11 rounded-full backdrop-blur-md flex items-center justify-center transition-colors ${
                  showOptions
                    ? 'bg-blue-600 text-white'
                    : 'bg-black/55 hover:bg-black/75 text-white'
                }`}
                aria-label="Scanner options"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>
            </div>

            {/* Subtle Floating Status Pill + Thin Stability Progress Line */}
            <div className="pointer-events-none absolute inset-x-0 bottom-5 flex flex-col items-center gap-2 px-6">
              <div className="px-3.5 py-1.5 rounded-full bg-black/55 backdrop-blur-md text-xs font-medium text-white">
                {shortStatus}
              </div>
              {stabilityPct > 0 && (
                <div className="w-36 h-1 rounded-full bg-white/25 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${stabilityPct}%` }}
                  />
                </div>
              )}
            </div>

            {/* Sleek Pop-Up Options Drawer inside camera */}
            {showOptions && (
              <div className="absolute inset-x-4 bottom-20 z-10 rounded-2xl border border-white/15 bg-[#10151E]/95 backdrop-blur-lg p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">Camera Options</span>
                  <button
                    onClick={() => setShowOptions(false)}
                    className="text-white/60 hover:text-white"
                    aria-label="Close options"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="flex flex-col gap-1 text-[#94A3B8]">
                    <span>Camera</span>
                    <select
                      value={selectedDeviceId}
                      onChange={(e) => {
                        setSelectedDeviceId(e.target.value);
                        if (cameraActive) void startCamera(e.target.value);
                      }}
                      className="px-2.5 py-2 rounded-lg bg-[#0D1117] border border-[#232B3A] text-white text-xs"
                    >
                      <option value="">Default rear camera</option>
                      {devices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[#94A3B8]">
                    <span>Correction</span>
                    <select
                      value={framingMode}
                      onChange={(e) => setFramingMode(e.target.value as CaptureFramingMode)}
                      className="px-2.5 py-2 rounded-lg bg-[#0D1117] border border-[#232B3A] text-white text-xs"
                    >
                      <option value="warp">Perspective Warp</option>
                      <option value="crop">Auto Crop</option>
                      <option value="full">Full Frame</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[#94A3B8]">
                    <span>Cooldown ({(cooldownMs / 1000).toFixed(1)}s)</span>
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

                <div className="flex items-center justify-between pt-2 border-t border-white/10">
                  <button
                    onClick={() => setRotationDeg((r) => (r + 90) % 360)}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white flex items-center gap-1.5"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>Rotate ({rotationDeg}°)</span>
                  </button>
                  {failedCount > 0 && (
                    <button
                      onClick={() => {
                        uploads
                          .filter((u) => u.status === 'failed')
                          .forEach((u) => void uploadScanItem(u, true));
                      }}
                      className="text-amber-400 hover:text-amber-300 flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry {failedCount} failed</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Pure Black Minimal Shutter Dock */}
          <div
            className="bg-black px-6 pt-4 pb-6 flex items-center justify-between shrink-0"
            style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
          >
            {/* Left: Last Capture Thumbnail OR Gallery Upload */}
            <div className="w-16 flex items-center justify-start">
              {lastCapture ? (
                <button
                  onClick={() => {
                    stopCamera();
                    onNavigate('dashboard');
                  }}
                  className="relative w-12 h-12 rounded-xl overflow-hidden border border-white/25 bg-[#141923]"
                  aria-label="View captured cards on Host"
                >
                  <img
                    src={lastCapture.dataUrl}
                    alt="Last capture"
                    className="w-full h-full object-cover"
                  />
                  {queuedCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-[10px] font-mono font-bold text-white flex items-center justify-center">
                      {queuedCount}
                    </span>
                  )}
                </button>
              ) : (
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                  aria-label="Upload photos"
                >
                  <ImageIcon className="w-5 h-5" />
                </button>
              )}
            </div>

            {/* Center: Native White Circular Shutter Button */}
            <button
              onClick={() => void performCapture(true)}
              className="w-[74px] h-[74px] rounded-full border-[4px] border-white p-1 flex items-center justify-center active:scale-95 transition-transform"
              aria-label="Capture card"
            >
              <span className="w-full h-full rounded-full bg-white block" />
            </button>

            {/* Right: Done -> Open Live Host */}
            <div className="w-16 flex items-center justify-end">
              <button
                onClick={() => {
                  stopCamera();
                  onNavigate('dashboard');
                }}
                className="w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
                aria-label="Finish and view Live Host"
              >
                <ArrowRight className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Idle Screen (Before Camera Opens) */}
      {(pendingPairCode || (!pairedName && pairCodeInput)) && (
        <form
          onSubmit={handlePairSubmit}
          className="max-w-xl mx-auto rounded-xl border border-blue-500/30 bg-blue-950/20 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
        >
          <div className="flex items-start gap-3 flex-1 min-w-0">
            <Smartphone className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1 min-w-0">
              <p className="text-sm font-medium text-white">Pair this phone</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={pairCodeInput}
                  onChange={(e) => setPairCodeInput(e.target.value.toUpperCase())}
                  placeholder="Pairing code"
                  className="px-3 py-2 rounded-md bg-[#0D1117] border border-[#2C3648] text-sm font-mono text-white"
                  required
                />
                <input
                  value={deviceNameInput}
                  onChange={(e) => setDeviceNameInput(e.target.value)}
                  placeholder="Phone name"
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
            {pairBusy ? 'Pairing…' : 'Pair'}
          </button>
        </form>
      )}

      {pairedName && (
        <div className="max-w-xl mx-auto text-xs text-emerald-400 flex items-center justify-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Connected as {pairedName}</span>
        </div>
      )}

      <div className={`grid gap-6 items-start ${uploads.length > 0 || lastCapture ? 'lg:grid-cols-12' : ''}`}>
        {/* Clean Idle Launch Panel */}
        <section
          className={`rounded-2xl border border-[#232B3A] bg-[#0B0F15] overflow-hidden ${
            uploads.length > 0 || lastCapture ? 'lg:col-span-8' : 'max-w-xl w-full mx-auto'
          }`}
        >
          <div className="px-6 py-16 flex flex-col items-center justify-center text-center space-y-5">
            <div className="w-14 h-14 rounded-full bg-[#141923] border border-[#232B3A] flex items-center justify-center">
              <Camera className="w-6 h-6 text-[#94A3B8]" />
            </div>
            <div className="space-y-1.5 max-w-xs">
              <h3 className="font-display text-xl font-semibold text-white">
                {cameraError ? 'Camera Unavailable' : 'Ready to Scan'}
              </h3>
              <p className="text-sm text-[#8B98AB]">
                {cameraError
                  ? cameraError
                  : 'Full-screen camera with automatic card capture.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                onClick={() => void startCamera()}
                className="min-h-[46px] px-6 rounded-full bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center gap-2 transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>Start Camera</span>
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[46px] px-5 rounded-full border border-[#2C3648] bg-[#141923] hover:bg-[#1A2130] text-[#E2E8F0] text-sm font-medium flex items-center gap-2 transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Upload</span>
              </button>
            </div>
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

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { CardModal } from './components/CardModal';
import { Layout } from './components/Layout';
import { LiveHostView } from './components/LiveHostView';
import { NetworkManagerView } from './components/NetworkManagerView';
import { ScannerView, type ScannerToastEvent } from './components/ScannerView';
import { apiFetch } from './lib/api';
import type {
  CardRecord,
  NavTab,
  QueueStatus,
  ScanRecord,
  ScannerTelemetry,
  StorageBox,
} from './types';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [pendingPairCode, setPendingPairCode] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  const [loading, setLoading] = useState(true);
  const [cards, setCards] = useState<CardRecord[]>([]);
  const [scans, setScans] = useState<ScanRecord[]>([]);
  const [boxes, setBoxes] = useState<StorageBox[]>([]);
  const [queueStatus, setQueueStatus] = useState<QueueStatus>({
    paused: false,
    activeScanId: null,
    pendingCount: 0,
    processingCount: 0,
    failedCount: 0,
    totalProcessedSession: 0,
  });
  const [activeScanners, setActiveScanners] = useState<ScannerTelemetry[]>([]);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [scannerToast, setScannerToast] = useState<ScannerToastEvent | null>(null);

  const [cardModal, setCardModal] = useState<{ mode: 'create' | 'edit'; cardId?: string } | null>(
    null
  );
  const socketRef = useRef<Socket | null>(null);

  // Detect smartphone QR landing URL (?mode=scanner&pair=CODE)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'scanner') {
      setActiveTab('scanner');
    }
    const pair = params.get('pair');
    if (pair) {
      setPendingPairCode(pair.trim().toUpperCase());
      setActiveTab('scanner');
    }
  }, []);

  const refreshCoreData = useCallback(async () => {
    try {
      const [cardList, scanList, boxList, qStatus] = await Promise.all([
        apiFetch<CardRecord[]>('/api/cards?sort=created_desc'),
        apiFetch<ScanRecord[]>('/api/scans'),
        apiFetch<StorageBox[]>('/api/boxes'),
        apiFetch<QueueStatus>('/api/queue/status'),
      ]);
      setCards(cardList);
      setScans(scanList);
      setBoxes(boxList);
      setQueueStatus(qStatus);
      setRefreshSignal((s) => s + 1);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshCoreData();
  }, [refreshCoreData]);

  const emitScannerStatus = useCallback(
    (status: {
      active: boolean;
      paused: boolean;
      mode: string;
      sessionCaptures: number;
      deviceName?: string;
    }) => {
      socketRef.current?.emit('scanner:status', status);
    },
    []
  );

  const connectSocket = useCallback(
    (deviceToken?: string) => {
      if (socketRef.current) {
        socketRef.current.disconnect();
      }
      const sock = io({
        transports: ['websocket', 'polling'],
        auth: deviceToken ? { deviceToken } : undefined,
      });

      sock.on('connect', () => setSocketConnected(true));
      sock.on('disconnect', () => setSocketConnected(false));

      const triggerRefresh = () => {
        void refreshCoreData();
      };

      sock.on('scan:created', triggerRefresh);
      sock.on('scan:deleted', triggerRefresh);
      sock.on('card:updated', triggerRefresh);
      sock.on('card:deleted', triggerRefresh);
      sock.on('device:updated', triggerRefresh);

      sock.on('card:created', (card: CardRecord) => {
        if (card && card.player) {
          setScannerToast({ nonce: Date.now(), kind: 'identified', card });
        }
        triggerRefresh();
      });

      sock.on('scan:updated', (payload: { scanStatus?: string; errorMessage?: string }) => {
        if (payload?.scanStatus === 'failed') {
          setScannerToast({
            nonce: Date.now(),
            kind: 'failed',
            message: 'Could not read card — retry on Host',
          });
        }
        triggerRefresh();
      });

      sock.on('queue:status', (qs: QueueStatus) => {
        setQueueStatus(qs);
      });
      sock.on('scanners:snapshot', (list: ScannerTelemetry[]) => {
        setActiveScanners(Array.isArray(list) ? list : []);
      });

      socketRef.current = sock;
      return sock;
    },
    [refreshCoreData]
  );

  useEffect(() => {
    const sock = connectSocket();
    return () => {
      sock.disconnect();
      socketRef.current = null;
    };
  }, [connectSocket]);

  const queuedCount = queueStatus.pendingCount + queueStatus.processingCount;

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      socketConnected={socketConnected}
      queuedCount={queuedCount}
    >
      {activeTab === 'dashboard' && (
        <LiveHostView
          cards={cards}
          scans={scans}
          queueStatus={queueStatus}
          activeScanners={activeScanners}
          socketConnected={socketConnected}
          loading={loading}
          onRefresh={() => void refreshCoreData()}
          onNavigate={setActiveTab}
          onSelectCard={(id) => setCardModal({ mode: 'edit', cardId: id })}
        />
      )}

      {activeTab === 'scanner' && (
        <ScannerView
          onNavigate={setActiveTab}
          onDevicePaired={(token) => connectSocket(token)}
          pendingPairCode={pendingPairCode}
          onClearPairCode={() => setPendingPairCode(null)}
          socketConnected={socketConnected}
          lastToast={scannerToast}
          onEmitScannerStatus={emitScannerStatus}
        />
      )}

      {activeTab === 'network' && <NetworkManagerView refreshSignal={refreshSignal} />}

      {cardModal && (
        <CardModal
          mode={cardModal.mode}
          cardId={cardModal.cardId}
          boxes={boxes}
          onClose={() => setCardModal(null)}
          onSaved={() => void refreshCoreData()}
        />
      )}
    </Layout>
  );
}

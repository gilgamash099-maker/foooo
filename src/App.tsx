import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { AnalyticsView } from './components/AnalyticsView';
import { CardModal } from './components/CardModal';
import { DashboardView } from './components/DashboardView';
import { DuplicatesView } from './components/DuplicatesView';
import { ExportsBackupView } from './components/ExportsBackupView';
import { InventoryView } from './components/InventoryView';
import { Layout } from './components/Layout';
import { NetworkManagerView } from './components/NetworkManagerView';
import { ReviewCenterView } from './components/ReviewCenterView';
import { ScanQueueView } from './components/ScanQueueView';
import { ScannerView } from './components/ScannerView';
import { SettingsView } from './components/SettingsView';
import { SortingCenterView } from './components/SortingCenterView';
import { ValuationView } from './components/ValuationView';
import { apiFetch } from './lib/api';
import type {
  DashboardSummary,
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

  const [dashboard, setDashboard] = useState<DashboardSummary | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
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

  const [reviewCardId, setReviewCardId] = useState<string | null>(null);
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
      const [dash, scanList, boxList, qStatus] = await Promise.all([
        apiFetch<DashboardSummary>('/api/dashboard'),
        apiFetch<ScanRecord[]>('/api/scans'),
        apiFetch<StorageBox[]>('/api/boxes'),
        apiFetch<QueueStatus>('/api/queue/status'),
      ]);
      setDashboard(dash);
      setScans(scanList);
      setBoxes(boxList);
      setQueueStatus(qStatus);
      setRefreshSignal((s) => s + 1);
    } finally {
      setDashboardLoading(false);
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
      sock.on('scan:updated', triggerRefresh);
      sock.on('scan:deleted', triggerRefresh);
      sock.on('card:created', triggerRefresh);
      sock.on('card:updated', triggerRefresh);
      sock.on('card:deleted', triggerRefresh);
      sock.on('box:updated', triggerRefresh);
      sock.on('device:updated', triggerRefresh);
      sock.on('queue:status', (qs: QueueStatus) => {
        setQueueStatus(qs);
      });
      sock.on('scanners:snapshot', (list: ScannerTelemetry[]) => {
        setActiveScanners(Array.isArray(list) ? list : []);
      });
      sock.on('stats:updated', (totals) => {
        setDashboard((prev) => (prev ? { ...prev, totals } : prev));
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

  const handleOpenReviewCard = (cardId: string) => {
    setReviewCardId(cardId);
    setActiveTab('review');
  };

  const pendingReviewCount = dashboard?.totals.pendingReview ?? 0;
  const queuedCount =
    (dashboard?.totals.queuedScans ?? 0) + (dashboard?.totals.processingScans ?? 0);

  return (
    <Layout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      socketConnected={socketConnected}
      pendingReviewCount={pendingReviewCount}
      queuedCount={queuedCount}
    >
      {activeTab === 'dashboard' && (
        <DashboardView
          data={dashboard}
          loading={dashboardLoading}
          onRefresh={() => void refreshCoreData()}
          onNavigate={setActiveTab}
          onSelectCardId={(id) => setCardModal({ mode: 'edit', cardId: id })}
          onOpenAddModal={() => setCardModal({ mode: 'create' })}
        />
      )}

      {activeTab === 'scanner' && (
        <ScannerView
          onNavigate={setActiveTab}
          onDevicePaired={(token) => connectSocket(token)}
          pendingPairCode={pendingPairCode}
          onClearPairCode={() => setPendingPairCode(null)}
          socketConnected={socketConnected}
          onEmitScannerStatus={emitScannerStatus}
        />
      )}

      {activeTab === 'queue' && (
        <ScanQueueView
          scans={scans}
          queueStatus={queueStatus}
          activeScanners={activeScanners}
          onRefresh={() => void refreshCoreData()}
          onNavigate={setActiveTab}
          onOpenReviewCard={handleOpenReviewCard}
        />
      )}

      {activeTab === 'review' && (
        <ReviewCenterView
          boxes={boxes}
          initialCardId={reviewCardId}
          onCardUpdated={() => void refreshCoreData()}
        />
      )}

      {activeTab === 'inventory' && (
        <InventoryView
          boxes={boxes}
          onOpenCard={(id) => setCardModal({ mode: 'edit', cardId: id })}
          onOpenAddModal={() => setCardModal({ mode: 'create' })}
          refreshSignal={refreshSignal}
          onMutated={() => void refreshCoreData()}
        />
      )}

      {activeTab === 'valuation' && (
        <ValuationView
          refreshSignal={refreshSignal}
          onMutated={() => void refreshCoreData()}
        />
      )}

      {activeTab === 'sorting' && (
        <SortingCenterView
          boxes={boxes}
          onRefresh={() => void refreshCoreData()}
        />
      )}

      {activeTab === 'duplicates' && (
        <DuplicatesView
          refreshSignal={refreshSignal}
          onMutated={() => void refreshCoreData()}
        />
      )}

      {activeTab === 'exports' && <ExportsBackupView />}

      {activeTab === 'analytics' && <AnalyticsView refreshSignal={refreshSignal} />}

      {activeTab === 'network' && <NetworkManagerView refreshSignal={refreshSignal} />}

      {activeTab === 'settings' && <SettingsView />}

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

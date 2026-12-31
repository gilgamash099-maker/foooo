export type NavTab =
  | 'dashboard'
  | 'scanner'
  | 'queue'
  | 'review'
  | 'inventory'
  | 'valuation'
  | 'sorting'
  | 'duplicates'
  | 'exports'
  | 'analytics'
  | 'network'
  | 'settings';

export interface StorageBox {
  id: string;
  box_code: string;
  box_name: string;
  sport: string;
  category: string;
  row_count: number;
  slots_per_row: number;
  description: string;
  location: string;
  created_at: string;
  cardCount?: number;
  totalQuantity?: number;
  totalValue?: number;
}

export interface PriceRecord {
  id: string;
  card_id: string;
  source: string;
  record_type: 'sold' | 'asking' | 'estimate';
  sale_price: number;
  shipping_price: number;
  condition: string;
  grade: string;
  sale_date: string;
  observed_at: string;
  match_confidence: string;
  source_url: string;
  notes: string;
}

export interface ScanImage {
  id: string;
  scan_id: string | null;
  card_id: string | null;
  image_type: 'front' | 'back' | 'detail';
  original_path: string;
  processed_path: string;
  image_fingerprint: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

export interface CardRecord {
  id: string;
  player: string;
  team: string;
  sport: string;
  league: string;
  year: number | null;
  manufacturer: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  rookie: boolean;
  insertCard: boolean;
  refractor: boolean;
  autograph: boolean;
  patch: boolean;
  memorabilia: boolean;
  serialNumber: string;
  cardType: string;
  condition: string;
  gradingCompany: string;
  grade: string;
  cornerNotes: string;
  edgeNotes: string;
  surfaceNotes: string;
  centeringNotes: string;
  damageNotes: string;
  quantity: number;
  purchaseCost: number;
  estimatedValue: number | null;
  conservativeValue: number | null;
  valueConfidence: string;
  identificationStatus: 'pending_review' | 'verified' | 'needs_attention' | 'rejected';
  overallConfidence: number;
  fieldConfidence: Record<string, number>;
  uncertainFields: string[];
  evidenceNotes: string;
  storageBoxId: string | null;
  storageRow: string;
  storageSlot: string;
  storageBox: {
    id: string;
    box_code: string;
    box_name: string;
    sport: string;
    category: string;
    location: string;
  } | null;
  notes: string;
  frontImageUrl: string | null;
  backImageUrl: string | null;
  images: ScanImage[];
  priceRecords: PriceRecord[];
  duplicateCandidates?: DuplicateCandidate[];
  createdAt: string;
  updatedAt: string;
}

export interface DuplicateCandidate {
  cardId: string;
  player: string;
  year: number | null;
  manufacturer: string;
  setName: string;
  cardNumber: string;
  parallel: string;
  serialNumber: string;
  quantity: number;
  matchType: 'exact_duplicate' | 'similar_variant';
  reason: string;
  hammingDistance: number | null;
  frontImageUrl: string | null;
}

export interface DuplicateGroup {
  pairKey: string;
  matchType: 'exact_duplicate' | 'similar_variant';
  reason: string;
  primary: CardRecord;
  candidate: CardRecord;
}

export interface ScanRecord {
  id: string;
  device_id: string | null;
  deviceName?: string | null;
  scan_status: 'queued' | 'processing' | 'completed' | 'needs_review' | 'failed';
  capture_mode: 'auto' | 'manual' | 'front_back' | 'batch';
  front_image_path: string;
  back_image_path: string;
  image_fingerprint: string;
  card_id: string | null;
  cardPlayer?: string | null;
  cardYear?: number | null;
  cardSetName?: string | null;
  cardNumber?: string | null;
  cardConfidence?: number | null;
  cardStatus?: string | null;
  error_message: string;
  attempts: number;
  created_at: string;
  processed_at: string | null;
}

export interface DashboardSummary {
  totals: {
    totalCards: number;
    totalQuantity: number;
    totalEstimatedValue: number;
    totalPurchaseCost: number;
    pendingReview: number;
    verifiedCards: number;
    gradedCards: number;
    valuedCards: number;
    totalScans: number;
    queuedScans: number;
    processingScans: number;
    failedScans: number;
    authorizedDevices: number;
    onlineDevices: number;
  };
  bySport: Array<{
    sport: string;
    cardCount: number;
    totalQuantity: number;
    totalCost: number;
    totalValue: number;
  }>;
  byGradingCompany: Array<{
    gradingCompany: string;
    cardCount: number;
    totalQuantity: number;
    totalCost: number;
    totalValue: number;
  }>;
  highestValueCards: Array<{
    id: string;
    player: string;
    year: number | null;
    manufacturer: string;
    set_name: string;
    card_number: string;
    sport: string;
    condition: string;
    grading_company: string;
    grade: string;
    estimated_value: number | null;
    frontImageUrl: string | null;
  }>;
  recentScans: ScanRecord[];
  snapshots: Array<{
    id: string;
    total_cards: number;
    total_quantity: number;
    total_estimated_value: number;
    total_purchase_cost: number;
    recorded_at: string;
  }>;
  aiConfigured: boolean;
}

export interface NetworkDevice {
  id: string;
  device_name: string;
  user_agent: string;
  authorized: number;
  is_online: number;
  last_connected: string;
  created_at: string;
}

export interface NetworkInfo {
  protocol: string;
  port: number;
  httpsEnabled: boolean;
  certificatesPresent: boolean;
  addresses: Array<{ interfaceName: string; address: string; isPrimary: boolean }>;
  primaryIp: string;
  localUrl: string;
  publicUrl: string;
  scannerUrl: string;
  devices: NetworkDevice[];
}

export interface QueueStatus {
  paused: boolean;
  activeScanId: string | null;
  pendingCount: number;
  processingCount: number;
  failedCount: number;
  totalProcessedSession: number;
}

export interface ScannerTelemetry {
  socketId: string;
  deviceId: string | null;
  deviceName: string;
  active: boolean;
  paused: boolean;
  mode: string;
  sessionCaptures: number;
  timestamp: string;
}


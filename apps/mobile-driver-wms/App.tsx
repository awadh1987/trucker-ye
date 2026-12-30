import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as SQLite from 'expo-sqlite';
import * as Location from 'expo-location';
import { CameraView, useCameraPermissions } from 'expo-camera';
import Svg, { Path } from 'react-native-svg';
import {
  Barcode,
  Camera,
  CheckCircle2,
  CloudOff,
  CloudUpload,
  Compass,
  ExternalLink,
  Globe,
  Home,
  MapPin,
  Package,
  PenTool,
  Phone,
  RefreshCw,
  ShieldCheck,
  Truck,
  Wifi,
  WifiOff,
} from 'lucide-react-native';

type AppTab = 'HOME' | 'DRIVER' | 'SHIPPER' | 'WAREHOUSE' | 'EPOD';
type Locale = 'en' | 'ar';
type AvailabilityStatus =
  | 'AVAILABLE_NOW'
  | 'AVAILABLE_SOON'
  | 'EN_ROUTE_LOADED'
  | 'NOT_AVAILABLE'
  | 'MAINTENANCE';
type UomUnit = 'EA' | 'BOX' | 'CASE' | 'PALLET';

interface SkuSpec {
  itemId: string;
  skuCode: string;
  barcode: string;
  nameEn: string;
  nameAr: string;
  eaPerBox: number;
  boxPerCase: number;
  casePerPallet: number;
  unitWeightKg: number;
}

interface GpsQueueRow {
  id: number;
  vehicle_id: string;
  shipment_id: string | null;
  lat: number;
  lng: number;
  speed_mph: number;
  heading_deg: number;
  reefer_temp_c: number | null;
  recorded_at: string;
  synced: number;
}

interface EpodQueueRow {
  id: number;
  shipment_id: string;
  doc_type: string;
  image_uri: string;
  seal_number: string;
  receiver_name: string;
  signature_svg_path: string;
  captured_at: string;
  synced: number;
}

interface AsnScanQueueRow {
  id: number;
  client_event_id: string;
  warehouse_id: string;
  zone_id: string | null;
  item_id: string | null;
  scanned_by_user_id: string | null;
  shipment_id: string | null;
  sku_code: string;
  barcode: string;
  uom: UomUnit;
  quantity: number;
  base_ea_qty: number;
  lot_number: string | null;
  scanned_at: string;
  synced: number;
}

interface TruckStatusQueueRow {
  id: number;
  client_event_id: string;
  truck_id: string;
  availability_status: AvailabilityStatus;
  latitude: number | null;
  longitude: number | null;
  speed_kmh: number | null;
  heading_deg: number | null;
  reason_note: string | null;
  recorded_at: string;
  synced: number;
}

interface MarketSummary {
  trucksCount: number;
  shipmentsCount: number;
  fxSar: number;
  fxYerAden: number;
  fxYerSanaa: number;
  featuredLoads: { ref: string; route: string; rateUsd: number; status: string }[];
  featuredTrucks: { plate: string; city: string; type: string; status: string }[];
}

interface TrackedShipmentInfo {
  token: string;
  routeEn: string;
  routeAr: string;
  status: string;
  lat: number;
  lng: number;
  speedKmh: number;
  reeferC: string;
  etaEn: string;
}

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL || 'https://api.trucker-ye.online';
const WEB_BASE_URL = 'https://trucker-ye.online';
const SUPPORT_PHONE = '+967736735733';

interface MobileAuthSession {
  accessToken: string;
  userId: string;
  tenantId: string | null;
  tenantSlug: string | null;
  role: string;
  fullName: string;
  email: string;
  signedInAt: string;
}

const DEFAULT_VEHICLE_LABEL = 'TRK-YE-1042';
const DEFAULT_SHIPMENT_LABEL = 'SHP-2026-8841';
const DEFAULT_VEHICLE_ID = '11111111-1111-4111-8111-111111111042';
const DEFAULT_SHIPMENT_ID = '22222222-2222-4222-8222-222222228841';
const DEFAULT_ZONE_ID = '33333333-3333-4333-8333-333333330001';

const FALLBACK_MARKET: MarketSummary = {
  trucksCount: 14,
  shipmentsCount: 18,
  fxSar: 3.75,
  fxYerAden: 2050,
  fxYerSanaa: 535,
  featuredLoads: [
    { ref: 'SHP-2026-8841', route: "Aden Port -> Sana'a", rateUsd: 1450, status: 'EN_ROUTE' },
    { ref: 'SHP-2026-8842', route: 'Hodeidah -> Riyadh', rateUsd: 3800, status: 'OPEN_FOR_BIDS' },
    { ref: 'SHP-2026-8843', route: 'Salalah -> Mukalla', rateUsd: 2250, status: 'DISPATCHED' },
  ],
  featuredTrucks: [
    { plate: 'YE-ADE-77402', city: 'Aden Port', type: 'REEFER_CHILLED', status: 'AVAILABLE_NOW' },
    { plate: 'SA-RUH-90418', city: 'Al Wadeeah', type: 'FLATBED_12M', status: 'EN_ROUTE_LOADED' },
    { plate: 'YE-SAH-55109', city: "Sana'a Hub", type: 'CURTAINSIDER', status: 'AVAILABLE_SOON' },
  ],
};

const WAREHOUSES = [
  { id: '55555555-5555-4555-8555-555555550001', code: 'WH-ADN-01', en: 'Aden Port Free Zone', ar: 'المنطقة الحرة بميناء عدن' },
  { id: '55555555-5555-4555-8555-555555550002', code: 'WH-SAH-02', en: "Sana'a Central Hub", ar: 'المستودع المركزي - صنعاء' },
  { id: '55555555-5555-4555-8555-555555550003', code: 'WH-WDH-03', en: 'Al Wadeeah Cross-Dock', ar: 'منصة عبور منفذ الوديعة' },
];

const SKU_CATALOG: SkuSpec[] = [
  {
    itemId: '66666666-6666-4666-8666-666666660001',
    skuCode: 'MED-IV-500',
    barcode: '6291041500012',
    nameEn: 'Sterile IV Saline Pack (500ml)',
    nameAr: 'محلول وريدي معقم (500 مل)',
    eaPerBox: 12,
    boxPerCase: 4,
    casePerPallet: 24,
    unitWeightKg: 0.55,
  },
  {
    itemId: '66666666-6666-4666-8666-666666660002',
    skuCode: 'FOOD-FLR-25',
    barcode: '6291041500029',
    nameEn: 'Fortified Wheat Flour Sack',
    nameAr: 'أكياس دقيق قمح مدعم',
    eaPerBox: 1,
    boxPerCase: 2,
    casePerPallet: 20,
    unitWeightKg: 25.0,
  },
  {
    itemId: '66666666-6666-4666-8666-666666660003',
    skuCode: 'SOLAR-INV-5K',
    barcode: '6291041500036',
    nameEn: 'Hybrid Solar Inverter 5kW',
    nameAr: 'عاكس طاقة شمسية هجين 5 كيلوواط',
    eaPerBox: 1,
    boxPerCase: 2,
    casePerPallet: 12,
    unitWeightKg: 14.2,
  },
];

const AVAILABILITY_OPTIONS: {
  code: AvailabilityStatus;
  en: string;
  ar: string;
  accent: string;
  bg: string;
}[] = [
  {
    code: 'AVAILABLE_NOW',
    en: 'Available Now',
    ar: 'متاح الآن',
    accent: '#10B981',
    bg: '#ECFDF5',
  },
  {
    code: 'AVAILABLE_SOON',
    en: 'Available Soon',
    ar: 'متاح قريباً',
    accent: '#0284C7',
    bg: '#F0F9FF',
  },
  {
    code: 'EN_ROUTE_LOADED',
    en: 'En Route Loaded',
    ar: 'في الطريق (محمّل)',
    accent: '#1D4ED8',
    bg: '#EFF6FF',
  },
  {
    code: 'NOT_AVAILABLE',
    en: 'Not Available',
    ar: 'غير متاح',
    accent: '#475569',
    bg: '#F1F5F9',
  },
  {
    code: 'MAINTENANCE',
    en: 'Maintenance',
    ar: 'صيانة',
    accent: '#B45309',
    bg: '#FFFBEB',
  },
];

function convertToBaseEa(sku: SkuSpec, uom: UomUnit, qty: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  switch (uom) {
    case 'EA':
      return Math.round(qty);
    case 'BOX':
      return Math.round(qty * sku.eaPerBox);
    case 'CASE':
      return Math.round(qty * sku.eaPerBox * sku.boxPerCase);
    case 'PALLET':
      return Math.round(qty * sku.eaPerBox * sku.boxPerCase * sku.casePerPallet);
  }
}

function createClientEventId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
  return `${prefix}-${Date.now()}-${rand}`;
}

export default function App() {
  const [locale, setLocale] = useState<Locale>('en');
  const [activeTab, setActiveTab] = useState<AppTab>('DRIVER');
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [dbReady, setDbReady] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<string>('');
  const [authSession, setAuthSession] = useState<MobileAuthSession | null>(null);
  const [loginIdentifier, setLoginIdentifier] = useState<string>('');
  const [loginPassword, setLoginPassword] = useState<string>('');
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string>('');

  // Marketplace & Shipper live views
  const [market, setMarket] = useState<MarketSummary>(FALLBACK_MARKET);
  const [loadingMarket, setLoadingMarket] = useState<boolean>(false);
  const [trackingInput, setTrackingInput] = useState<string>('TRK-8841');
  const [trackedInfo, setTrackedInfo] = useState<TrackedShipmentInfo>({
    token: 'TRK-8841',
    routeEn: "Aden Port -> Sana'a Central Hub",
    routeAr: 'ميناء عدن -> مستودع صنعاء المركزي',
    status: 'IN_TRANSIT',
    lat: 13.5795,
    lng: 44.0209,
    speedKmh: 68,
    reeferC: '2.4°C',
    etaEn: '3h 40m remaining',
  });

  // Driver state
  const [vehicleId] = useState<string>(DEFAULT_VEHICLE_ID);
  const [shipmentId] = useState<string>(DEFAULT_SHIPMENT_ID);
  const [status, setStatus] = useState<AvailabilityStatus>('AVAILABLE_NOW');
  const [gpsBroadcastOn, setGpsBroadcastOn] = useState<boolean>(true);
  const [lastCoord, setLastCoord] = useState<{ lat: number; lng: number; speedMph: number }>({
    lat: 12.7855,
    lng: 45.0187,
    speedMph: 42.5,
  });
  const [reeferTempC, setReeferTempC] = useState<string>('2.4');
  const [sealNumber, setSealNumber] = useState<string>('SL-ADN-99421');
  const [receiverName, setReceiverName] = useState<string>('Tariq Al-Mansoor');
  const [capturedPhotoUri, setCapturedPhotoUri] = useState<string>('');
  const [signaturePaths, setSignaturePaths] = useState<string[]>([]);
  const currentStrokeRef = useRef<string>('');

  // Warehouse state
  const [warehouseId, setWarehouseId] = useState<string>(WAREHOUSES[0].id);
  const [barcodeInput, setBarcodeInput] = useState<string>(SKU_CATALOG[0].barcode);
  const [selectedUom, setSelectedUom] = useState<UomUnit>('PALLET');
  const [scanQuantity, setScanQuantity] = useState<string>('2');

  // Camera modal state (used for both Seal/BOL photo & ASN barcode scan)
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [cameraModalMode, setCameraModalMode] = useState<'NONE' | 'BOL_PHOTO' | 'BARCODE'>('NONE');
  const cameraRef = useRef<CameraView | null>(null);

  // SQLite queues
  const dbRef = useRef<SQLite.SQLiteDatabase | null>(null);
  const [gpsQueue, setGpsQueue] = useState<GpsQueueRow[]>([]);
  const [epodQueue, setEpodQueue] = useState<EpodQueueRow[]>([]);
  const [asnQueue, setAsnQueue] = useState<AsnScanQueueRow[]>([]);
  const [statusQueue, setStatusQueue] = useState<TruckStatusQueueRow[]>([]);

  const isRTL = locale === 'ar';
  const t = useCallback((en: string, ar: string) => (locale === 'ar' ? ar : en), [locale]);

  const openWebUrl = useCallback(
    async (url: string) => {
      try {
        await Linking.openURL(url);
      } catch {
        setBannerMsg(t(`Open ${url} in your browser.`, `افتح ${url} في المتصفح.`));
      }
    },
    [t]
  );

  const refreshMarketOverview = useCallback(async () => {
    if (!isOnline) return;
    setLoadingMarket(true);
    try {
      const res = await fetch(`${WEB_BASE_URL}/api/v2/marketplace/overview`);
      if (res.ok) {
        const json = (await res.json()) as {
          trucks?: Array<{ plate?: string; city_en?: string; type?: string; status?: string }>;
          shipments?: Array<{ ref?: string; route?: string; rate?: number; status?: string }>;
          fxRates?: { SAR?: number; YER_ADEN?: number; YER_SANAA?: number };
        };
        setMarket({
          trucksCount: Array.isArray(json.trucks) ? json.trucks.length : FALLBACK_MARKET.trucksCount,
          shipmentsCount: Array.isArray(json.shipments)
            ? json.shipments.length
            : FALLBACK_MARKET.shipmentsCount,
          fxSar: Number(json.fxRates?.SAR || FALLBACK_MARKET.fxSar),
          fxYerAden: Number(json.fxRates?.YER_ADEN || FALLBACK_MARKET.fxYerAden),
          fxYerSanaa: Number(json.fxRates?.YER_SANAA || FALLBACK_MARKET.fxYerSanaa),
          featuredLoads: Array.isArray(json.shipments) && json.shipments.length > 0
            ? json.shipments.slice(0, 3).map((s) => ({
                ref: String(s.ref || 'SHP'),
                route: String(s.route || 'Yemen Corridor'),
                rateUsd: Math.round(Number(s.rate || 150000) / 100),
                status: String(s.status || 'OPEN'),
              }))
            : FALLBACK_MARKET.featuredLoads,
          featuredTrucks: Array.isArray(json.trucks) && json.trucks.length > 0
            ? json.trucks.slice(0, 3).map((tr) => ({
                plate: String(tr.plate || 'TRK-YE'),
                city: String(tr.city_en || 'Aden Port'),
                type: String(tr.type || 'FLATBED_12M'),
                status: String(tr.status || 'AVAILABLE_NOW'),
              }))
            : FALLBACK_MARKET.featuredTrucks,
        });
      }
    } catch {
      // Retain offline/cached corridor snapshot
    } finally {
      setLoadingMarket(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void refreshMarketOverview();
  }, [refreshMarketOverview]);

  const handleLookupTracking = async () => {
    const clean = trackingInput.trim().toUpperCase();
    if (!clean) return;
    if (!isOnline) {
      setBannerMsg(
        t('Offline — showing cached GPS corridor snapshot.', 'غير متصل — عرض آخر موقع GPS محفوظ.')
      );
      return;
    }
    try {
      const res = await fetch(`${API_BASE_URL}/v2/tracking/public/${encodeURIComponent(clean)}`);
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        setTrackedInfo({
          token: clean,
          routeEn: String(data.route_en || trackedInfo.routeEn),
          routeAr: String(data.route_ar || trackedInfo.routeAr),
          status: String(data.status || 'IN_TRANSIT'),
          lat: Number(data.latitude || lastCoord.lat),
          lng: Number(data.longitude || lastCoord.lng),
          speedKmh: Math.round(Number(data.speed_kmh || lastCoord.speedMph * 1.609)),
          reeferC: `${reeferTempC || '2.4'}°C`,
          etaEn: String(data.eta || 'Live GPS active'),
        });
        setBannerMsg(t(`Loaded live telemetry for ${clean}.`, `تم تحديث تتبع ${clean}.`));
      } else {
        setBannerMsg(
          t(`Showing cached corridor telemetry for ${clean}.`, `عرض بيانات الممر المحفوظة لـ ${clean}.`)
        );
      }
    } catch {
      setBannerMsg(
        t(`Network unavailable — cached telemetry shown for ${clean}.`, `الشبكة غير متاحة — عرض البيانات المحفوظة.`)
      );
    }
  };

  const [pendingTotal, setPendingTotal] = useState<number>(0);

  const refreshQueues = useCallback(async () => {
    const db = dbRef.current;
    if (!db) return;
    const [gpsRows, epodRows, asnRows, statusRows, gpsCnt, epodCnt, asnCnt, statusCnt] = await Promise.all([
      db.getAllAsync<GpsQueueRow>('SELECT * FROM gps_ping_queue ORDER BY id DESC LIMIT 25'),
      db.getAllAsync<EpodQueueRow>('SELECT * FROM epod_queue ORDER BY id DESC LIMIT 25'),
      db.getAllAsync<AsnScanQueueRow>('SELECT * FROM asn_scan_queue ORDER BY id DESC LIMIT 25'),
      db.getAllAsync<TruckStatusQueueRow>('SELECT * FROM truck_status_queue ORDER BY id DESC LIMIT 25'),
      db.getFirstAsync<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM gps_ping_queue WHERE synced = 0'),
      db.getFirstAsync<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM epod_queue WHERE synced = 0'),
      db.getFirstAsync<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM asn_scan_queue WHERE synced = 0'),
      db.getFirstAsync<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM truck_status_queue WHERE synced = 0'),
    ]);
    setGpsQueue(gpsRows);
    setEpodQueue(epodRows);
    setAsnQueue(asnRows);
    setStatusQueue(statusRows);
    // FE-002: True unsynced total instead of LIMIT 25 truncation
    setPendingTotal(
      Number(gpsCnt?.cnt ?? 0) +
        Number(epodCnt?.cnt ?? 0) +
        Number(asnCnt?.cnt ?? 0) +
        Number(statusCnt?.cnt ?? 0)
    );
  }, []);

  // Initialize SQLite offline tables
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const db = await SQLite.openDatabaseAsync('trucker_offline_v2.db');
        await db.execAsync(`
          PRAGMA journal_mode = WAL;
          CREATE TABLE IF NOT EXISTS gps_ping_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            vehicle_id TEXT NOT NULL,
            shipment_id TEXT,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            speed_mph REAL NOT NULL,
            heading_deg REAL NOT NULL,
            reefer_temp_c REAL,
            recorded_at TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS epod_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            shipment_id TEXT NOT NULL,
            doc_type TEXT NOT NULL,
            image_uri TEXT NOT NULL,
            seal_number TEXT NOT NULL,
            receiver_name TEXT NOT NULL,
            signature_svg_path TEXT NOT NULL,
            captured_at TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS asn_scan_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_event_id TEXT NOT NULL UNIQUE,
            warehouse_id TEXT NOT NULL,
            zone_id TEXT,
            item_id TEXT,
            scanned_by_user_id TEXT,
            shipment_id TEXT,
            sku_code TEXT NOT NULL,
            barcode TEXT NOT NULL,
            uom TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            base_ea_qty INTEGER NOT NULL,
            lot_number TEXT DEFAULT 'DEFAULT',
            scanned_at TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS truck_status_queue (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_event_id TEXT NOT NULL UNIQUE,
            truck_id TEXT NOT NULL,
            availability_status TEXT NOT NULL,
            latitude REAL,
            longitude REAL,
            speed_kmh REAL,
            heading_deg REAL,
            reason_note TEXT,
            recorded_at TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS mobile_auth_session (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            access_token TEXT NOT NULL,
            user_id TEXT NOT NULL,
            tenant_id TEXT,
            tenant_slug TEXT,
            role TEXT NOT NULL,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL,
            signed_in_at TEXT NOT NULL
          );
        `);
        for (const alterSql of [
          'ALTER TABLE asn_scan_queue ADD COLUMN zone_id TEXT',
          'ALTER TABLE asn_scan_queue ADD COLUMN item_id TEXT',
          'ALTER TABLE asn_scan_queue ADD COLUMN scanned_by_user_id TEXT',
          'ALTER TABLE asn_scan_queue ADD COLUMN shipment_id TEXT',
          "ALTER TABLE asn_scan_queue ADD COLUMN lot_number TEXT DEFAULT 'DEFAULT'",
        ]) {
          try {
            await db.execAsync(alterSql);
          } catch {
            // Column already exists on upgraded databases
          }
        }
        if (!active) return;
        dbRef.current = db;
        setDbReady(true);
        const savedSession = await db.getFirstAsync<{
          access_token: string;
          user_id: string;
          tenant_id: string | null;
          tenant_slug: string | null;
          role: string;
          full_name: string;
          email: string;
          signed_in_at: string;
        }>('SELECT * FROM mobile_auth_session WHERE id = 1');
        if (savedSession && savedSession.access_token && active) {
          setAuthSession({
            accessToken: savedSession.access_token,
            userId: savedSession.user_id,
            tenantId: savedSession.tenant_id,
            tenantSlug: savedSession.tenant_slug,
            role: savedSession.role,
            fullName: savedSession.full_name,
            email: savedSession.email,
            signedInAt: savedSession.signed_in_at,
          });
        }
        await refreshQueues();
      } catch (err) {
        setBannerMsg(
          t(
            `SQLite initialization error: ${String(err)}`,
            `خطأ في تهيئة قاعدة البيانات المحلية: ${String(err)}`
          )
        );
      }
    })();
    return () => {
      active = false;
    };
    // FE-002: Do not re-init SQLite tables on language toggle
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshQueues]);

  // Queue a real GPS ping into SQLite (FE-002: never fabricate random coordinates)
  const recordGpsPing = useCallback(async () => {
    const db = dbRef.current;
    if (!db) return;

    let lat: number;
    let lng: number;
    let speedMph = 0.0;
    let headingDeg = 0.0;

    try {
      const { status: locStatus } = await Location.requestForegroundPermissionsAsync();
      if (locStatus !== 'granted') {
        setBannerMsg(
          t(
            'Location permission denied. Enable GPS to record telemetry.',
            'تم رفض إذن الموقع. فعّل GPS لتسجيل الإحداثيات.'
          )
        );
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      lat = Number(pos.coords.latitude.toFixed(6));
      lng = Number(pos.coords.longitude.toFixed(6));
      speedMph =
        pos.coords.speed && pos.coords.speed > 0
          ? Number((pos.coords.speed * 2.23694).toFixed(1))
          : 0.0;
      headingDeg =
        pos.coords.heading && pos.coords.heading >= 0
          ? Math.round(pos.coords.heading)
          : 0.0;
    } catch {
      setBannerMsg(
        t(
          'Unable to acquire live GPS fix. Please retry outdoors.',
          'تعذّر الحصول على إشارة GPS حقيقية. يرجى المحاولة مرة أخرى.'
        )
      );
      return;
    }

    const tempVal = Number.parseFloat(reeferTempC);
    const reeferTemp = Number.isFinite(tempVal) ? tempVal : null;
    const recordedAt = new Date().toISOString();

    await db.runAsync(
      `INSERT INTO gps_ping_queue
        (vehicle_id, shipment_id, lat, lng, speed_mph, heading_deg, reefer_temp_c, recorded_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [vehicleId, shipmentId, lat, lng, speedMph, headingDeg, reeferTemp, recordedAt]
    );
    setLastCoord({ lat, lng, speedMph });
    await refreshQueues();
    setBannerMsg(
      t(
        `GPS ping queued (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
        `تم حفظ نقطة GPS محلياً (${lat.toFixed(4)}, ${lng.toFixed(4)})`
      )
    );
  }, [lastCoord.lat, lastCoord.lng, reeferTempC, refreshQueues, shipmentId, status, t, vehicleId]);

  // Automatic 10-second telemetry heartbeat when GPS broadcast is active in Driver mode
  useEffect(() => {
    if (!dbReady || !gpsBroadcastOn || activeTab !== 'DRIVER') return;
    const timer = setInterval(() => {
      void recordGpsPing();
    }, 10000);
    return () => clearInterval(timer);
  }, [activeTab, dbReady, gpsBroadcastOn, recordGpsPing]);

  // 1-tap driver availability update with persistent offline queue
  const queueTruckStatusMutation = useCallback(
    async (
      nextStatus: AvailabilityStatus,
      speedKmh: number,
      reasonNote: string
    ) => {
      const db = dbRef.current;
      if (!db) return;
      await db.runAsync(
        `INSERT INTO truck_status_queue
          (client_event_id, truck_id, availability_status, latitude, longitude, speed_kmh, heading_deg, reason_note, recorded_at, synced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
        [
          createClientEventId('STS'),
          vehicleId,
          nextStatus,
          lastCoord.lat,
          lastCoord.lng,
          speedKmh,
          0,
          reasonNote,
          new Date().toISOString(),
        ]
      );
      await refreshQueues();
    },
    [lastCoord.lat, lastCoord.lng, refreshQueues, vehicleId]
  );

  const clearAuthSession = useCallback(async () => {
    setAuthSession(null);
    const db = dbRef.current;
    if (db) {
      await db.runAsync('DELETE FROM mobile_auth_session WHERE id = 1');
    }
  }, []);

  const handleMobileSignIn = async () => {
    const identifier = loginIdentifier.trim();
    const password = loginPassword;
    if (!identifier || !password) {
      setAuthError(t('Enter your email/phone and password.', 'أدخل البريد/الهاتف وكلمة المرور.'));
      return;
    }
    setAuthLoading(true);
    setAuthError('');
    try {
      const res = await fetch(`${API_BASE_URL}/api/v2/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.access_token || !data.user?.id) {
        setAuthError(
          String(data.detail || t('Sign in failed. Verify credentials.', 'فشل تسجيل الدخول.'))
        );
        return;
      }
      const nextSession: MobileAuthSession = {
        accessToken: String(data.access_token),
        userId: String(data.user.id),
        tenantId: data.user.tenant_id ? String(data.user.tenant_id) : null,
        tenantSlug: data.user.tenant_slug ? String(data.user.tenant_slug) : null,
        role: String(data.user.active_role || data.user.role || 'DRIVER'),
        fullName: String(data.user.full_name_en || data.user.full_name_ar || identifier),
        email: String(data.user.email || identifier),
        signedInAt: new Date().toISOString(),
      };
      const db = dbRef.current;
      if (db) {
        await db.runAsync(
          `INSERT OR REPLACE INTO mobile_auth_session
            (id, access_token, user_id, tenant_id, tenant_slug, role, full_name, email, signed_in_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            nextSession.accessToken,
            nextSession.userId,
            nextSession.tenantId,
            nextSession.tenantSlug,
            nextSession.role,
            nextSession.fullName,
            nextSession.email,
            nextSession.signedInAt,
          ]
        );
      }
      setAuthSession(nextSession);
      setLoginPassword('');
      setBannerMsg(
        t(`Signed in as ${nextSession.fullName}.`, `تم تسجيل الدخول باسم ${nextSession.fullName}.`)
      );
    } catch {
      setAuthError(
        t('Network unreachable during sign in.', 'تعذر الاتصال بالخادم لتسجيل الدخول.')
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleStatusChange = async (nextStatus: AvailabilityStatus) => {
    if (!authSession?.accessToken) {
      setBannerMsg(t('Sign in required to update truck status.', 'يجب تسجيل الدخول لتحديث حالة الشاحنة.'));
      return;
    }
    setStatus(nextStatus);
    const speedKmh = Number((lastCoord.speedMph * 1.60934).toFixed(2));
    const reasonNote = gpsBroadcastOn
      ? 'Mobile driver toggle (GPS active)'
      : 'Mobile driver toggle';
    if (!isOnline) {
      await queueTruckStatusMutation(nextStatus, speedKmh, reasonNote);
      setBannerMsg(
        t(
          `Status set to ${nextStatus} (queued in SQLite until reconnect)`,
          `تم تحديث الحالة إلى ${nextStatus} (محفوظة في SQLite لحين عودة الاتصال)`
        )
      );
      return;
    }
    try {
      const res = await fetch(`${API_BASE_URL}/v2/trucks/${encodeURIComponent(vehicleId)}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authSession.accessToken}`,
        },
        body: JSON.stringify({
          availability_status: nextStatus,
          reason_note: reasonNote,
          changed_by_user_id: authSession.userId,
          latitude: lastCoord.lat,
          longitude: lastCoord.lng,
          speed_kmh: speedKmh,
          heading_deg: 0,
        }),
      });
      if (res.status === 401) {
        await clearAuthSession();
        setBannerMsg(t('Session expired — please sign in again.', 'انتهت الجلسة — أعد تسجيل الدخول.'));
        return;
      }
      if (res.ok) {
        setBannerMsg(
          t(`Live dispatch updated: ${nextStatus}`, `تم تحديث حالة الشاحنة مباشرة: ${nextStatus}`)
        );
      } else {
        await queueTruckStatusMutation(nextStatus, speedKmh, reasonNote);
        setBannerMsg(
          t(
            `Status queued locally (API ${res.status}); will retry on sync`,
            `تم الحفظ في قائمة المزامنة (رمز ${res.status})؛ ستتم إعادة المحاولة`
          )
        );
      }
    } catch {
      await queueTruckStatusMutation(nextStatus, speedKmh, reasonNote);
      setBannerMsg(
        t(
          `Network unreachable — ${nextStatus} queued in SQLite for next sync`,
          `تعذر الاتصال بالشبكة — تم حفظ الحالة في SQLite للمزامنة القادمة`
        )
      );
    }
  };

  // PanResponder glass ePOD signature pad
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          currentStrokeRef.current = `M${locationX.toFixed(1)},${locationY.toFixed(1)}`;
          setSignaturePaths((prev) => [...prev, currentStrokeRef.current]);
        },
        onPanResponderMove: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          currentStrokeRef.current += ` L${locationX.toFixed(1)},${locationY.toFixed(1)}`;
          setSignaturePaths((prev) => {
            if (prev.length === 0) return [currentStrokeRef.current];
            const copy = [...prev];
            copy[copy.length - 1] = currentStrokeRef.current;
            return copy;
          });
        },
      }),
    []
  );

  const openCamera = async (target: 'BOL_PHOTO' | 'BARCODE') => {
    if (!cameraPermission?.granted) {
      const req = await requestCameraPermission();
      if (!req.granted) {
        setBannerMsg(
          t('Camera permission is required for capture/scanning.', 'يلزم منح صلاحية الكاميرا للتصوير والمسح.')
        );
        return;
      }
    }
    setCameraModalMode(target);
  };

  const handleCaptureSealBolPhoto = async () => {
    if (!cameraRef.current) return;
    try {
      const pic = await cameraRef.current.takePictureAsync({ quality: 0.65 });
      if (pic?.uri) {
        setCapturedPhotoUri(pic.uri);
        setBannerMsg(t('BOL / Seal photo captured.', 'تم التقاط صورة بوليصة الشحن والختم.'));
      }
    } catch {
      // FE-002: Never fabricate fake file:// photo URIs on camera error
      setBannerMsg(
        t(
          'Camera capture failed. Please retry taking the photo.',
          'فشل التقاط الصورة. يرجى إعادة المحاولة.'
        )
      );
    } finally {
      setCameraModalMode('NONE');
    }
  };

  const handleSaveEpod = async () => {
    const db = dbRef.current;
    if (!db) return;
    if (!authSession?.accessToken) {
      setBannerMsg(t('Sign in required to save ePOD.', 'يجب تسجيل الدخول لحفظ إثبات التسليم.'));
      return;
    }
    if (!sealNumber.trim() || !receiverName.trim() || signaturePaths.length === 0) {
      setBannerMsg(
        t(
          'Enter seal number, receiver name, and sign on the glass pad.',
          'أدخل رقم الختم واسم المستلم ووقّع على الشاشة أولاً.'
        )
      );
      return;
    }
    const svgPath = signaturePaths.join(' ');
    if (!capturedPhotoUri) {
      setBannerMsg(
        t(
          'Capture a real BOL / seal photo before saving ePOD.',
          'التقط صورة حقيقية لبوليصة الشحن أو الختم قبل حفظ إثبات التسليم.'
        )
      );
      return;
    }
    const photoRef = capturedPhotoUri;
    await db.runAsync(
      `INSERT INTO epod_queue
        (shipment_id, doc_type, image_uri, seal_number, receiver_name, signature_svg_path, captured_at, synced)
       VALUES (?, 'POD_BOL', ?, ?, ?, ?, ?, 0)`,
      [
        shipmentId,
        photoRef,
        sealNumber.trim(),
        receiverName.trim(),
        svgPath,
        new Date().toISOString(),
      ]
    );
    setSignaturePaths([]);
    setCapturedPhotoUri('');
    await refreshQueues();
    setBannerMsg(
      t(
        'ePOD signature & seal queued in SQLite for Sentinel OCR audit.',
        'تم حفظ إثبات التسليم والتوقيع في قاعدة SQLite للتدقيق والمزامنة.'
      )
    );
  };

  // Warehouse SKU resolution & universal UoM conversion
  const activeSku = useMemo<SkuSpec>(() => {
    const clean = barcodeInput.trim().toLowerCase();
    return (
      SKU_CATALOG.find(
        (s) => s.barcode.toLowerCase() === clean || s.skuCode.toLowerCase() === clean
      ) || SKU_CATALOG[0]
    );
  }, [barcodeInput]);

  const parsedQty = Math.max(0, Number.parseInt(scanQuantity, 10) || 0);
  const computedBaseEa = convertToBaseEa(activeSku, selectedUom, parsedQty);
  const computedWeightKg = Number((computedBaseEa * activeSku.unitWeightKg).toFixed(1));

  const handleRecordAsnScan = async () => {
    const db = dbRef.current;
    if (!authSession?.accessToken) {
      setBannerMsg(t('Sign in required to record WMS scans.', 'يجب تسجيل الدخول لتسجيل مسح المستودع.'));
      return;
    }
    if (!db || parsedQty <= 0) {
      setBannerMsg(t('Enter a valid positive quantity.', 'أدخل كمية صحيحة أكبر من صفر.'));
      return;
    }
    const clientEventId = createClientEventId('ASN');
    await db.runAsync(
      `INSERT INTO asn_scan_queue
        (client_event_id, warehouse_id, zone_id, item_id, scanned_by_user_id, shipment_id, sku_code, barcode, uom, quantity, base_ea_qty, lot_number, scanned_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        clientEventId,
        warehouseId,
        DEFAULT_ZONE_ID,
        activeSku.itemId,
        authSession.userId,
        shipmentId,
        activeSku.skuCode,
        activeSku.barcode,
        selectedUom,
        parsedQty,
        computedBaseEa,
        'DEFAULT',
        new Date().toISOString(),
      ]
    );
    await refreshQueues();
    setBannerMsg(
      t(
        `Scanned ${parsedQty} ${selectedUom} -> ${computedBaseEa} EA (${activeSku.skuCode})`,
        `تم مسح ${parsedQty} ${selectedUom} -> ${computedBaseEa} وحدة أساسية (${activeSku.skuCode})`
      )
    );
  };

  // Batch sync all unsynced SQLite queues to FastAPI backend
  const handleSyncAll = async () => {
    const db = dbRef.current;
    if (!db) return;
    if (!authSession?.accessToken) {
      setBannerMsg(
        t('Sign in required before syncing offline records.', 'يجب تسجيل الدخول قبل مزامنة السجلات.')
      );
      return;
    }
    if (!isOnline) {
      setBannerMsg(
        t('Offline mode active — reconnect to flush SQLite queue.', 'وضع عدم الاتصال مفعل — أعد الاتصال لرفع البيانات.')
      );
      return;
    }

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authSession.accessToken}`,
    };
    setSyncing(true);
    let syncedCount = 0;
    let failedCount = 0;
    let authExpired = false;

    try {
      const pendingGps = await db.getAllAsync<GpsQueueRow>(
        'SELECT * FROM gps_ping_queue WHERE synced = 0 ORDER BY id ASC'
      );
      for (const row of pendingGps) {
        try {
          const res = await fetch(`${API_BASE_URL}/v2/telemetry/pings`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              truck_id: row.vehicle_id,
              shipment_id: row.shipment_id,
              latitude: row.lat,
              longitude: row.lng,
              speed_kmh: Number((row.speed_mph * 1.60934).toFixed(2)),
              heading_deg: row.heading_deg,
              reefer_temp_celsius: row.reefer_temp_c,
              is_offline_synced: true,
              recorded_at: row.recorded_at,
            }),
          });
          if (res.status === 401) {
            authExpired = true;
            failedCount += 1;
            break;
          }
          if (res.ok) {
            await db.runAsync('UPDATE gps_ping_queue SET synced = 1 WHERE id = ?', [row.id]);
            syncedCount += 1;
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }

      const pendingStatus = authExpired
        ? []
        : await db.getAllAsync<TruckStatusQueueRow>(
            'SELECT * FROM truck_status_queue WHERE synced = 0 ORDER BY id ASC'
          );
      for (const row of pendingStatus) {
        try {
          const res = await fetch(
            `${API_BASE_URL}/v2/trucks/${encodeURIComponent(row.truck_id)}/status`,
            {
              method: 'PATCH',
              headers: authHeaders,
              body: JSON.stringify({
                availability_status: row.availability_status,
                reason_note: row.reason_note,
                changed_by_user_id: authSession.userId,
                latitude: row.latitude,
                longitude: row.longitude,
                speed_kmh: row.speed_kmh,
                heading_deg: row.heading_deg,
              }),
            }
          );
          if (res.status === 401) {
            authExpired = true;
            failedCount += 1;
            break;
          }
          if (res.ok) {
            await db.runAsync('UPDATE truck_status_queue SET synced = 1 WHERE id = ?', [row.id]);
            syncedCount += 1;
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }

      const pendingEpod = authExpired
        ? []
        : await db.getAllAsync<EpodQueueRow>(
            'SELECT * FROM epod_queue WHERE synced = 0 ORDER BY id ASC'
          );
      for (const row of pendingEpod) {
        try {
          const res = await fetch(`${API_BASE_URL}/v2/ai-agents/sentinel/audit-vision`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              shipment_id: row.shipment_id,
              document_type: row.doc_type,
              image_url: row.image_uri,
              expected_seal_number: row.seal_number,
              receiver_name: row.receiver_name,
              signature_svg_path: row.signature_svg_path,
            }),
          });
          if (res.status === 401) {
            authExpired = true;
            failedCount += 1;
            break;
          }
          if (res.ok) {
            await db.runAsync('UPDATE epod_queue SET synced = 1 WHERE id = ?', [row.id]);
            syncedCount += 1;
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }

      const pendingAsn = authExpired
        ? []
        : await db.getAllAsync<AsnScanQueueRow>(
            'SELECT * FROM asn_scan_queue WHERE synced = 0 ORDER BY id ASC'
          );
      for (const row of pendingAsn) {
        try {
          const skuSpec =
            SKU_CATALOG.find(
              (s) => s.barcode === row.barcode || s.skuCode === row.sku_code
            ) || SKU_CATALOG[0];
          const res = await fetch(`${API_BASE_URL}/v2/wms/asn/receive`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              client_event_id: row.client_event_id,
              warehouse_id: row.warehouse_id,
              zone_id: row.zone_id || DEFAULT_ZONE_ID,
              item_id: row.item_id || skuSpec.itemId,
              scanned_by_user_id: row.scanned_by_user_id || authSession.userId,
              shipment_id: row.shipment_id || null,
              scanned_barcode: row.barcode,
              scanned_uom: row.uom,
              quantity_scanned: row.quantity,
              lot_number: row.lot_number || 'DEFAULT',
              uom_ladder: {
                ea_per_box: skuSpec.eaPerBox,
                boxes_per_case: skuSpec.boxPerCase,
                cases_per_pallet: skuSpec.casePerPallet,
                unit_weight_kg: skuSpec.unitWeightKg,
              },
              device_recorded_at: row.scanned_at,
            }),
          });
          if (res.status === 401) {
            authExpired = true;
            failedCount += 1;
            break;
          }
          if (res.ok) {
            await db.runAsync('UPDATE asn_scan_queue SET synced = 1 WHERE id = ?', [row.id]);
            syncedCount += 1;
          } else {
            failedCount += 1;
          }
        } catch {
          failedCount += 1;
        }
      }

      if (authExpired) {
        await clearAuthSession();
        setBannerMsg(
          t('Session expired — please sign in again to continue syncing.', 'انتهت الجلسة — سجل الدخول مجدداً لإكمال المزامنة.')
        );
      } else {
        await refreshQueues();
        setBannerMsg(
          t(
            `Sync finished: ${syncedCount} uploaded, ${failedCount} retained offline.`,
            `اكتملت المزامنة: تم رفع ${syncedCount} سجل، وبقي ${failedCount} محلياً.`
          )
        );
      }
    } finally {
      setSyncing(false);
    }
  };

  const renderEpodCard = () => (
    <View style={styles.card}>
      <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
        <View style={[styles.inlineLabel, isRTL && styles.rowReverse, styles.flex1]}>
          <ShieldCheck size={16} color="#0F172A" />
          <Text style={styles.cardTitle}>
            {t('Seal / BOL Capture & Glass ePOD', 'تصوير الختم والتوقيع الإلكتروني ePOD')}
          </Text>
        </View>
      </View>

      <View style={styles.formField}>
        <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
          {t('Container / Trailer Seal Number', 'رقم ختم المقطورة')}
        </Text>
        <TextInput
          value={sealNumber}
          onChangeText={setSealNumber}
          style={[styles.textInput, isRTL && styles.textRight]}
          placeholder="SL-ADN-99421"
        />
      </View>

      <View style={styles.formField}>
        <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
          {t('Consignee Receiver Name', 'اسم المستلم النهائي')}
        </Text>
        <TextInput
          value={receiverName}
          onChangeText={setReceiverName}
          style={[styles.textInput, isRTL && styles.textRight]}
        />
      </View>

      <Pressable
        onPress={() => void openCamera('BOL_PHOTO')}
        style={styles.secondaryBtn}
      >
        <Camera size={16} color="#0F172A" />
        <Text style={styles.secondaryBtnText}>
          {capturedPhotoUri
            ? t('Retake Seal / BOL Photo (Captured)', 'إعادة التقاط صورة البوليصة (تم الالتقاط)')
            : t('Capture Seal / BOL Photo', 'التقاط صورة البوليصة والختم')}
        </Text>
      </Pressable>

      <View style={[styles.sigHeader, isRTL && styles.rowReverse]}>
        <View style={[styles.inlineLabel, isRTL && styles.rowReverse]}>
          <PenTool size={14} color="#475569" />
          <Text style={styles.metaLabel}>
            {t('Sign on Glass ePOD Pad', 'التوقيع الإلكتروني على الشاشة')}
          </Text>
        </View>
        <Pressable onPress={() => setSignaturePaths([])} style={styles.clearBtn}>
          <Text style={styles.clearLink}>{t('Clear', 'مسح')}</Text>
        </Pressable>
      </View>

      <View style={styles.signaturePad} {...panResponder.panHandlers}>
        <Svg height="130" width="100%">
          {signaturePaths.map((d, idx) => (
            <Path
              key={idx}
              d={d}
              stroke="#0F172A"
              strokeWidth={2.5}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </Svg>
        {signaturePaths.length === 0 ? (
          <Text style={styles.sigPlaceholder}>
            {t('Draw consignee signature here', 'ارسم توقيع المستلم هنا')}
          </Text>
        ) : null}
      </View>

      <Pressable onPress={() => void handleSaveEpod()} style={styles.primaryBtn}>
        <Text style={styles.primaryBtnText}>
          {t('Queue ePOD & Seal in SQLite', 'حفظ إثبات التسليم في SQLite')}
        </Text>
      </Pressable>
    </View>
  );

  const renderSqliteLedgerCard = () => (
    <View style={styles.card}>
      <Text style={[styles.cardTitle, isRTL && styles.textRight]}>
        {t('Local SQLite Sync Ledger', 'سجل المزامنة المحلي (SQLite)')}
      </Text>
      <View style={styles.queueSummaryRow}>
        <View style={styles.queueMetric}>
          <Text style={styles.metaLabel}>GPS</Text>
          <Text style={styles.monoValue}>
            {gpsQueue.filter((r) => r.synced === 0).length} / {gpsQueue.length}
          </Text>
        </View>
        <View style={styles.queueMetric}>
          <Text style={styles.metaLabel}>Status</Text>
          <Text style={styles.monoValue}>
            {statusQueue.filter((r) => r.synced === 0).length} / {statusQueue.length}
          </Text>
        </View>
        <View style={styles.queueMetric}>
          <Text style={styles.metaLabel}>ePOD</Text>
          <Text style={styles.monoValue}>
            {epodQueue.filter((r) => r.synced === 0).length} / {epodQueue.length}
          </Text>
        </View>
        <View style={styles.queueMetric}>
          <Text style={styles.metaLabel}>ASN Scans</Text>
          <Text style={styles.monoValue}>
            {asnQueue.filter((r) => r.synced === 0).length} / {asnQueue.length}
          </Text>
        </View>
      </View>

      {asnQueue.slice(0, 4).map((item) => (
        <View key={item.id} style={[styles.ledgerRow, isRTL && styles.rowReverse]}>
          <Text style={styles.monoMeta}>{item.sku_code}</Text>
          <Text style={styles.ledgerText}>
            {item.quantity} {item.uom} = {item.base_ea_qty} EA
          </Text>
          <Text style={[styles.syncState, item.synced ? styles.onlineText : styles.offlineText]}>
            {item.synced ? t('Synced', 'متزامن') : t('Queued', 'محلي')}
          </Text>
        </View>
      ))}
    </View>
  );

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" backgroundColor="#0F172A" />

      {/* Top Header with Android status bar safe padding */}
      <View style={[styles.header, isRTL && styles.rowReverse]}>
        <View style={[styles.brandRow, isRTL && styles.rowReverse, styles.flex1]}>
          <View style={styles.brandMark}>
            <Image
              source={require('./assets/brand/icon-dark.png')}
              style={styles.brandLogoImg}
              resizeMode="cover"
            />
          </View>
          <View style={styles.brandTextWrap}>
            <Text numberOfLines={1} style={[styles.brandTitle, isRTL && styles.textRight]}>
              {t('Trucker OS • @trucker_ye', 'تراكر أُو إس • @trucker_ye')}
            </Text>
            <Text numberOfLines={1} style={[styles.brandSub, isRTL && styles.textRight]}>
              trucker-ye.online · {SUPPORT_PHONE}
            </Text>
          </View>
        </View>

        <View style={[styles.headerActions, isRTL && styles.rowReverse]}>
          <Pressable
            onPress={() => setIsOnline((prev) => !prev)}
            style={[styles.iconButton, isOnline ? styles.onlineBtn : styles.offlineBtn]}
          >
            {isOnline ? <Wifi size={15} color="#10B981" /> : <WifiOff size={15} color="#F59E0B" />}
            <Text style={[styles.iconBtnText, isOnline ? styles.onlineText : styles.offlineText]}>
              {isOnline ? t('Online', 'متصل') : t('Offline', 'غير متصل')}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setLocale((prev) => (prev === 'en' ? 'ar' : 'en'))}
            style={styles.langButton}
          >
            <Globe size={14} color="#F59E0B" />
            <Text style={styles.langButtonText}>{locale === 'en' ? 'العربية' : 'EN'}</Text>
          </Pressable>
        </View>
      </View>

      {!authSession ? (
        <View style={{ flex: 1, justifyContent: 'center', padding: 20, gap: 14 }}>
          <View style={styles.card}>
            <Text style={[styles.cardTitle, isRTL && styles.textRight]}>
              {t('Operator Sign In Required', 'تسجيل دخول المشغل مطلوب')}
            </Text>
            <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
              {t(
                'Driver telemetry, status toggles, ePOD capture, and WMS scans require a verified account.',
                'يتطلب التتبع وتحديث الحالة وإثبات التسليم ومسح المستودع حساباً موثقاً.'
              )}
            </Text>
            <View style={styles.formField}>
              <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
                {t('Email or Phone', 'البريد الإلكتروني أو الهاتف')}
              </Text>
              <TextInput
                value={loginIdentifier}
                onChangeText={setLoginIdentifier}
                autoCapitalize="none"
                style={[styles.textInput, isRTL && styles.textRight]}
                placeholder="driver@company.com"
              />
            </View>
            <View style={styles.formField}>
              <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
                {t('Password', 'كلمة المرور')}
              </Text>
              <TextInput
                value={loginPassword}
                onChangeText={setLoginPassword}
                secureTextEntry
                style={[styles.textInput, isRTL && styles.textRight]}
                placeholder="••••••••"
              />
            </View>
            {authError ? (
              <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '600' }}>
                {authError}
              </Text>
            ) : null}
            <Pressable
              onPress={() => void handleMobileSignIn()}
              disabled={authLoading}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {authLoading
                  ? t('Signing in...', 'جاري تسجيل الدخول...')
                  : t('Sign In Securely', 'تسجيل الدخول الآمن')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : (
      <>
      <View
        style={[
          styles.ledgerRow,
          isRTL && styles.rowReverse,
          { paddingHorizontal: 14, paddingVertical: 6, backgroundColor: '#1E293B', borderTopWidth: 0 },
        ]}
      >
        <Text style={{ color: '#E2E8F0', fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
          {authSession.fullName} · {authSession.role}
          {authSession.tenantSlug ? ` (${authSession.tenantSlug})` : ''}
        </Text>
        <Pressable onPress={() => void clearAuthSession()}>
          <Text style={{ color: '#F59E0B', fontSize: 11, fontWeight: '700' }}>
            {t('Sign Out', 'خروج')}
          </Text>
        </Pressable>
      </View>

      {/* Primary Quick Mode Bar (Driver Cab / Warehouse WMS) */}
      {(activeTab === 'DRIVER' || activeTab === 'WAREHOUSE') && (
        <View style={[styles.modeBar, isRTL && styles.rowReverse]}>
          <Pressable
            onPress={() => setActiveTab('DRIVER')}
            style={[styles.modeTab, activeTab === 'DRIVER' && styles.modeTabActive]}
          >
            <Truck size={16} color={activeTab === 'DRIVER' ? '#F59E0B' : '#475569'} />
            <Text style={[styles.modeTabText, activeTab === 'DRIVER' && styles.modeTabTextActive]}>
              {t('Driver Cab Mode', 'وضع السائق')}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setActiveTab('WAREHOUSE')}
            style={[styles.modeTab, activeTab === 'WAREHOUSE' && styles.modeTabActive]}
          >
            <Package size={16} color={activeTab === 'WAREHOUSE' ? '#F59E0B' : '#475569'} />
            <Text style={[styles.modeTabText, activeTab === 'WAREHOUSE' && styles.modeTabTextActive]}>
              {t('Warehouse WMS Scanner', 'ماسح المستودع')}
            </Text>
          </Pressable>
        </View>
      )}

      {/* Status Banner & Sync Strip */}
      <View style={[styles.syncStrip, isRTL && styles.rowReverse]}>
        <View style={[styles.syncInfo, isRTL && styles.rowReverse, styles.flex1]}>
          {pendingTotal > 0 ? (
            <CloudOff size={15} color="#B45309" />
          ) : (
            <CheckCircle2 size={15} color="#047857" />
          )}
          <Text numberOfLines={1} style={styles.syncStripText}>
            {t(`SQLite Queue: ${pendingTotal} pending`, `قائمة SQLite: ${pendingTotal} بانتظار الرفع`)}
          </Text>
        </View>
        <Pressable
          onPress={() => void handleSyncAll()}
          disabled={syncing}
          style={styles.syncNowBtn}
        >
          {syncing ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <CloudUpload size={15} color="#FFFFFF" />
              <Text style={styles.syncNowText}>{t('Sync Now', 'مزامنة الآن')}</Text>
            </>
          )}
        </Pressable>
      </View>

      {bannerMsg ? (
        <View style={styles.banner}>
          <Text style={[styles.bannerText, isRTL && styles.textRight]}>{bannerMsg}</Text>
        </View>
      ) : null}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {activeTab === 'HOME' && (
          <>
            {/* Trucker OS Full Platform Overview */}
            <View style={styles.heroCard}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={styles.flex1}>
                  <Text style={styles.heroTag}>TRUCKER OS · @trucker_ye · v4.0.0</Text>
                  <Text style={[styles.heroTitle, isRTL && styles.textRight]}>
                    {t('Yemen & GCC Freight Marketplace', 'سوق الشحن البري — اليمن والخليج')}
                  </Text>
                </View>
                <Pressable
                  onPress={() => void refreshMarketOverview()}
                  style={styles.heroRefreshBtn}
                >
                  {loadingMarket ? (
                    <ActivityIndicator size="small" color="#F59E0B" />
                  ) : (
                    <RefreshCw size={16} color="#F59E0B" />
                  )}
                </Pressable>
              </View>

              <View style={styles.kpiRow}>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiLabel}>{t('Live Trucks', 'الشاحنات')}</Text>
                  <Text style={styles.kpiNum}>{market.trucksCount}</Text>
                </View>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiLabel}>{t('Open Loads', 'الشحنات')}</Text>
                  <Text style={styles.kpiNum}>{market.shipmentsCount}</Text>
                </View>
                <View style={styles.kpiBox}>
                  <Text style={styles.kpiLabel}>USD / YER</Text>
                  <Text style={styles.kpiNumSmall}>
                    {market.fxYerAden} / {market.fxYerSanaa}
                  </Text>
                </View>
              </View>

              <View style={styles.quickActionGrid}>
                <Pressable
                  onPress={() => void openWebUrl(`${WEB_BASE_URL}/market`)}
                  style={styles.heroActionBtn}
                >
                  <ExternalLink size={14} color="#0F172A" />
                  <Text style={styles.heroActionBtnText}>{t('Open Marketplace', 'السوق المفتوح')}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void openWebUrl(`${WEB_BASE_URL}/enterprise`)}
                  style={styles.heroActionSecondary}
                >
                  <ShieldCheck size={14} color="#10B981" />
                  <Text style={styles.heroActionSecondaryText}>{t('Enterprise', 'المؤسسات')}</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={[styles.cardTitle, isRTL && styles.textRight]}>
                {t('Live Freight Board', 'عروض الشحن المباشرة')}
              </Text>
              {market.featuredLoads.map((load) => (
                <View key={load.ref} style={[styles.marketRow, isRTL && styles.rowReverse]}>
                  <View style={styles.flex1}>
                    <Text style={styles.monoMeta}>{load.ref}</Text>
                    <Text style={styles.marketRowTitle}>{load.route}</Text>
                  </View>
                  <View style={styles.marketRowRight}>
                    <Text style={styles.rateTag}>${load.rateUsd.toLocaleString()}</Text>
                    <Text style={styles.statusPillText}>{load.status}</Text>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.card}>
              <Text style={[styles.cardTitle, isRTL && styles.textRight]}>
                {t('Available Corridor Fleet', 'الشاحنات المتاحة على الممرات')}
              </Text>
              {market.featuredTrucks.map((tr) => (
                <View key={tr.plate} style={[styles.marketRow, isRTL && styles.rowReverse]}>
                  <View style={styles.flex1}>
                    <Text style={styles.monoMeta}>{tr.plate}</Text>
                    <Text style={styles.marketRowTitle}>
                      {tr.city} · {tr.type}
                    </Text>
                  </View>
                  <Text style={styles.onlineText}>{tr.status}</Text>
                </View>
              ))}

              <Pressable
                onPress={() => void openWebUrl(`https://wa.me/967736735733`)}
                style={styles.secondaryBtn}
              >
                <Phone size={15} color="#0F172A" />
                <Text style={styles.secondaryBtnText}>
                  {t(`WhatsApp Ops Desk (${SUPPORT_PHONE})`, `تواصل واتساب (${SUPPORT_PHONE})`)}
                </Text>
              </Pressable>
            </View>
          </>
        )}

        {activeTab === 'DRIVER' && (
          <>
            {/* 1-Tap Availability Status: 2x2 balanced grid + full-width Maintenance card */}
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <Text style={styles.cardTitle}>
                  {t(
                    `1-Tap Availability · ${DEFAULT_VEHICLE_LABEL}`,
                    `حالة التوفر الفوري · ${DEFAULT_VEHICLE_LABEL}`
                  )}
                </Text>
                <Text style={styles.monoMeta}>{DEFAULT_SHIPMENT_LABEL}</Text>
              </View>
              <View style={styles.statusGrid}>
                {AVAILABILITY_OPTIONS.map((opt, idx) => {
                  const active = status === opt.code;
                  const isFullWidth = idx === AVAILABILITY_OPTIONS.length - 1;
                  return (
                    <Pressable
                      key={opt.code}
                      onPress={() => void handleStatusChange(opt.code)}
                      style={[
                        styles.statusTile,
                        isFullWidth && styles.statusTileFull,
                        active && {
                          borderColor: opt.accent,
                          backgroundColor: opt.bg,
                          borderWidth: 1.5,
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.statusTileTitle,
                          active && { color: opt.accent, fontWeight: '700' },
                          isRTL && styles.textRight,
                        ]}
                      >
                        {t(opt.en, opt.ar)}
                      </Text>
                      <Text numberOfLines={1} style={[styles.statusCode, isRTL && styles.textRight]}>
                        {opt.code}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Offline GPS Telemetry & Reefer Card (clean full-width Coordinates + 2-column Speed/Reefer) */}
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={[styles.inlineLabel, isRTL && styles.rowReverse, styles.flex1]}>
                  <Compass size={16} color="#0F172A" />
                  <Text style={styles.cardTitle}>
                    {t('Offline GPS Ping Queue (10s)', 'تتبع GPS المحلي (كل 10 ثوانٍ)')}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setGpsBroadcastOn((prev) => !prev)}
                  style={[styles.toggleBtn, gpsBroadcastOn && styles.toggleBtnActive]}
                >
                  <Text style={[styles.toggleBtnText, gpsBroadcastOn && styles.toggleBtnTextActive]}>
                    {gpsBroadcastOn ? t('Auto ON', 'تلقائي مفعل') : t('Auto OFF', 'متوقف')}
                  </Text>
                </Pressable>
              </View>

              <View style={styles.telemetryCoordBox}>
                <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
                  {t('Live GPS Coordinates', 'إحداثيات GPS الحالية')}
                </Text>
                <Text style={styles.monoValue}>
                  {lastCoord.lat.toFixed(4)}, {lastCoord.lng.toFixed(4)}
                </Text>
              </View>

              <View style={[styles.telemetryRow, isRTL && styles.rowReverse]}>
                <View style={styles.telemetryCell}>
                  <Text style={styles.metaLabel}>{t('Speed', 'السرعة')}</Text>
                  <Text style={styles.monoValue}>{lastCoord.speedMph.toFixed(1)} mph</Text>
                </View>
                <View style={styles.telemetryCell}>
                  <Text style={styles.metaLabel}>{t('Reefer °C', 'حرارة البراد')}</Text>
                  <TextInput
                    value={reeferTempC}
                    onChangeText={setReeferTempC}
                    keyboardType="numeric"
                    style={styles.inlineInput}
                  />
                </View>
              </View>

              <Pressable onPress={() => void recordGpsPing()} style={styles.secondaryBtn}>
                <RefreshCw size={15} color="#0F172A" />
                <Text style={styles.secondaryBtnText}>
                  {t('Log GPS Ping to SQLite Now', 'تسجيل نقطة GPS في SQLite الآن')}
                </Text>
              </Pressable>
            </View>

            {/* Quick ePOD & Seal Capture Card inside Driver flow */}
            {renderEpodCard()}
            {renderSqliteLedgerCard()}
          </>
        )}

        {activeTab === 'SHIPPER' && (
          <>
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={[styles.inlineLabel, isRTL && styles.rowReverse, styles.flex1]}>
                  <MapPin size={16} color="#0F172A" />
                  <Text style={styles.cardTitle}>
                    {t('Shipper & Live GPS Control Tower', 'بوابة الشاحن والتتبع المباشر')}
                  </Text>
                </View>
              </View>

              <View style={[styles.scanInputRow, isRTL && styles.rowReverse]}>
                <TextInput
                  value={trackingInput}
                  onChangeText={setTrackingInput}
                  style={[styles.textInput, styles.flex1]}
                  placeholder="TRK-8841"
                />
                <Pressable onPress={() => void handleLookupTracking()} style={styles.scanCameraBtn}>
                  <Compass size={16} color="#FFFFFF" />
                  <Text style={styles.scanCameraBtnText}>{t('Track', 'تتبع')}</Text>
                </Pressable>
              </View>

              <View style={styles.telemetryCoordBox}>
                <Text style={styles.monoMeta}>
                  {trackedInfo.token} · {trackedInfo.status}
                </Text>
                <Text style={[styles.skuName, isRTL && styles.textRight]}>
                  {t(trackedInfo.routeEn, trackedInfo.routeAr)}
                </Text>
                <Text style={styles.skuFormula}>
                  GPS: {trackedInfo.lat.toFixed(4)}, {trackedInfo.lng.toFixed(4)} · {trackedInfo.speedKmh} km/h · {trackedInfo.reeferC}
                </Text>
              </View>

              <View style={styles.quickActionGrid}>
                <Pressable
                  onPress={() => void openWebUrl(`${WEB_BASE_URL}/shipper-portal`)}
                  style={styles.primaryBtnFlex}
                >
                  <Text style={styles.primaryBtnText}>{t('Shipper Portal', 'بوابة الشاحن')}</Text>
                </Pressable>
                <Pressable
                  onPress={() => void openWebUrl(`${WEB_BASE_URL}/search`)}
                  style={styles.secondaryBtnFlex}
                >
                  <Text style={styles.secondaryBtnText}>{t('Corridor Map', 'خريطة الممرات')}</Text>
                </Pressable>
              </View>
            </View>
            {renderSqliteLedgerCard()}
          </>
        )}

        {activeTab === 'WAREHOUSE' && (
          <>
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={[styles.inlineLabel, isRTL && styles.rowReverse, styles.flex1]}>
                  <Barcode size={16} color="#0F172A" />
                  <Text style={styles.cardTitle}>
                    {t('ASN Barcode Receiving & UoM Converter', 'استلام ASN بالباركود وتحويل الوحدات')}
                  </Text>
                </View>
              </View>

              <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
                {t('Active Facility', 'المستودع النشط')}
              </Text>
              <View style={styles.chipRow}>
                {WAREHOUSES.map((wh) => {
                  const selected = warehouseId === wh.id;
                  return (
                    <Pressable
                      key={wh.id}
                      onPress={() => setWarehouseId(wh.id)}
                      style={[styles.whChip, selected && styles.whChipActive]}
                    >
                      <Text style={[styles.whChipText, selected && styles.whChipTextActive]}>
                        {t(wh.en, wh.ar)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.formField}>
                <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
                  {t('Scanned Barcode / SKU Code', 'الباركود الممسوح أو رمز الصنف')}
                </Text>
                <View style={[styles.scanInputRow, isRTL && styles.rowReverse]}>
                  <TextInput
                    value={barcodeInput}
                    onChangeText={setBarcodeInput}
                    style={[styles.textInput, styles.flex1]}
                    placeholder="6291041500012"
                  />
                  <Pressable
                    onPress={() => void openCamera('BARCODE')}
                    style={styles.scanCameraBtn}
                  >
                    <Camera size={16} color="#FFFFFF" />
                    <Text style={styles.scanCameraBtnText}>{t('Scan', 'مسح')}</Text>
                  </Pressable>
                </View>
              </View>

              <View style={styles.chipRow}>
                {SKU_CATALOG.map((sku) => (
                  <Pressable
                    key={sku.skuCode}
                    onPress={() => setBarcodeInput(sku.barcode)}
                    style={[
                      styles.whChip,
                      activeSku.skuCode === sku.skuCode && styles.whChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.whChipText,
                        activeSku.skuCode === sku.skuCode && styles.whChipTextActive,
                      ]}
                    >
                      {sku.skuCode}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={styles.skuBox}>
                <Text style={[styles.skuName, isRTL && styles.textRight]}>
                  {t(activeSku.nameEn, activeSku.nameAr)}
                </Text>
                <Text style={[styles.skuFormula, isRTL && styles.textRight]}>
                  1 BOX = {activeSku.eaPerBox} EA · 1 CASE = {activeSku.boxPerCase} BOX · 1 PALLET ={' '}
                  {activeSku.casePerPallet} CASE
                </Text>
              </View>

              <View style={[styles.uomRow, isRTL && styles.rowReverse]}>
                {(['EA', 'BOX', 'CASE', 'PALLET'] as UomUnit[]).map((unit) => (
                  <Pressable
                    key={unit}
                    onPress={() => setSelectedUom(unit)}
                    style={[styles.uomBtn, selectedUom === unit && styles.uomBtnActive]}
                  >
                    <Text style={[styles.uomBtnText, selectedUom === unit && styles.uomBtnTextActive]}>
                      {unit}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <View style={[styles.conversionGrid, isRTL && styles.rowReverse]}>
                <View style={styles.flex1}>
                  <Text style={[styles.metaLabel, isRTL && styles.textRight]}>
                    {t(`Quantity (${selectedUom})`, `الكمية (${selectedUom})`)}
                  </Text>
                  <TextInput
                    value={scanQuantity}
                    onChangeText={setScanQuantity}
                    keyboardType="numeric"
                    style={styles.textInput}
                  />
                </View>
                <View style={styles.conversionResult}>
                  <Text style={styles.metaLabel}>{t('Auto Base EA', 'الوحدات الأساسية')}</Text>
                  <Text style={styles.conversionEa}>{computedBaseEa.toLocaleString()} EA</Text>
                  <Text style={styles.conversionKg}>{computedWeightKg.toLocaleString()} kg</Text>
                </View>
              </View>

              <Pressable onPress={() => void handleRecordAsnScan()} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>
                  {t('Commit Idempotent ASN Scan to SQLite', 'حفظ مسح ASN في SQLite')}
                </Text>
              </Pressable>
            </View>
            {renderSqliteLedgerCard()}
          </>
        )}

        {activeTab === 'EPOD' && (
          <>
            {renderEpodCard()}
            {renderSqliteLedgerCard()}
          </>
        )}
      </ScrollView>

      {/* Fixed 5-View Bottom Navigation Bar with >=48dp touch targets & safe inset */}
      <View style={[styles.bottomNav, isRTL && styles.rowReverse]}>
        {(
          [
            { key: 'HOME', en: 'Home', ar: 'السوق', icon: Home },
            { key: 'DRIVER', en: 'Driver', ar: 'السائق', icon: Truck },
            { key: 'SHIPPER', en: 'Shipper', ar: 'الشاحن', icon: MapPin },
            { key: 'WAREHOUSE', en: 'WMS', ar: 'المستودع', icon: Package },
            { key: 'EPOD', en: 'ePOD', ar: 'التسليم', icon: ShieldCheck },
          ] as const
        ).map((item) => {
          const IconComp = item.icon;
          const active = activeTab === item.key;
          return (
            <Pressable
              key={item.key}
              onPress={() => setActiveTab(item.key)}
              style={[styles.bottomNavItem, active && styles.bottomNavItemActive]}
            >
              <IconComp size={18} color={active ? '#F59E0B' : '#94A3B8'} />
              <Text
                numberOfLines={1}
                style={[styles.bottomNavLabel, active && styles.bottomNavLabelActive]}
              >
                {t(item.en, item.ar)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Camera Modal for BOL/Seal Photos & ASN Barcode Scanning */}
      <Modal
        visible={cameraModalMode !== 'NONE'}
        animationType="slide"
        onRequestClose={() => setCameraModalMode('NONE')}
      >
        <View style={styles.cameraContainer}>
          <CameraView
            ref={cameraRef}
            style={styles.cameraView}
            facing="back"
            barcodeScannerSettings={
              cameraModalMode === 'BARCODE'
                ? { barcodeTypes: ['ean13', 'code128', 'qr', 'upc_a'] }
                : undefined
            }
            onBarcodeScanned={
              cameraModalMode === 'BARCODE'
                ? ({ data }) => {
                    setBarcodeInput(data);
                    setCameraModalMode('NONE');
                    setBannerMsg(t(`Barcode scanned: ${data}`, `تم مسح الباركود: ${data}`));
                  }
                : undefined
            }
          />
          <View style={styles.cameraControls}>
            <Pressable
              onPress={() => setCameraModalMode('NONE')}
              style={styles.cameraCancelBtn}
            >
              <Text style={styles.cameraCancelText}>{t('Close', 'إغلاق')}</Text>
            </Pressable>
            {cameraModalMode === 'BOL_PHOTO' ? (
              <Pressable
                onPress={() => void handleCaptureSealBolPhoto()}
                style={styles.cameraShutterBtn}
              >
                <Text style={styles.cameraShutterText}>{t('Capture Photo', 'التقاط')}</Text>
              </Pressable>
            ) : (
              <Text style={styles.cameraHint}>
                {t('Align ASN barcode inside frame', 'وجّه الكاميرا نحو باركود ASN')}
              </Text>
            )}
          </View>
        </View>
      </Modal>
      </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#F8FAFC' },
  rowReverse: { flexDirection: 'row-reverse' },
  textRight: { textAlign: 'right' },
  flex1: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) + 10 : 12,
    paddingBottom: 12,
    backgroundColor: '#0F172A',
    borderBottomWidth: 2,
    borderBottomColor: '#F59E0B',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  brandTextWrap: { flex: 1, minWidth: 0 },
  brandMark: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#0F172A',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandLogoImg: { width: '100%', height: '100%' },
  brandTitle: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
  brandSub: { fontSize: 11, color: '#F59E0B', fontWeight: '600' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  onlineBtn: { backgroundColor: 'rgba(16, 185, 129, 0.14)', borderColor: '#10B981' },
  offlineBtn: { backgroundColor: 'rgba(245, 158, 11, 0.14)', borderColor: '#F59E0B' },
  iconBtnText: { fontSize: 12, fontWeight: '700' },
  onlineText: { color: '#10B981', fontWeight: '700', fontSize: 11 },
  offlineText: { color: '#F59E0B', fontWeight: '700', fontSize: 11 },
  langButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    backgroundColor: '#1E293B',
  },
  langButtonText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  modeBar: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modeTab: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  modeTabActive: { backgroundColor: '#0F172A', borderWidth: 1.5, borderColor: '#F59E0B' },
  modeTabText: { fontSize: 13, fontWeight: '700', color: '#475569' },
  modeTabTextActive: { color: '#F59E0B' },
  syncStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#F1F5F9',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  syncInfo: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  syncStripText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  syncNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    borderRadius: 8,
  },
  syncNowText: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
  banner: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#BAE6FD',
  },
  bannerText: { fontSize: 12, color: '#0369A1', fontWeight: '600' },
  scrollContent: { padding: 14, gap: 14, paddingBottom: 108 },
  heroCard: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    padding: 16,
    gap: 14,
  },
  heroTag: { fontSize: 10, fontWeight: '800', color: '#F59E0B', fontFamily: 'monospace' },
  heroTitle: { fontSize: 18, fontWeight: '800', color: '#FFFFFF', marginTop: 4 },
  heroRefreshBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.35)',
  },
  kpiRow: { flexDirection: 'row', gap: 8 },
  kpiBox: {
    flex: 1,
    backgroundColor: '#1E293B',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#334155',
  },
  kpiLabel: { fontSize: 11, color: '#94A3B8', fontWeight: '600' },
  kpiNum: { fontSize: 18, color: '#FFFFFF', fontWeight: '800', marginTop: 2, fontFamily: 'monospace' },
  kpiNumSmall: { fontSize: 12, color: '#10B981', fontWeight: '800', marginTop: 4, fontFamily: 'monospace' },
  quickActionGrid: { flexDirection: 'row', gap: 10 },
  heroActionBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#F59E0B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroActionBtnText: { fontSize: 13, fontWeight: '800', color: '#0F172A' },
  heroActionSecondary: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#10B981',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  heroActionSecondaryText: { fontSize: 13, fontWeight: '700', color: '#10B981' },
  marketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  marketRowTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A', marginTop: 2 },
  marketRowRight: { alignItems: 'flex-end' },
  rateTag: { fontSize: 14, fontWeight: '800', color: '#B45309', fontFamily: 'monospace' },
  statusPillText: { fontSize: 10, fontWeight: '700', color: '#475569' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 15,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  inlineLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontSize: 14, fontWeight: '800', color: '#0F172A', flexShrink: 1 },
  monoMeta: { fontSize: 12, fontWeight: '700', color: '#475569', fontFamily: 'monospace' },
  statusGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  statusTile: {
    width: '48.5%',
    minHeight: 62,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
  },
  statusTileFull: { width: '100%' },
  statusTileTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  statusCode: { fontSize: 10, color: '#64748B', marginTop: 3, fontFamily: 'monospace' },
  toggleBtn: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  toggleBtnActive: { backgroundColor: '#ECFDF5', borderColor: '#10B981' },
  toggleBtnText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  toggleBtnTextActive: { color: '#047857' },
  telemetryCoordBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 12,
    gap: 4,
  },
  telemetryRow: { flexDirection: 'row', gap: 10 },
  telemetryCell: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    padding: 10,
    justifyContent: 'center',
  },
  metaLabel: { fontSize: 11, fontWeight: '700', color: '#64748B', marginBottom: 4 },
  monoValue: { fontSize: 13, fontWeight: '800', color: '#0F172A', fontFamily: 'monospace' },
  inlineInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    minHeight: 40,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 13,
    fontWeight: '700',
    fontFamily: 'monospace',
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  formField: { gap: 4 },
  textInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
  },
  secondaryBtnFlex: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  primaryBtn: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#0F172A',
    paddingHorizontal: 14,
  },
  primaryBtnFlex: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: '#0F172A',
    paddingHorizontal: 10,
  },
  primaryBtnText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  sigHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  clearBtn: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 8 },
  clearLink: { fontSize: 12, fontWeight: '700', color: '#0284C7' },
  signaturePad: {
    height: 136,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sigPlaceholder: {
    position: 'absolute',
    alignSelf: 'center',
    fontSize: 12,
    color: '#94A3B8',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  whChip: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  whChipActive: { backgroundColor: '#0F172A', borderColor: '#0F172A' },
  whChipText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  whChipTextActive: { color: '#FFFFFF' },
  scanInputRow: { flexDirection: 'row', gap: 8 },
  scanCameraBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#0284C7',
  },
  scanCameraBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  skuBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 10,
    gap: 2,
  },
  skuName: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  skuFormula: { fontSize: 11, color: '#475569', fontFamily: 'monospace', marginTop: 2 },
  uomRow: { flexDirection: 'row', gap: 8 },
  uomBtn: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  uomBtnActive: { backgroundColor: '#0284C7', borderColor: '#0284C7' },
  uomBtnText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  uomBtnTextActive: { color: '#FFFFFF' },
  conversionGrid: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  conversionResult: {
    flex: 1,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 8,
    padding: 10,
  },
  conversionEa: { fontSize: 16, fontWeight: '800', color: '#047857', fontFamily: 'monospace' },
  conversionKg: { fontSize: 11, color: '#065F46', fontFamily: 'monospace' },
  queueSummaryRow: { flexDirection: 'row', gap: 8 },
  queueMetric: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
  },
  ledgerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  ledgerText: { fontSize: 12, color: '#334155' },
  syncState: { fontSize: 11, fontWeight: '700' },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#0F172A',
    borderTopWidth: 2,
    borderTopColor: '#F59E0B',
    paddingHorizontal: 6,
    paddingTop: 6,
    paddingBottom: Platform.OS === 'ios' ? 20 : 10,
  },
  bottomNavItem: {
    flex: 1,
    minHeight: 50,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 8,
  },
  bottomNavItemActive: { backgroundColor: 'rgba(245, 158, 11, 0.14)' },
  bottomNavLabel: { fontSize: 11, fontWeight: '600', color: '#94A3B8' },
  bottomNavLabelActive: { color: '#F59E0B', fontWeight: '800' },
  cameraContainer: { flex: 1, backgroundColor: '#0F172A' },
  cameraView: { flex: 1 },
  cameraControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
    backgroundColor: '#0F172A',
  },
  cameraCancelBtn: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#334155',
  },
  cameraCancelText: { color: '#FFFFFF', fontWeight: '600' },
  cameraShutterBtn: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 20,
    borderRadius: 8,
    backgroundColor: '#0284C7',
  },
  cameraShutterText: { color: '#FFFFFF', fontWeight: '700' },
  cameraHint: { color: '#CBD5E1', fontSize: 12, fontWeight: '500' },
});

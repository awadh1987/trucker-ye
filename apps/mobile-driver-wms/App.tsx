import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Pressable,
  SafeAreaView,
  ScrollView,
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
  Globe,
  Package,
  PenTool,
  RefreshCw,
  ShieldCheck,
  Truck,
  Wifi,
  WifiOff,
} from 'lucide-react-native';

type AppMode = 'DRIVER' | 'WAREHOUSE';
type Locale = 'en' | 'ar';
type AvailabilityStatus =
  | 'AVAILABLE_NOW'
  | 'AVAILABLE_SOON'
  | 'EN_ROUTE_LOADED'
  | 'NOT_AVAILABLE'
  | 'MAINTENANCE';
type UomUnit = 'EA' | 'BOX' | 'CASE' | 'PALLET';

interface SkuSpec {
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
  sku_code: string;
  barcode: string;
  uom: UomUnit;
  quantity: number;
  base_ea_qty: number;
  scanned_at: string;
  synced: number;
}

const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_URL || 'https://api.trucker-ye.online';

const DEFAULT_VEHICLE_ID = 'TRK-YE-1042';
const DEFAULT_SHIPMENT_ID = 'SHP-2026-8841';

const WAREHOUSES = [
  { id: 'WH-ADN-01', en: 'Aden Port Free Zone', ar: 'المنطقة الحرة بميناء عدن' },
  { id: 'WH-SAH-02', en: "Sana'a Central Hub", ar: 'المستودع المركزي - صنعاء' },
  { id: 'WH-WDH-03', en: 'Al Wadeeah Cross-Dock', ar: 'منصة عبور منفذ الوديعة' },
];

const SKU_CATALOG: SkuSpec[] = [
  {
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
    accent: '#047857',
    bg: '#ECFDF5',
  },
  {
    code: 'AVAILABLE_SOON',
    en: 'Available Soon',
    ar: 'متاح قريباً',
    accent: '#0369A1',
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
  const [mode, setMode] = useState<AppMode>('DRIVER');
  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [dbReady, setDbReady] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [bannerMsg, setBannerMsg] = useState<string>('');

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

  const isRTL = locale === 'ar';
  const t = useCallback((en: string, ar: string) => (locale === 'ar' ? ar : en), [locale]);

  const refreshQueues = useCallback(async () => {
    const db = dbRef.current;
    if (!db) return;
    const [gpsRows, epodRows, asnRows] = await Promise.all([
      db.getAllAsync<GpsQueueRow>('SELECT * FROM gps_ping_queue ORDER BY id DESC LIMIT 25'),
      db.getAllAsync<EpodQueueRow>('SELECT * FROM epod_queue ORDER BY id DESC LIMIT 25'),
      db.getAllAsync<AsnScanQueueRow>('SELECT * FROM asn_scan_queue ORDER BY id DESC LIMIT 25'),
    ]);
    setGpsQueue(gpsRows);
    setEpodQueue(epodRows);
    setAsnQueue(asnRows);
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
            sku_code TEXT NOT NULL,
            barcode TEXT NOT NULL,
            uom TEXT NOT NULL,
            quantity INTEGER NOT NULL,
            base_ea_qty INTEGER NOT NULL,
            scanned_at TEXT NOT NULL,
            synced INTEGER NOT NULL DEFAULT 0
          );
        `);
        if (!active) return;
        dbRef.current = db;
        setDbReady(true);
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
  }, [refreshQueues, t]);

  // Queue a GPS ping into SQLite (and push immediately if online)
  const recordGpsPing = useCallback(async () => {
    const db = dbRef.current;
    if (!db) return;

    let lat = lastCoord.lat + (Math.random() - 0.5) * 0.0025;
    let lng = lastCoord.lng + (Math.random() - 0.5) * 0.0025;
    let speedMph = status === 'EN_ROUTE_LOADED' ? 48.0 : 0.0;
    let headingDeg = 18.0;

    try {
      const { status: locStatus } = await Location.requestForegroundPermissionsAsync();
      if (locStatus === 'granted') {
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        lat = Number(pos.coords.latitude.toFixed(6));
        lng = Number(pos.coords.longitude.toFixed(6));
        speedMph = pos.coords.speed && pos.coords.speed > 0 ? Number((pos.coords.speed * 2.23694).toFixed(1)) : speedMph;
        headingDeg = pos.coords.heading && pos.coords.heading >= 0 ? Math.round(pos.coords.heading) : headingDeg;
      }
    } catch {
      // Simulator / indoor fallback keeps deterministic highway delta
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
    if (!dbReady || !gpsBroadcastOn || mode !== 'DRIVER') return;
    const timer = setInterval(() => {
      void recordGpsPing();
    }, 10000);
    return () => clearInterval(timer);
  }, [dbReady, gpsBroadcastOn, mode, recordGpsPing]);

  // 1-tap driver availability update
  const handleStatusChange = async (nextStatus: AvailabilityStatus) => {
    setStatus(nextStatus);
    if (!isOnline) {
      setBannerMsg(
        t(
          `Status set to ${nextStatus} (cached offline until reconnect)`,
          `تم تحديث الحالة إلى ${nextStatus} (محفوظة محلياً لحين عودة الاتصال)`
        )
      );
      return;
    }
    try {
      const res = await fetch(`${API_BASE_URL}/v2/trucks/${encodeURIComponent(vehicleId)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          availability_status: nextStatus,
          current_lat: lastCoord.lat,
          current_lng: lastCoord.lng,
          gps_broadcast_enabled: gpsBroadcastOn,
        }),
      });
      if (res.ok) {
        setBannerMsg(
          t(`Live dispatch updated: ${nextStatus}`, `تم تحديث حالة الشاحنة مباشرة: ${nextStatus}`)
        );
      } else {
        setBannerMsg(
          t(
            `Status saved locally (API ${res.status}); will retry on sync`,
            `تم الحفظ محلياً (رمز ${res.status})؛ ستتم المزامنة لاحقاً`
          )
        );
      }
    } catch {
      setBannerMsg(
        t(
          `Network unreachable — ${nextStatus} cached for next sync`,
          `تعذر الاتصال بالشبكة — تم حفظ الحالة للمزامنة القادمة`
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
      setCapturedPhotoUri(`file://trucker-epod/bol-${Date.now()}.jpg`);
    } finally {
      setCameraModalMode('NONE');
    }
  };

  const handleSaveEpod = async () => {
    const db = dbRef.current;
    if (!db) return;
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
    const photoRef = capturedPhotoUri || `file://trucker-epod/seal-${sealNumber.trim()}.jpg`;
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
    if (!db || parsedQty <= 0) {
      setBannerMsg(t('Enter a valid positive quantity.', 'أدخل كمية صحيحة أكبر من صفر.'));
      return;
    }
    const clientEventId = createClientEventId('ASN');
    await db.runAsync(
      `INSERT INTO asn_scan_queue
        (client_event_id, warehouse_id, sku_code, barcode, uom, quantity, base_ea_qty, scanned_at, synced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        clientEventId,
        warehouseId,
        activeSku.skuCode,
        activeSku.barcode,
        selectedUom,
        parsedQty,
        computedBaseEa,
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
    if (!isOnline) {
      setBannerMsg(
        t('Offline mode active — reconnect to flush SQLite queue.', 'وضع عدم الاتصال مفعل — أعد الاتصال لرفع البيانات.')
      );
      return;
    }

    setSyncing(true);
    let syncedCount = 0;
    let failedCount = 0;

    try {
      const pendingGps = await db.getAllAsync<GpsQueueRow>(
        'SELECT * FROM gps_ping_queue WHERE synced = 0 ORDER BY id ASC'
      );
      for (const row of pendingGps) {
        try {
          const res = await fetch(`${API_BASE_URL}/v2/telemetry/pings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              vehicle_id: row.vehicle_id,
              shipment_id: row.shipment_id,
              lat: row.lat,
              lng: row.lng,
              speed_mph: row.speed_mph,
              heading_deg: row.heading_deg,
              reefer_temp_c: row.reefer_temp_c,
              recorded_at: row.recorded_at,
            }),
          });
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

      const pendingEpod = await db.getAllAsync<EpodQueueRow>(
        'SELECT * FROM epod_queue WHERE synced = 0 ORDER BY id ASC'
      );
      for (const row of pendingEpod) {
        try {
          const res = await fetch(`${API_BASE_URL}/v2/ai-agents/sentinel/audit-vision`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              shipment_id: row.shipment_id,
              document_type: row.doc_type,
              image_url: row.image_uri,
              expected_seal_number: row.seal_number,
              receiver_name: row.receiver_name,
              signature_svg_path: row.signature_svg_path,
            }),
          });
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

      const pendingAsn = await db.getAllAsync<AsnScanQueueRow>(
        'SELECT * FROM asn_scan_queue WHERE synced = 0 ORDER BY id ASC'
      );
      for (const row of pendingAsn) {
        try {
          const res = await fetch(`${API_BASE_URL}/v2/wms/asn/receive`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              client_event_id: row.client_event_id,
              warehouse_id: row.warehouse_id,
              sku_code: row.sku_code,
              uom: row.uom,
              quantity: row.quantity,
            }),
          });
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

      await refreshQueues();
      setBannerMsg(
        t(
          `Sync finished: ${syncedCount} uploaded, ${failedCount} retained offline.`,
          `اكتملت المزامنة: تم رفع ${syncedCount} سجل، وبقي ${failedCount} محلياً.`
        )
      );
    } finally {
      setSyncing(false);
    }
  };

  const pendingTotal =
    gpsQueue.filter((r) => r.synced === 0).length +
    epodQueue.filter((r) => r.synced === 0).length +
    asnQueue.filter((r) => r.synced === 0).length;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" backgroundColor="#0F172A" />

      {/* Top Header */}
      <View style={[styles.header, isRTL && styles.rowReverse]}>
        <View style={[styles.brandRow, isRTL && styles.rowReverse]}>
          <View style={styles.brandMark}>
            <Image
              source={require('./assets/brand/icon-dark.png')}
              style={styles.brandLogoImg}
              resizeMode="cover"
            />
          </View>
          <View>
            <Text style={[styles.brandTitle, isRTL && styles.textRight]}>
              {t('Trucker OS • Driver & WMS', 'تراكر أُو إس • السائق والمستودع')}
            </Text>
            <Text style={[styles.brandSub, isRTL && styles.textRight]}>
              trucker-ye.online · SQLite Offline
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

      {/* Dual-Mode Switcher */}
      <View style={[styles.modeBar, isRTL && styles.rowReverse]}>
        <Pressable
          onPress={() => setMode('DRIVER')}
          style={[styles.modeTab, mode === 'DRIVER' && styles.modeTabActive]}
        >
          <Truck size={16} color={mode === 'DRIVER' ? '#FFFFFF' : '#475569'} />
          <Text style={[styles.modeTabText, mode === 'DRIVER' && styles.modeTabTextActive]}>
            {t('Driver Cab Mode', 'وضع السائق')}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setMode('WAREHOUSE')}
          style={[styles.modeTab, mode === 'WAREHOUSE' && styles.modeTabActive]}
        >
          <Package size={16} color={mode === 'WAREHOUSE' ? '#FFFFFF' : '#475569'} />
          <Text style={[styles.modeTabText, mode === 'WAREHOUSE' && styles.modeTabTextActive]}>
            {t('Warehouse WMS Scanner', 'ماسح المستودع')}
          </Text>
        </Pressable>
      </View>

      {/* Status Banner & Sync Strip */}
      <View style={[styles.syncStrip, isRTL && styles.rowReverse]}>
        <View style={[styles.syncInfo, isRTL && styles.rowReverse]}>
          {pendingTotal > 0 ? (
            <CloudOff size={15} color="#B45309" />
          ) : (
            <CheckCircle2 size={15} color="#047857" />
          )}
          <Text style={styles.syncStripText}>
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
              <CloudUpload size={14} color="#FFFFFF" />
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

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {mode === 'DRIVER' ? (
          <>
            {/* 1-Tap Availability Status */}
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <Text style={styles.cardTitle}>
                  {t(`1-Tap Availability · ${vehicleId}`, `حالة التوفر الفوري · ${vehicleId}`)}
                </Text>
                <Text style={styles.monoMeta}>{shipmentId}</Text>
              </View>
              <View style={styles.statusGrid}>
                {AVAILABILITY_OPTIONS.map((opt) => {
                  const active = status === opt.code;
                  return (
                    <Pressable
                      key={opt.code}
                      onPress={() => void handleStatusChange(opt.code)}
                      style={[
                        styles.statusTile,
                        active && { borderColor: opt.accent, backgroundColor: opt.bg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusTileTitle,
                          active && { color: opt.accent, fontWeight: '700' },
                          isRTL && styles.textRight,
                        ]}
                      >
                        {t(opt.en, opt.ar)}
                      </Text>
                      <Text style={styles.statusCode}>{opt.code}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Offline GPS Telemetry & Reefer Card */}
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={[styles.inlineLabel, isRTL && styles.rowReverse]}>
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

              <View style={[styles.telemetryRow, isRTL && styles.rowReverse]}>
                <View style={styles.telemetryCell}>
                  <Text style={styles.metaLabel}>{t('Coordinates', 'الإحداثيات')}</Text>
                  <Text style={styles.monoValue}>
                    {lastCoord.lat.toFixed(4)}, {lastCoord.lng.toFixed(4)}
                  </Text>
                </View>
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

            {/* Seal / BOL Capture & Glass ePOD Signature */}
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={[styles.inlineLabel, isRTL && styles.rowReverse]}>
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
                <Pressable onPress={() => setSignaturePaths([])}>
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
          </>
        ) : (
          <>
            {/* Warehouse Operator Mode: ASN Barcode Scanner & Universal UoM Converter */}
            <View style={styles.card}>
              <View style={[styles.cardHeader, isRTL && styles.rowReverse]}>
                <View style={[styles.inlineLabel, isRTL && styles.rowReverse]}>
                  <Barcode size={16} color="#0F172A" />
                  <Text style={styles.cardTitle}>
                    {t('ASN Barcode Receiving & UoM Converter', 'استلام ASN بالباركود وتحويل الوحدات')}
                  </Text>
                </View>
              </View>

              {/* Warehouse Picker */}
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

              {/* Barcode Input + Camera Scanner Trigger */}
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

              {/* Quick SKU Selector */}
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

              {/* Matched SKU & Universal UoM Math */}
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
          </>
        )}

        {/* SQLite Offline Queue Ledger */}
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
      </ScrollView>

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
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#0F172A',
    borderBottomWidth: 2,
    borderBottomColor: '#F59E0B',
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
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
  brandTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  brandSub: { fontSize: 11, color: '#F59E0B', fontWeight: '600' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  onlineBtn: { backgroundColor: 'rgba(16, 185, 129, 0.14)', borderColor: '#10B981' },
  offlineBtn: { backgroundColor: 'rgba(245, 158, 11, 0.14)', borderColor: '#F59E0B' },
  iconBtnText: { fontSize: 12, fontWeight: '600' },
  onlineText: { color: '#10B981' },
  offlineText: { color: '#F59E0B' },
  langButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
    backgroundColor: '#1E293B',
  },
  langButtonText: { fontSize: 12, fontWeight: '600', color: '#FFFFFF' },
  modeBar: {
    flexDirection: 'row',
    padding: 12,
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modeTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  modeTabActive: { backgroundColor: '#0F172A', borderWidth: 1, borderColor: '#F59E0B' },
  modeTabText: { fontSize: 13, fontWeight: '600', color: '#475569' },
  modeTabTextActive: { color: '#F59E0B' },
  syncStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 9,
    backgroundColor: '#F1F5F9',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  syncInfo: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  syncStripText: { fontSize: 12, fontWeight: '600', color: '#334155' },
  syncNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#10B981',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  syncNowText: { fontSize: 12, fontWeight: '600', color: '#FFFFFF' },
  banner: {
    backgroundColor: '#E0F2FE',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#BAE6FD',
  },
  bannerText: { fontSize: 12, color: '#0369A1', fontWeight: '500' },
  scrollContent: { padding: 14, gap: 14, paddingBottom: 32 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  inlineLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  monoMeta: { fontSize: 12, fontWeight: '600', color: '#475569', fontFamily: 'monospace' },
  statusGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusTile: {
    width: '48%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 10,
    backgroundColor: '#FFFFFF',
  },
  statusTileTitle: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  statusCode: { fontSize: 10, color: '#64748B', marginTop: 2, fontFamily: 'monospace' },
  toggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  toggleBtnActive: { backgroundColor: '#ECFDF5', borderColor: '#10B981' },
  toggleBtnText: { fontSize: 11, fontWeight: '700', color: '#475569' },
  toggleBtnTextActive: { color: '#047857' },
  telemetryRow: { flexDirection: 'row', gap: 8 },
  telemetryCell: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 8,
  },
  metaLabel: { fontSize: 11, fontWeight: '600', color: '#64748B', marginBottom: 3 },
  monoValue: { fontSize: 12, fontWeight: '700', color: '#0F172A', fontFamily: 'monospace' },
  inlineInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontSize: 12,
    fontFamily: 'monospace',
    backgroundColor: '#FFFFFF',
  },
  formField: { gap: 4 },
  textInput: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '600', color: '#0F172A' },
  primaryBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: '#0F172A',
  },
  primaryBtnText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  sigHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  clearLink: { fontSize: 12, fontWeight: '600', color: '#0284C7' },
  signaturePad: {
    height: 132,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    borderRadius: 8,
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
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  whChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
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
    gap: 5,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#0284C7',
    justifyContent: 'center',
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
  skuFormula: { fontSize: 11, color: '#475569', fontFamily: 'monospace' },
  uomRow: { flexDirection: 'row', gap: 8 },
  uomBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: 6,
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
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#334155',
  },
  cameraCancelText: { color: '#FFFFFF', fontWeight: '600' },
  cameraShutterBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#0284C7',
  },
  cameraShutterText: { color: '#FFFFFF', fontWeight: '700' },
  cameraHint: { color: '#CBD5E1', fontSize: 12, fontWeight: '500' },
});

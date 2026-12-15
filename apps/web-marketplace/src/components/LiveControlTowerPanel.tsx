'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Gauge,
  MapPin,
  MessageSquare,
  Navigation,
  Radar,
  Radio,
  RefreshCw,
  Shield,
  ThermometerSnowflake,
  Truck,
} from 'lucide-react';
import type {
  DetentionSummary,
  LogisticsHub,
  TelemetryHealthStatus,
  TelemetryPingRecord,
  TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { YemenGccCorridorMap } from './YemenGccCorridorMap';

interface ControlTowerUnit {
  id: string;
  slug: string;
  plate: string;
  model: string;
  type: string;
  driver: string;
  license: string;
  status: string;
  privacyMode: 'LIVE_SHIPMENT' | 'CITY_LEVEL';
  carrierSlug: string | null;
  carrierNameEn: string | null;
  carrierNameAr: string | null;
  cityEn: string | null;
  cityAr: string | null;
  corridorLabelEn: string | null;
  corridorLabelAr: string | null;
  hasReeferUnit: boolean;
  gccCrossBorderApproved: boolean;
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDeg: number;
  reeferTempCelsius: number | null;
  hosRemainingHours: number | null;
  healthStatus: TelemetryHealthStatus;
  geofenceState: string;
  detention: DetentionSummary | null;
  estimatedEtaHours: number | null;
  remainingDistanceKm: number | null;
  shipmentId: string | null;
  shipmentRef: string | null;
  shipmentTitleEn: string | null;
  shipmentTitleAr: string | null;
  shipmentStatus: string | null;
  shipperSlug: string | null;
  shipperNameEn: string | null;
  shipperNameAr: string | null;
  trackingToken: string | null;
  shareableTrackPath: string | null;
  rateUsdCents: number;
  lastPingAt: string | null;
  originHub: LogisticsHub | null;
  destinationHub: LogisticsHub | null;
  latestPing: TelemetryPingRecord | null;
  pings: TelemetryPingRecord[];
}

interface GeofenceEventItem {
  id: string;
  source: 'PING' | 'AUDIT';
  shipmentId: string | null;
  shipmentRef: string | null;
  truckId: string | null;
  plate: string | null;
  geofenceState: string;
  healthStatus: TelemetryHealthStatus;
  titleEn: string;
  titleAr: string;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  recordedAt: string;
}

interface ControlTowerSummary {
  totalTrucks: number;
  availableNow: number;
  availableSoon: number;
  enRouteLoaded: number;
  onTimeCount: number;
  weatherTrafficRiskCount: number;
  delayedExceptionCount: number;
  activeGeofenceAlerts: number;
  activeFreightValueUsdCents: number;
  halfMileMeters: number;
  generatedAt: string;
}

interface LiveControlTowerPanelProps {
  mode: 'CARRIER' | 'SHIPPER';
  onOpenShipmentChat?: (shipmentId: string) => void;
}

export function LiveControlTowerPanel({
  mode,
  onOpenShipmentChat,
}: LiveControlTowerPanelProps) {
  const { t, locale, formatMoney, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [summary, setSummary] = useState<ControlTowerSummary | null>(null);
  const [units, setUnits] = useState<ControlTowerUnit[]>([]);
  const [geofenceEvents, setGeofenceEvents] = useState<GeofenceEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [healthFilter, setHealthFilter] = useState<string>('ALL');
  const [selectedUnitId, setSelectedUnitId] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string>('');
  const [pingBusy, setPingBusy] = useState<string>('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadControlTower = useCallback(async () => {
    try {
      const res = await authFetch('/v2/telemetry/control-tower');
      if (!res.ok) return;
      const data = await res.json();
      setSummary(data.summary || null);
      const nextUnits: ControlTowerUnit[] = Array.isArray(data.units) ? data.units : [];
      setUnits(nextUnits);
      setGeofenceEvents(Array.isArray(data.geofenceEvents) ? data.geofenceEvents : []);
      setSelectedUnitId((prev) => {
        if (prev && nextUnits.some((u) => u.id === prev)) return prev;
        const firstLive = nextUnits.find((u) => u.privacyMode === 'LIVE_SHIPMENT');
        return firstLive?.id || nextUnits[0]?.id || '';
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    loadControlTower();
  }, [loadControlTower]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      loadControlTower();
    }, 30_000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadControlTower]);

  const filteredUnits = useMemo(() => {
    return units.filter((u) => {
      if (statusFilter !== 'ALL' && u.status !== statusFilter) return false;
      if (healthFilter !== 'ALL' && u.healthStatus !== healthFilter) return false;
      return true;
    });
  }, [units, statusFilter, healthFilter]);

  const selectedUnit = useMemo(
    () => units.find((u) => u.id === selectedUnitId) || filteredUnits[0] || null,
    [units, selectedUnitId, filteredUnits]
  );

  const mapTrucks: TruckUnitSummary[] = useMemo(
    () =>
      filteredUnits.map((u) => ({
        id: u.id,
        slug: u.slug,
        plate: u.plate,
        model: u.model,
        type: u.type,
        driver: u.driver,
        license: u.license,
        rate: u.rateUsdCents,
        status: u.status,
        city_en: u.cityEn || undefined,
        city_ar: u.cityAr || undefined,
        corridorLabelEn: u.corridorLabelEn || undefined,
        corridorLabelAr: u.corridorLabelAr || undefined,
        carrier_slug: u.carrierSlug || undefined,
        carrier_name_en: u.carrierNameEn || undefined,
        carrier_name_ar: u.carrierNameAr || undefined,
        gcc_cross_border_approved: u.gccCrossBorderApproved,
        has_reefer_unit: u.hasReeferUnit,
        latitude: u.latitude,
        longitude: u.longitude,
        lastPingAt: u.lastPingAt || undefined,
      })),
    [filteredUnits]
  );

  const handleCopyTrack = async (unit: ControlTowerUnit) => {
    if (!unit.shareableTrackPath) return;
    const url =
      typeof window !== 'undefined'
        ? `${window.location.origin}${unit.shareableTrackPath}`
        : `https://trucker-ye.online${unit.shareableTrackPath}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(unit.id);
      setTimeout(() => setCopiedId(''), 2200);
    } catch {
      setCopiedId('');
    }
  };

  const handleEmitControlPing = async (
    unit: ControlTowerUnit,
    preset: 'PICKUP' | 'DEPART_PICKUP' | 'WEATHER_RISK' | 'DELIVERY'
  ) => {
    if (!unit.shipmentId) return;
    setPingBusy(preset);
    setFeedback(null);
    try {
      let lat = unit.latitude;
      let lng = unit.longitude;
      let speed = 64;
      let health: TelemetryHealthStatus = 'ON_TIME';
      let noteEn = '';
      let noteAr = '';

      if (preset === 'PICKUP' && unit.originHub) {
        lat = unit.originHub.latitude;
        lng = unit.originHub.longitude;
        speed = 4;
        noteEn = `Entered 0.5-mile pickup geofence at ${unit.originHub.name_en}.`;
        noteAr = `دخول السياج الجغرافي للاستلام (0.5 ميل) في ${unit.originHub.name_ar}.`;
      } else if (preset === 'DEPART_PICKUP' && unit.originHub && unit.destinationHub) {
        lat = unit.originHub.latitude + (unit.destinationHub.latitude - unit.originHub.latitude) * 0.25;
        lng = unit.originHub.longitude + (unit.destinationHub.longitude - unit.originHub.longitude) * 0.25;
        speed = 72;
        noteEn = `Departed 0.5-mile pickup geofence — rolling on corridor.`;
        noteAr = `مغادرة سياج الاستلام (0.5 ميل) — الشاحنة في مسار الممر.`;
      } else if (preset === 'WEATHER_RISK') {
        speed = 38;
        health = 'WEATHER_TRAFFIC_RISK';
        noteEn = `Corridor dust / mountain pass advisory — reduced speed to 38 km/h.`;
        noteAr = `تنبيه غبار/ازدحام على الممر — خفض السرعة إلى 38 كم/س.`;
      } else if (preset === 'DELIVERY' && unit.destinationHub) {
        lat = unit.destinationHub.latitude;
        lng = unit.destinationHub.longitude;
        speed = 0;
        noteEn = `Arrived inside 0.5-mile delivery geofence at ${unit.destinationHub.name_en}.`;
        noteAr = `الوصول داخل سياج التسليم (0.5 ميل) في ${unit.destinationHub.name_ar}.`;
      }

      const res = await authFetch('/v2/telemetry/pings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          truck_id: unit.id,
          shipment_id: unit.shipmentId,
          latitude: lat,
          longitude: lng,
          speed_kmh: speed,
          heading_deg: unit.headingDeg || 135,
          health_status: health,
          checkpoint_note_en: noteEn,
          checkpoint_note_ar: noteAr,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Ping rejected.', 'تعذر تسجيل الإشارة.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `GPS Ping recorded for ${unit.plate} · Geofence: ${data.geofence_state}`,
          `تم تسجيل إشارة GPS للشاحنة ${unit.plate} · السياج: ${data.geofence_state}`
        ),
      });
      await loadControlTower();
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Network error sending telemetry ping.', 'خطأ شبكة أثناء إرسال إشارة التتبع.'),
      });
    } finally {
      setPingBusy('');
    }
  };

  const renderStatusPill = (status: string) => {
    if (status === 'AVAILABLE_NOW') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/15 border border-[#10B981]/40 px-2.5 py-0.5 text-[11px] font-bold text-[#10B981]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
          {t('AVAILABLE NOW', 'متاح الآن')}
        </span>
      );
    }
    if (status === 'EN_ROUTE_LOADED') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 px-2.5 py-0.5 text-[11px] font-bold text-[#F59E0B]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse" />
          {t('EN ROUTE LOADED', 'في الطريق محمّل')}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/35 px-2.5 py-0.5 text-[11px] font-bold text-sky-400">
        {status.replace(/_/g, ' ')}
      </span>
    );
  };

  const renderHealthPill = (health: TelemetryHealthStatus) => {
    if (health === 'DELAYED_EXCEPTION') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 border border-rose-500/40 px-2 py-0.5 text-[10px] font-bold text-rose-400">
          <AlertTriangle className="w-3 h-3" />
          {t('Delayed Exception', 'تأخر طارئ')}
        </span>
      );
    }
    if (health === 'WEATHER_TRAFFIC_RISK') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/40 px-2 py-0.5 text-[10px] font-bold text-[#F59E0B]">
          <AlertTriangle className="w-3 h-3" />
          {t('Weather / Traffic Risk', 'تنبيه طقس / طريق')}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#10B981]/15 border border-[#10B981]/35 px-2 py-0.5 text-[10px] font-bold text-[#10B981]">
        <CheckCircle2 className="w-3 h-3" />
        {t('On Time', 'في الموعد')}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="theme-card rounded-2xl p-4 sm:p-5 border border-[#F59E0B]/25 bg-gradient-to-br from-[#0F172A]/85 via-[#0F172A]/60 to-[#10B981]/10">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F59E0B]">
              <Radar className="w-4 h-4" />
              <span>
                {mode === 'CARRIER'
                  ? t('Carrier Live GPS & Geofence Control Tower', 'برج مراقبة GPS والسياج الجغرافي للناقل')
                  : t('Shipper Live Corridor & Geofence Control Tower', 'برج مراقبة الشحنات والسياج الجغرافي للشاحن')}
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              {t(
                'Real-Time Fleet Telemetry, 0.5-Mile Geofencing & Privacy-Scoped Tracking',
                'تتبع الأسطول لحظياً، السياج الجغرافي 0.5 ميل، وحماية الخصوصية'
              )}
            </h2>
            <p className="text-xs theme-muted">
              {t(
                'Public available units broadcast city-level privacy coordinates; active dispatched shipments stream live GPS, 0.5-mile (804.7m) arrival/departure geofence events, and shareable /track/ tokens.',
                'تعرض الشاحنات المتاحة إحداثيات على مستوى المدينة حفاظاً على الخصوصية، بينما تبث الشحنات النشطة موقع GPS المباشر، أحداث السياج الجغرافي (0.5 ميل)، وروابط التتبع الفورية.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold border transition ${
                autoRefresh
                  ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                  : 'theme-panel border-white/10 theme-muted'
              }`}
            >
              <Radio className={`w-3.5 h-3.5 ${autoRefresh ? 'animate-pulse' : ''}`} />
              {autoRefresh ? t('Live 30s Sync ON', 'مزامنة 30ث نشطة') : t('Live Sync Paused', 'المزامنة متوقفة')}
            </button>
            <button
              type="button"
              onClick={() => loadControlTower()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] text-slate-950 px-3.5 py-2 text-xs font-extrabold hover:bg-amber-400 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('Refresh Telemetry', 'تحديث القياسات')}
            </button>
          </div>
        </div>

        {/* KPI Bar */}
        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-4">
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('Tracked Units', 'الوحدات المراقبة')}</div>
              <div className="text-lg font-extrabold mt-0.5">{summary.totalTrucks}</div>
            </div>
            <div className="theme-panel rounded-xl p-3 border border-[#10B981]/25">
              <div className="text-[11px] text-[#10B981] font-semibold">{t('Available Now', 'متاح الآن')}</div>
              <div className="text-lg font-extrabold text-[#10B981] mt-0.5">{summary.availableNow}</div>
            </div>
            <div className="theme-panel rounded-xl p-3 border border-[#F59E0B]/25">
              <div className="text-[11px] text-[#F59E0B] font-semibold">{t('En Route Loaded', 'في الطريق محمّل')}</div>
              <div className="text-lg font-extrabold text-[#F59E0B] mt-0.5">{summary.enRouteLoaded}</div>
            </div>
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('On Time / Risk', 'في الموعد / تنبيه')}</div>
              <div className="text-sm font-extrabold mt-1">
                <span className="text-[#10B981]">{summary.onTimeCount}</span>
                <span className="theme-muted mx-1">/</span>
                <span className="text-[#F59E0B]">{summary.weatherTrafficRiskCount + summary.delayedExceptionCount}</span>
              </div>
            </div>
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('0.5-mi Geofence Alerts', 'تنبيهات السياج')}</div>
              <div className="text-lg font-extrabold mt-0.5">{summary.activeGeofenceAlerts}</div>
            </div>
            <div className="theme-panel rounded-xl p-3">
              <div className="text-[11px] theme-muted">{t('Active Load Value', 'قيمة الشحن النشط')}</div>
              <div className="text-sm font-extrabold text-[#10B981] mt-1">
                {formatMoney(summary.activeFreightValueUsdCents || 0)}
              </div>
            </div>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-semibold border ${
            feedback.kind === 'ok'
              ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Interactive Corridor Map */}
      <YemenGccCorridorMap
        trucks={mapTrucks}
        originHub={selectedUnit?.originHub || null}
        destinationHub={selectedUnit?.destinationHub || null}
        latestPing={selectedUnit?.latestPing || null}
        pings={selectedUnit?.pings || []}
        geofenceState={selectedUnit?.geofenceState}
        healthStatus={selectedUnit?.healthStatus || 'ON_TIME'}
      />

      {/* Filter Bar + Split Grid (Units List & Geofence Event Log) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 space-y-3">
          <div className="theme-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <Truck className="w-4 h-4 text-[#F59E0B]" />
                {t('Fleet & Active Shipment Telemetry', 'تتبع الأسطول والشحنات النشطة')}
                <span className="text-xs font-mono theme-muted">({filteredUnits.length})</span>
              </h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'AVAILABLE_NOW', 'EN_ROUTE_LOADED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      statusFilter === st
                        ? 'bg-[#F59E0B] text-slate-950'
                        : 'theme-panel theme-muted hover:text-white'
                    }`}
                  >
                    {st === 'ALL'
                      ? t('All Status', 'الكل')
                      : st === 'AVAILABLE_NOW'
                        ? t('Available', 'متاح')
                        : t('En Route', 'في الطريق')}
                  </button>
                ))}
                {(['ALL', 'ON_TIME', 'WEATHER_TRAFFIC_RISK', 'DELAYED_EXCEPTION'] as const).map((hl) => (
                  <button
                    key={hl}
                    type="button"
                    onClick={() => setHealthFilter(hl)}
                    className={`rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                      healthFilter === hl
                        ? 'bg-[#10B981] text-slate-950'
                        : 'theme-panel theme-muted hover:text-white'
                    }`}
                  >
                    {hl === 'ALL'
                      ? t('All Health', 'كل الحالات')
                      : hl === 'ON_TIME'
                        ? t('On Time', 'في الموعد')
                        : hl === 'WEATHER_TRAFFIC_RISK'
                          ? t('Risk', 'تنبيه')
                          : t('Delayed', 'تأخر')}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {filteredUnits.map((unit) => {
                const isSelected = selectedUnit?.id === unit.id;
                return (
                  <div
                    key={unit.id}
                    onClick={() => setSelectedUnitId(unit.id)}
                    className={`cursor-pointer rounded-xl p-3.5 border transition ${
                      isSelected
                        ? 'border-[#F59E0B] bg-[#F59E0B]/10'
                        : 'theme-panel border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-extrabold text-[#F59E0B]">
                            {unit.plate}
                          </span>
                          {renderStatusPill(unit.status)}
                          {renderHealthPill(unit.healthStatus)}
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                              unit.privacyMode === 'LIVE_SHIPMENT'
                                ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                                : 'bg-slate-500/15 border-slate-500/35 text-slate-300'
                            }`}
                          >
                            <Shield className="w-3 h-3" />
                            {unit.privacyMode === 'LIVE_SHIPMENT'
                              ? t('Live Shipment GPS', 'GPS مباشر للشحنة')
                              : t('City-Level Privacy', 'خصوصية على مستوى المدينة')}
                          </span>
                        </div>
                        <div className="text-xs font-semibold mt-1">
                          {unit.model} · {unit.driver}
                        </div>
                        <div className="text-[11px] theme-muted">
                          {isAr
                            ? unit.carrierNameAr || unit.carrierNameEn
                            : unit.carrierNameEn || unit.carrierNameAr}{' '}
                          · {isAr ? unit.cityAr || unit.cityEn : unit.cityEn || unit.cityAr}
                        </div>
                      </div>

                      <div className="text-end space-y-1">
                        <div className="text-xs font-extrabold text-[#10B981]">
                          {formatMoney(unit.rateUsdCents)}
                        </div>
                        <div className="text-[10px] font-mono theme-muted">
                          {unit.latitude.toFixed(unit.privacyMode === 'LIVE_SHIPMENT' ? 4 : 2)},{' '}
                          {unit.longitude.toFixed(unit.privacyMode === 'LIVE_SHIPMENT' ? 4 : 2)}
                        </div>
                      </div>
                    </div>

                    {/* Telemetry metrics row */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2.5 text-[11px]">
                      <div className="rounded-lg bg-black/20 px-2.5 py-1.5 flex items-center gap-1.5">
                        <Gauge className="w-3.5 h-3.5 text-[#F59E0B]" />
                        <span>
                          {unit.speedKmh} {t('km/h', 'كم/س')}
                        </span>
                      </div>
                      <div className="rounded-lg bg-black/20 px-2.5 py-1.5 flex items-center gap-1.5">
                        <Compass className="w-3.5 h-3.5 text-sky-400" />
                        <span className="truncate">{unit.geofenceState.replace(/_/g, ' ')}</span>
                      </div>
                      <div className="rounded-lg bg-black/20 px-2.5 py-1.5 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#10B981]" />
                        <span>
                          {unit.estimatedEtaHours !== null
                            ? `${unit.estimatedEtaHours}h ETA`
                            : t('Standby', 'جاهز')}
                        </span>
                      </div>
                      <div className="rounded-lg bg-black/20 px-2.5 py-1.5 flex items-center gap-1.5">
                        <ThermometerSnowflake className="w-3.5 h-3.5 text-cyan-300" />
                        <span>
                          {unit.reeferTempCelsius !== null
                            ? `${unit.reeferTempCelsius}°C`
                            : unit.hasReeferUnit
                              ? t('Reefer Ready', 'مبرّد جاهز')
                              : t('Dry Freight', 'شحن جاف')}
                        </span>
                      </div>
                    </div>

                    {/* Shipment / Action Bar */}
                    <div
                      className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-white/10"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="text-[11px]">
                        {unit.shipmentRef ? (
                          <span className="font-mono font-bold text-amber-300">
                            {unit.shipmentRef} ·{' '}
                            {isAr ? unit.shipmentTitleAr : unit.shipmentTitleEn}
                          </span>
                        ) : (
                          <span className="theme-muted">
                            {t('No active load — city-level privacy enforced', 'لا توجد شحنة نشطة — خصوصية المدينة مفعّلة')}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {unit.shareableTrackPath && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleCopyTrack(unit)}
                              className="inline-flex items-center gap-1 rounded-lg theme-panel border border-white/10 px-2.5 py-1 text-[11px] font-semibold hover:border-[#F59E0B]/50"
                            >
                              {copiedId === unit.id ? (
                                <Check className="w-3 h-3 text-[#10B981]" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedId === unit.id
                                ? t('Copied', 'تم النسخ')
                                : t('Share Track', 'نسخ رابط التتبع')}
                            </button>
                            <Link
                              href={unit.shareableTrackPath}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 px-2.5 py-1 text-[11px] font-bold text-[#10B981] hover:bg-[#10B981]/25"
                            >
                              <ExternalLink className="w-3 h-3" />
                              {t('Live Tracker', 'شاشة التتبع')}
                            </Link>
                          </>
                        )}
                        {unit.shipmentId && onOpenShipmentChat && (
                          <button
                            type="button"
                            onClick={() => onOpenShipmentChat(unit.shipmentId!)}
                            className="inline-flex items-center gap-1 rounded-lg theme-panel border border-white/10 px-2.5 py-1 text-[11px] font-semibold hover:border-sky-400/50"
                          >
                            <MessageSquare className="w-3 h-3 text-sky-400" />
                            {t('Dispatch Chat', 'محادثة التشغيل')}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Carrier quick geofence ping simulator for active shipment */}
                    {mode === 'CARRIER' && unit.shipmentId && isSelected && (
                      <div
                        className="mt-2.5 pt-2.5 border-t border-[#F59E0B]/20 flex flex-wrap items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-[10px] font-bold uppercase text-[#F59E0B] me-1">
                          {t('Emit GPS / Geofence Ping:', 'إرسال إشارة GPS / سياج:')}
                        </span>
                        {(
                          [
                            ['PICKUP', t('Pickup 0.5-mi', 'دخول سياج الاستلام')],
                            ['DEPART_PICKUP', t('Depart Pickup', 'مغادرة الاستلام')],
                            ['WEATHER_RISK', t('Weather/Traffic Alert', 'تنبيه طقس/طريق')],
                            ['DELIVERY', t('Delivery 0.5-mi', 'دخول سياج التسليم')],
                          ] as const
                        ).map(([preset, label]) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={Boolean(pingBusy)}
                            onClick={() => handleEmitControlPing(unit, preset)}
                            className="rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/35 px-2 py-1 text-[10px] font-bold text-[#F59E0B] hover:bg-[#F59E0B]/25 disabled:opacity-50"
                          >
                            {pingBusy === preset ? '...' : label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 0.5-Mile Geofence Arrival & Departure Event Log */}
        <div className="xl:col-span-5">
          <div className="theme-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <Navigation className="w-4 h-4 text-[#10B981]" />
                {t('0.5-Mile Geofence & Telemetry Event Log', 'سجل أحداث السياج الجغرافي (0.5 ميل)')}
              </h3>
              <span className="text-[11px] font-mono theme-muted">804.7m</span>
            </div>

            {geofenceEvents.length === 0 ? (
              <div className="theme-panel rounded-xl p-4 text-xs theme-muted">
                {t('No geofence transition events recorded yet.', 'لا توجد أحداث سياج جغرافي مسجلة بعد.')}
              </div>
            ) : (
              <div className="space-y-2 max-h-[540px] overflow-y-auto pe-1">
                {geofenceEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="theme-panel rounded-xl p-3 border border-white/10 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="rounded-md bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#F59E0B]">
                          {ev.geofenceState}
                        </span>
                        {ev.plate && (
                          <span className="font-mono text-[11px] font-bold">{ev.plate}</span>
                        )}
                        {ev.shipmentRef && (
                          <span className="font-mono text-[10px] text-[#10B981]">
                            {ev.shipmentRef}
                          </span>
                        )}
                      </div>
                      {renderHealthPill(ev.healthStatus)}
                    </div>
                    <div className="text-xs font-semibold">
                      {isAr ? ev.titleAr : ev.titleEn}
                    </div>
                    <div className="flex items-center justify-between text-[10px] theme-muted font-mono">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3" />
                        {ev.latitude !== null && ev.longitude !== null
                          ? `${ev.latitude}, ${ev.longitude}`
                          : t('Corridor Checkpoint', 'نقطة تفتيش الممر')}
                        {ev.speedKmh !== null ? ` · ${ev.speedKmh} km/h` : ''}
                      </span>
                      <span>{new Date(ev.recordedAt).toLocaleString()}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

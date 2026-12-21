'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Gauge,
  MessageCircle,
  Navigation,
  Package,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Thermometer,
  Timer,
  Truck,
  Wallet,
} from 'lucide-react';
import {
  buildWhatsAppDeepLink,
  type ShipmentDocumentRecord,
  type ShipmentOperationDetail,
  type TelemetryHealthStatus,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { YemenGccCorridorMap } from './YemenGccCorridorMap';
import { EpodEvidenceStudio } from './EpodEvidenceStudio';
import { OperationCommunicationHub } from './OperationCommunicationHub';
import { BrandedDocumentStudioModal } from './BrandedDocumentStudioModal';
import { PaymentLifecycleModal } from './PaymentLifecycleModal';

interface LiveOperationControlViewProps {
  identifier: string;
  mode: 'public' | 'operation';
}

const STAGE_ACTIONS: {
  nextStatus: string;
  en: string;
  ar: string;
  whenStatuses: string[];
}[] = [
  {
    nextStatus: 'AT_PICKUP',
    en: 'Pickup Check-In',
    ar: 'تسجيل الوصول للتحميل',
    whenStatuses: ['ASSIGNED', 'ESCROW_FUNDED', 'PUBLISHED', 'BIDDING'],
  },
  {
    nextStatus: 'IN_TRANSIT',
    en: 'Departed / In Transit',
    ar: 'انطلاق / في الطريق',
    whenStatuses: ['AT_PICKUP', 'ASSIGNED', 'ESCROW_FUNDED'],
  },
  {
    nextStatus: 'AT_BORDER',
    en: 'Customs / Border Checkpoint',
    ar: 'نقطة منفذ / جمارك',
    whenStatuses: ['IN_TRANSIT'],
  },
  {
    nextStatus: 'AT_DELIVERY',
    en: 'Arrived at Delivery Geofence',
    ar: 'وصول إلى موقع التسليم',
    whenStatuses: ['IN_TRANSIT', 'AT_BORDER'],
  },
  {
    nextStatus: 'DELIVERED',
    en: 'Mark Delivered (ePOD)',
    ar: 'تأكيد التسليم (ePOD)',
    whenStatuses: ['AT_DELIVERY', 'IN_TRANSIT', 'AT_BORDER'],
  },
];

export function LiveOperationControlView({ identifier, mode }: LiveOperationControlViewProps) {
  const { t, locale, formatMoney, authFetch, user } = useTrucker();
  const [detail, setDetail] = useState<ShipmentOperationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [pollingActive, setPollingActive] = useState(true);
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [paymentsOpen, setPaymentsOpen] = useState(false);

  // Live telemetry broadcast composer (for dispatchers/drivers in operation mode)
  const [pingPreset, setPingPreset] = useState<'MIDPOINT' | 'PICKUP_GEOFENCE' | 'DELIVERY_GEOFENCE'>(
    'MIDPOINT'
  );
  const [pingSpeed, setPingSpeed] = useState('72');
  const [pingHealth, setPingHealth] = useState<TelemetryHealthStatus>('ON_TIME');
  const [pingTemp, setPingTemp] = useState('3.4');
  const [pingNote, setPingNote] = useState('');

  const fetchDetail = useCallback(async () => {
    try {
      const endpoint =
        mode === 'public'
          ? `/v2/tracking/public/${encodeURIComponent(identifier)}`
          : `/v2/shipments/${encodeURIComponent(identifier)}`;
      const res = await authFetch(endpoint);
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(
          data?.detail || t('Shipment operation not found.', 'لم يتم العثور على هذه الشحنة.')
        );
        setDetail(null);
        return;
      }
      setDetail(data as ShipmentOperationDetail);
      setErrorMsg('');
    } catch {
      setErrorMsg(t('Unable to reach live telemetry service.', 'تعذر الاتصال بخدمة التتبع الحي.'));
    } finally {
      setLoading(false);
    }
  }, [authFetch, identifier, mode, t]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  useEffect(() => {
    if (!pollingActive) return;
    const timer = setInterval(() => {
      void fetchDetail();
    }, 8000);
    return () => clearInterval(timer);
  }, [pollingActive, fetchDetail]);

  const handleCopyShareLink = async () => {
    if (!detail?.trackingToken) return;
    const url =
      typeof window !== 'undefined'
        ? `${window.location.origin}/track/${detail.trackingToken}`
        : `https://trucker-ye.online/track/${detail.trackingToken}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2400);
    } catch {
      setCopied(false);
    }
  };

  const handleStageTransition = async (nextStatus: string, notesText?: string) => {
    if (!detail) return;
    setBusyAction(true);
    setActionMsg('');
    try {
      const res = await authFetch(`/v2/shipments/${encodeURIComponent(detail.id)}/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          next_status: nextStatus,
          notes: notesText || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.detail || t('Could not update stage.', 'تعذر تحديث مرحلة الشحنة.'));
        return;
      }
      setActionMsg(
        t(`Shipment updated to ${nextStatus}.`, `تم تحديث حالة الشحنة إلى ${nextStatus}.`)
      );
      await fetchDetail();
    } catch {
      setErrorMsg(t('Network error updating shipment stage.', 'خطأ في الاتصال أثناء تحديث المرحلة.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleBroadcastPing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBusyAction(true);
    setActionMsg('');

    const originLat = detail.originHub?.latitude ?? 15.3694;
    const originLng = detail.originHub?.longitude ?? 44.191;
    const destLat = detail.destinationHub?.latitude ?? 24.6408;
    const destLng = detail.destinationHub?.longitude ?? 46.7728;

    let lat = (originLat + destLat) / 2;
    let lng = (originLng + destLng) / 2;
    if (pingPreset === 'PICKUP_GEOFENCE') {
      lat = originLat + 0.0012;
      lng = originLng + 0.0011;
    } else if (pingPreset === 'DELIVERY_GEOFENCE') {
      lat = destLat - 0.0012;
      lng = destLng - 0.0011;
    } else if (detail.latestPing) {
      // Advance 20% closer toward destination hub
      lat = detail.latestPing.latitude + (destLat - detail.latestPing.latitude) * 0.22;
      lng = detail.latestPing.longitude + (destLng - detail.latestPing.longitude) * 0.22;
    }

    try {
      const res = await authFetch('/v2/telemetry/pings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shipment_id: detail.id,
          truck_id: detail.assignedTruckId || 'trk-002',
          latitude: Number(lat.toFixed(5)),
          longitude: Number(lng.toFixed(5)),
          speed_kmh: pingPreset === 'MIDPOINT' ? Number(pingSpeed) || 72 : 4,
          heading_deg: 24,
          reefer_temp_celsius: detail.requiresTempControl ? Number(pingTemp) : null,
          hos_remaining_hours: Math.max(2, Number(((detail.hosRemainingHours || 8) - 0.4).toFixed(1))),
          health_status: pingHealth,
          checkpoint_note_en:
            pingNote.trim() ||
            (pingPreset === 'DELIVERY_GEOFENCE'
              ? 'Entered 0.5-mile delivery geofence — unloading dock queued.'
              : pingPreset === 'PICKUP_GEOFENCE'
                ? 'Entered 0.5-mile pickup geofence — loading bay verified.'
                : 'Live corridor GPS telemetry ping recorded.'),
          checkpoint_note_ar:
            pingNote.trim() ||
            (pingPreset === 'DELIVERY_GEOFENCE'
              ? 'دخول السياج الجغرافي للتسليم (0.5 ميل) — بانتظار التفريغ.'
              : pingPreset === 'PICKUP_GEOFENCE'
                ? 'دخول السياج الجغرافي للتحميل (0.5 ميل) — تم توثيق رصيف التحميل.'
                : 'تم تسجيل إشارة GPS حية على الممر.'),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.detail || t('Failed to ingest telemetry ping.', 'تعذر إرسال إشارة التتبع.'));
        return;
      }
      setPingNote('');
      setActionMsg(
        t(
          `Telemetry ping ingested · Geofence: ${data.geofence_state}`,
          `تم تسجيل إشارة التتبع · السياج: ${data.geofence_state}`
        )
      );
      await fetchDetail();
    } catch {
      setErrorMsg(t('Network error broadcasting GPS ping.', 'خطأ في الاتصال أثناء إرسال إشارة GPS.'));
    } finally {
      setBusyAction(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 text-center text-sm theme-muted">
        {t('Connecting to live corridor telemetry...', 'جاري الاتصال بخدمة التتبع الحي...')}
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <div className="lightable-card rounded-2xl p-8 space-y-4">
          <div className="flex items-center gap-2 text-rose-500 font-bold text-sm">
            <AlertCircle className="w-5 h-5" />
            <span>{t('Tracking Reference Not Found', 'لم يتم العثور على مرجع التتبع')}</span>
          </div>
          <p className="text-sm theme-muted">
            {errorMsg ||
              t(
                'Check your shipment reference ID or shareable tracking token and try again.',
                'تحقق من رقم الشحنة أو رمز التتبع المشارك ثم أعد المحاولة.'
              )}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/market"
              className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs"
            >
              {t('Open Live Marketplace', 'الانتقال إلى سوق الشحن الحي')}
            </Link>
            <Link
              href="/login"
              className="px-4 py-2 rounded-xl border theme-surface text-xs font-semibold"
            >
              {t('Sign In to Organization Portal', 'تسجيل الدخول لبوابة المؤسسة')}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const health = detail.telemetryHealth || detail.latestPing?.healthStatus || 'ON_TIME';
  const healthBadge =
    health === 'DELAYED_EXCEPTION'
      ? {
          cls: 'bg-rose-500/15 text-rose-500',
          Icon: ShieldAlert,
          en: 'Delayed / Exception',
          ar: 'تأخير / استثناء',
        }
      : health === 'WEATHER_TRAFFIC_RISK'
        ? {
            cls: 'bg-amber-500/15 text-amber-500',
            Icon: AlertTriangle,
            en: 'Weather / Traffic Risk',
            ar: 'مخاطر طقس / مرور',
          }
        : {
            cls: 'bg-emerald-500/15 text-emerald-500',
            Icon: CheckCircle2,
            en: 'On-Time',
            ar: 'في الموعد',
          };
  const HealthIcon = healthBadge.Icon;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Top Action & Context Header */}
      <section className="lightable-card rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs theme-muted">
              <Link
                href={mode === 'public' ? '/market' : '/shipper-portal'}
                className="inline-flex items-center gap-1 hover:text-amber-500 font-semibold"
              >
                <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                <span>
                  {mode === 'public'
                    ? t('Marketplace', 'السوق المفتوح')
                    : t('Operations Portal', 'بوابة العمليات')}
                </span>
              </Link>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-bold text-amber-500" dir="ltr">
                {detail.ref}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{detail.status}</span>
              <span aria-hidden="true">·</span>
              <span>{detail.bookingMode || 'PUBLIC_BID'}</span>
            </div>

            <h1 className="text-xl sm:text-3xl font-extrabold leading-tight">
              {t(detail.titleEn, detail.titleAr)}
            </h1>
            <p className="text-xs sm:text-sm theme-muted">
              {t(detail.route, detail.routeAr || detail.route)} ·{' '}
              {detail.assignedCarrierNameEn
                ? t(
                    `Carrier: ${detail.assignedCarrierNameEn}`,
                    `الناقل: ${detail.assignedCarrierNameAr || detail.assignedCarrierNameEn}`
                  )
                : t('Awaiting Carrier Assignment', 'بانتظار تعيين الناقل')}
              {detail.assignedTruckPlate ? ` · ${detail.assignedTruckPlate}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap ${healthBadge.cls}`}
            >
              <HealthIcon className="w-4 h-4 shrink-0" />
              <span>{t(healthBadge.en, healthBadge.ar)}</span>
            </div>

            {mode === 'operation' && (
              <>
                <button
                  type="button"
                  onClick={() => setDocsOpen(true)}
                  className="px-3.5 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('Branded Docs (eBOL / Bill)', 'المستندات (بوليصة / فاتورة)')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentsOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('Payments, Hold & Close', 'الدفع والتجميد والإغلاق')}</span>
                </button>
              </>
            )}

            {detail.trackingToken && (
              <>
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className="px-3.5 py-2 rounded-xl border theme-surface text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap hover:border-amber-500/60 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>
                    {copied
                      ? t('Tracking Link Copied', 'تم نسخ رابط التتبع')
                      : t('Copy Shareable Tracking Link', 'نسخ رابط التتبع المشارك')}
                  </span>
                </button>
                <a
                  href={buildWhatsAppDeepLink({
                    phone: detail.contactPhone || '+967771234567',
                    locale,
                    operationRef: detail.ref,
                    routeLabel: t(detail.route, detail.routeAr || detail.route),
                    trackingUrl: `https://trucker-ye.online/track/${detail.trackingToken}`,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{t('Share via WhatsApp', 'مشاركة عبر واتساب')}</span>
                </a>
              </>
            )}

            <button
              type="button"
              onClick={() => setPollingActive((p) => !p)}
              className="px-3 py-2 rounded-xl border theme-surface text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              {pollingActive ? (
                <>
                  <Pause className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{t('Live 8s Poll', 'تحديث حي 8ث')}</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-amber-500" />
                  <span>{t('Paused', 'متوقف')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void fetchDetail()}
              aria-label={t('Refresh telemetry', 'تحديث التتبع')}
              className="p-2 rounded-xl border theme-surface hover:border-amber-500/60 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Telemetry Metrics Strip */}
        <div className="pt-4 border-t border-[var(--border-subtle)] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
          <div className="space-y-1">
            <div className="theme-muted flex items-center gap-1">
              <Gauge className="w-3.5 h-3.5 text-amber-500" />
              <span>{t('Speed / Heading', 'السرعة / الاتجاه')}</span>
            </div>
            <div className="font-mono text-base font-extrabold tabular-nums" dir="ltr">
              {detail.latestPing ? `${Math.round(detail.latestPing.speedKmh)} km/h` : '0 km/h'} ·{' '}
              {detail.latestPing ? `${detail.latestPing.headingDeg}°` : '—'}
            </div>
          </div>

          <div className="space-y-1">
            <div className="theme-muted flex items-center gap-1">
              <Navigation className="w-3.5 h-3.5 text-amber-500" />
              <span>{t('Remaining / ETA', 'المتبقي / الوصول')}</span>
            </div>
            <div className="font-mono text-base font-extrabold tabular-nums" dir="ltr">
              {detail.remainingDistanceKm} km · {detail.estimatedEtaHours}h
            </div>
          </div>

          <div className="space-y-1">
            <div className="theme-muted flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-amber-500" />
              <span>{t('Driver HOS Left', 'ساعات القيادة المتبقية')}</span>
            </div>
            <div className="font-mono text-base font-extrabold tabular-nums" dir="ltr">
              {detail.hosRemainingHours.toFixed(1)} hrs
            </div>
          </div>

          <div className="space-y-1">
            <div className="theme-muted flex items-center gap-1">
              <Thermometer className="w-3.5 h-3.5 text-sky-400" />
              <span>{t('Reefer Temp', 'حرارة التبريد')}</span>
            </div>
            <div className="font-mono text-base font-extrabold tabular-nums" dir="ltr">
              {detail.requiresTempControl
                ? `${detail.latestPing?.reeferTempCelsius ?? detail.targetTempCelsius ?? 4}°C`
                : t('Dry Cargo', 'شحن جاف')}
            </div>
          </div>

          <div className="space-y-1">
            <div className="theme-muted flex items-center gap-1">
              <Timer className="w-3.5 h-3.5 text-amber-500" />
              <span>{t('Geofence / Detention', 'السياج / الانتظار')}</span>
            </div>
            <div className="font-mono text-sm font-extrabold tabular-nums">
              {detail.detention.geofenceState}{' '}
              {detail.detention.billableDetentionCents > 0
                ? `(${formatMoney(detail.detention.billableDetentionCents)})`
                : ''}
            </div>
          </div>

          <div className="space-y-1">
            <div className="theme-muted flex items-center gap-1">
              <Scale className="w-3.5 h-3.5 text-emerald-500" />
              <span>{t('Contract / Escrow', 'العقد / الضمان')}</span>
            </div>
            <div className="font-mono text-base font-extrabold text-amber-500 tabular-nums">
              {formatMoney(detail.rate)}
            </div>
          </div>
        </div>
      </section>

      {actionMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/15 text-emerald-500 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Interactive Yemen-GCC Corridor Map */}
      <YemenGccCorridorMap
        originHub={detail.originHub}
        destinationHub={detail.destinationHub}
        latestPing={detail.latestPing}
        pings={detail.pings}
        geofenceState={detail.detention.geofenceState}
        healthStatus={health}
      />

      {/* Operation Dispatch & Telemetry Controls (Authenticated Operation Mode) */}
      {mode === 'operation' && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Trip Stage Advancement & Shipper Delivery Confirmation */}
          <div className="lg:col-span-6 lightable-card rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Truck className="w-4 h-4 text-amber-500" />
                <span>{t('Trip Milestone & Delivery Controls', 'التحكم بمراحل الرحلة وتأكيد التسليم')}</span>
              </h2>
              <span className="font-mono text-xs text-amber-500">{detail.status}</span>
            </div>

            <div className="flex flex-wrap gap-2">
              {STAGE_ACTIONS.map((act) => {
                const recommended = act.whenStatuses.includes(detail.status);
                return (
                  <button
                    key={act.nextStatus}
                    type="button"
                    disabled={busyAction || detail.status === act.nextStatus || detail.status === 'SETTLED'}
                    onClick={() => void handleStageTransition(act.nextStatus)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer transition-colors disabled:opacity-40 ${
                      recommended
                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                        : 'border theme-surface hover:border-amber-500/60'
                    }`}
                  >
                    {t(act.en, act.ar)}
                  </button>
                );
              })}

              {!detail.deliveryConfirmedByShipper &&
                ['AT_DELIVERY', 'DELIVERED', 'IN_TRANSIT'].includes(detail.status) && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() =>
                      void handleStageTransition(
                        'CONFIRM_DELIVERY',
                        'Shipper verified ePOD and confirmed safe delivery.'
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
                  >
                    {t('Shipper: Confirm Final Delivery', 'الشاحن: تأكيد الاستلام النهائي')}
                  </button>
                )}
            </div>

            <div className="text-xs theme-muted leading-relaxed pt-2 border-t border-[var(--border-subtle)]">
              {t(detail.corridorNotesEn, detail.corridorNotesAr)}
            </div>
          </div>

          {/* Live GPS Telemetry Ping Simulator / Driver Check-in */}
          <form
            onSubmit={handleBroadcastPing}
            className="lg:col-span-6 lightable-card rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Radio className="w-4 h-4 text-emerald-500" />
                <span>{t('Broadcast Live GPS Ping / Checkpoint', 'إرسال إشارة GPS حية / نقطة تفتيش')}</span>
              </h2>
              <span className="font-mono text-[11px] theme-muted">POST /v2/telemetry/pings</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="theme-muted font-semibold block">
                  {t('Corridor Position', 'الموقع على الممر')}
                </span>
                <select
                  value={pingPreset}
                  onChange={(e) =>
                    setPingPreset(
                      e.target.value as 'MIDPOINT' | 'PICKUP_GEOFENCE' | 'DELIVERY_GEOFENCE'
                    )
                  }
                  className="theme-input w-full rounded-xl px-3 py-2"
                >
                  <option value="MIDPOINT">{t('Advance Along Corridor', 'تقدم على الممر')}</option>
                  <option value="PICKUP_GEOFENCE">
                    {t('Inside Pickup Geofence (0.5mi)', 'داخل سياج التحميل')}
                  </option>
                  <option value="DELIVERY_GEOFENCE">
                    {t('Inside Delivery Geofence (0.5mi)', 'داخل سياج التسليم')}
                  </option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="theme-muted font-semibold block">
                  {t('Operational Health', 'حالة التدفق')}
                </span>
                <select
                  value={pingHealth}
                  onChange={(e) => setPingHealth(e.target.value as TelemetryHealthStatus)}
                  className="theme-input w-full rounded-xl px-3 py-2"
                >
                  <option value="ON_TIME">{t('On-Time', 'في الموعد')}</option>
                  <option value="WEATHER_TRAFFIC_RISK">
                    {t('Weather / Traffic Risk', 'مخاطر طقس / ازدحام')}
                  </option>
                  <option value="DELAYED_EXCEPTION">
                    {t('Delayed / Exception', 'تأخير / استثناء')}
                  </option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="theme-muted font-semibold block">
                  {detail.requiresTempControl
                    ? t('Reefer Temp (°C)', 'حرارة البراد (°م)')
                    : t('Speed (km/h)', 'السرعة (كم/س)')}
                </span>
                {detail.requiresTempControl ? (
                  <input
                    type="number"
                    step="0.1"
                    value={pingTemp}
                    onChange={(e) => setPingTemp(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                ) : (
                  <input
                    type="number"
                    min="0"
                    max="120"
                    value={pingSpeed}
                    onChange={(e) => setPingSpeed(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                )}
              </label>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={pingNote}
                onChange={(e) => setPingNote(e.target.value)}
                placeholder={t(
                  'Optional checkpoint note (e.g. Customs bay 4 cleared)...',
                  'ملاحظة اختيارية لنقطة العبور...'
                )}
                className="theme-input flex-1 rounded-xl px-3.5 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs whitespace-nowrap cursor-pointer"
              >
                {t('Send GPS Ping', 'إرسال إشارة GPS')}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Cargo SKU / UoM Manifest */}
      {detail.skuItems && detail.skuItems.length > 0 && (
        <section className="lightable-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Package className="w-5 h-5 text-amber-500" />
            <span>{t('Cargo SKU & Unit-of-Measure Manifest', 'قائمة البضائع والوحدات (SKU / UoM)')}</span>
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] theme-muted">
                  <th className="py-2 text-start font-semibold">SKU</th>
                  <th className="py-2 text-start font-semibold">{t('Description', 'الوصف')}</th>
                  <th className="py-2 text-end font-semibold">{t('Qty / UoM', 'الكمية / الوحدة')}</th>
                  <th className="py-2 text-end font-semibold">{t('Weight (kg)', 'الوزن (كجم)')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {detail.skuItems.map((item) => (
                  <tr key={item.skuCode}>
                    <td className="py-2.5 font-mono text-amber-500 font-semibold" dir="ltr">
                      {item.skuCode}
                    </td>
                    <td className="py-2.5">{t(item.descriptionEn, item.descriptionAr)}</td>
                    <td className="py-2.5 text-end font-mono tabular-nums" dir="ltr">
                      {item.quantity} {item.uom}
                    </td>
                    <td className="py-2.5 text-end font-mono tabular-nums" dir="ltr">
                      {item.weightKg.toLocaleString('en-US')} kg
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* eBOL / ePOD & Cargo Photo Evidence Studio */}
      <EpodEvidenceStudio
        shipmentId={detail.id}
        documents={detail.documents}
        readOnly={mode === 'public'}
        onUploaded={(_doc: ShipmentDocumentRecord) => {
          void fetchDetail();
        }}
      />

      {/* Chronological Operation Audit Trail & Balanced GAAP Journals */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Audit Timeline */}
        <section className="lg:col-span-6 lightable-card rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-bold flex items-center gap-2">
            <Activity className="w-5 h-5 text-amber-500" />
            <span>{t('Operation Audit & Checkpoint Log', 'سجل التدقيق ونقاط العبور')}</span>
          </h2>
          <div className="space-y-3">
            {detail.auditTrail.map((ev) => (
              <div
                key={ev.id}
                className="ps-3.5 border-s-2 border-amber-500/50 space-y-0.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">{t(ev.titleEn, ev.titleAr)}</span>
                  <span className="font-mono text-[11px] theme-muted tabular-nums" dir="ltr">
                    {new Date(ev.createdAt).toLocaleString()}
                  </span>
                </div>
                <div className="theme-muted">
                  {ev.actorName} · {ev.actorRole}
                  {ev.toStatus ? ` · → ${ev.toStatus}` : ''}
                </div>
                {ev.notes && <p className="text-[11px] theme-muted">{ev.notes}</p>}
              </div>
            ))}
          </div>
        </section>

        {/* Posted Balanced US GAAP Ledger Entries */}
        <section className="lg:col-span-6 lightable-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold flex items-center gap-2">
              <Scale className="w-5 h-5 text-amber-500" />
              <span>{t('Posted US GAAP Ledger Entries', 'القيود المحاسبية المرحلة (US GAAP)')}</span>
            </h2>
            <span className="text-xs font-mono text-emerald-500 inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {t('Integer USD Cents', 'بالسنت الصحيح')}
            </span>
          </div>

          {detail.journalEntries.length === 0 ? (
            <div className="text-xs theme-muted py-4 space-y-2">
              <p>
                {t(
                  'No posted ledger entries yet. Fund escrow from the Shipper Portal to post the initial balanced double-entry journal.',
                  'لا توجد قيود مرحلة بعد. قم بتمويل الضمان من بوابة الشاحن لترحيل القيد المحاسبي المزدوج.'
                )}
              </p>
              {user && (
                <Link
                  href="/shipper-portal"
                  className="inline-block text-amber-500 font-bold hover:underline"
                >
                  {t('Open Shipper Portal Escrow →', 'فتح الضمان المالي في بوابة الشاحن ←')}
                </Link>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {detail.journalEntries.map((je) => (
                <div
                  key={je.id}
                  className="pt-3 border-t border-[var(--border-subtle)] first:border-t-0 first:pt-0 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-bold text-amber-500" dir="ltr">
                      {je.entryNumber} · {je.referenceType}
                    </span>
                    <span className="font-mono text-emerald-500 font-bold">
                      {je.isBalanced
                        ? t('BALANCED (0¢ drift)', 'متوازن (0 سنت)')
                        : t('UNBALANCED', 'غير متوازن')}
                    </span>
                  </div>
                  <div className="text-xs theme-muted">
                    {t(je.descriptionEn, je.descriptionAr)}
                  </div>
                  <table className="w-full text-[11px] border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] theme-muted">
                        <th className="py-1 text-start">{t('GL Account', 'الحساب')}</th>
                        <th className="py-1 text-end">{t('Debit', 'مدين')}</th>
                        <th className="py-1 text-end">{t('Credit', 'دائن')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {je.lines.map((line, idx) => (
                        <tr key={`${je.id}-${idx}`}>
                          <td className="py-1.5">
                            <span className="font-mono text-amber-500 me-1.5" dir="ltr">
                              {line.accountCode}
                            </span>
                            {t(line.accountNameEn, line.accountNameAr)}
                          </td>
                          <td className="py-1.5 text-end font-mono tabular-nums" dir="ltr">
                            {line.debitCents > 0 ? formatMoney(line.debitCents) : '—'}
                          </td>
                          <td className="py-1.5 text-end font-mono tabular-nums" dir="ltr">
                            {line.creditCents > 0 ? formatMoney(line.creditCents) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Phase 6: Real-Time Per-Operation Chat, Live Camera Capture & Attachments Vault */}
      {mode === 'operation' && (
        <OperationCommunicationHub
          operationId={detail.id}
          operationType="SHIPMENT"
          operationRef={detail.ref}
          routeLabel={t(detail.route, detail.routeAr || detail.route)}
          partnerPhone={detail.contactPhone || '+967771234567'}
          trackingToken={detail.trackingToken}
        />
      )}

      {mode === 'operation' && (
        <>
          <BrandedDocumentStudioModal
            open={docsOpen}
            operationId={detail.id}
            onClose={() => setDocsOpen(false)}
          />
          <PaymentLifecycleModal
            open={paymentsOpen}
            operationId={detail.id}
            operationRef={detail.ref}
            onClose={() => setPaymentsOpen(false)}
            onUpdated={() => void fetchDetail()}
            onOpenDocuments={() => {
              setPaymentsOpen(false);
              setDocsOpen(true);
            }}
          />
        </>
      )}
    </div>
  );
}

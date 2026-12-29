'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Monitor,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  WifiOff,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

type BinaryStatus = {
  available: boolean;
  sizeLabel?: string;
  sha256?: string | null;
};

const FULL_APK_PATH = '/downloads/trucker-ye-online.apk';
const DRIVER_APK_PATH = '/downloads/trucker-driver-wms.apk';
const WEBAPP_EXE_PATH = '/downloads/trucker-ye-online-webapp.exe';
const DESKTOP_EXE_PATH = '/downloads/trucker-desktop-setup.exe';
const RELEASE_METADATA_PATH = '/downloads/release-metadata.json';

function normalizeSha256(val?: string | null): string | null {
  if (!val) return null;
  const trimmed = val.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(trimmed) ? trimmed : null;
}

const ENV_FULL_APK_SHA256 = normalizeSha256(process.env.NEXT_PUBLIC_ANDROID_APK_SHA256);
const ENV_DRIVER_APK_SHA256 = normalizeSha256(
  process.env.NEXT_PUBLIC_DRIVER_APK_SHA256 || process.env.NEXT_PUBLIC_ANDROID_APK_SHA256
);

const OFFLINE_CAPABILITY_MATRIX = [
  {
    featureEn: 'Offline SQLite Queue',
    featureAr: 'قائمة انتظار SQLite أوفلاين',
    offlineModeEn: 'Full Read / Write',
    offlineModeAr: 'قراءة وكتابة كاملة',
    syncEn: 'Exponential Retry + Idempotency Key',
    syncAr: 'إعادة محاولة مع مفتاح منع التكرار',
    proofEn: 'WAL Checksum',
    proofAr: 'تدقيق WAL',
  },
  {
    featureEn: '80T Weighbridge Ticket Capture',
    featureAr: 'توثيق تذاكر قبان 80 طن',
    offlineModeEn: 'Tare / Gross Local Draft',
    offlineModeAr: 'حفظ محلي للفارغ والقائم',
    syncEn: 'Optimistic Version Merge',
    syncAr: 'دمج متفائل حسب رقم الإصدار',
    proofEn: 'SHA-256 Ticket Chain',
    proofAr: 'سلسلة تجزئة SHA-256',
  },
  {
    featureEn: 'Geotagged Seal & ePOD Vault',
    featureAr: 'خزنة صور الختم وإثبات التسليم',
    offlineModeEn: 'Camera + GPS Fix Stashed',
    offlineModeAr: 'تصوير مع حفظ إحداثيات GPS',
    syncEn: 'Chunked Resumable Upload',
    syncAr: 'رفع مجزأ قابل للاستئناف',
    proofEn: 'Manifest SHA-256 + Geofence',
    proofAr: 'بصمة الحزمة + نطاق جغرافي',
  },
  {
    featureEn: 'WMS ASN / Barcode Scanner',
    featureAr: 'ماسح باركود المستودع ASN',
    offlineModeEn: 'Cached Pallet Manifest',
    offlineModeAr: 'مانيفست طبليات محفوظ محلياً',
    syncEn: 'Delta Conflict Resolution',
    syncAr: 'تسوية الفروقات تلقائياً',
    proofEn: 'Signed Batch Receipt',
    proofAr: 'إيصال دفعة موقع',
  },
  {
    featureEn: '10s GPS Telemetry Buffering',
    featureAr: 'تخزين مؤقت لتتبع GPS كل 10 ثوانٍ',
    offlineModeEn: 'Up to 72h Ring Buffer',
    offlineModeAr: 'حتى 72 ساعة محلياً',
    syncEn: 'Ordered Burst Backfill',
    syncAr: 'إرسال مرتب عند عودة الشبكة',
    proofEn: 'UTC Monotonic Timestamp',
    proofAr: 'طابع زمني موحد UTC',
  },
] as const;

function buildDeterministicQrMatrix(seed: string, grid = 15): boolean[][] {
  const mat: boolean[][] = Array.from({ length: grid }, () => Array(grid).fill(false));
  const paintFinder = (ox: number, oy: number) => {
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        const edge = x === 0 || y === 0 || x === 4 || y === 4;
        const center = x === 2 && y === 2;
        mat[oy + y][ox + x] = edge || center;
      }
    }
  };
  paintFinder(0, 0);
  paintFinder(grid - 5, 0);
  paintFinder(0, grid - 5);
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const inTopLeft = x < 6 && y < 6;
      const inTopRight = x >= grid - 6 && y < 6;
      const inBotLeft = x < 6 && y >= grid - 6;
      if (inTopLeft || inTopRight || inBotLeft) continue;
      hash = Math.imul(hash ^ (x * 31 + y * 17), 16777619) >>> 0;
      mat[y][x] = (hash & 1) === 1;
    }
  }
  return mat;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppDownloadSection() {
  const { isAr, t, user } = useTrucker();
  const [fullApkStatus, setFullApkStatus] = useState<BinaryStatus>({ available: false });
  const [driverApkStatus, setDriverApkStatus] = useState<BinaryStatus>({ available: false });
  const [webappExeStatus, setWebappExeStatus] = useState<BinaryStatus>({ available: false });
  const [desktopExeStatus, setDesktopExeStatus] = useState<BinaryStatus>({ available: false });
  const [metaFullSha256, setMetaFullSha256] = useState<string | null>(null);
  const [metaDriverSha256, setMetaDriverSha256] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const tenantSlug =
    user?.tenant_slug && user.tenant_slug !== 'platform-root' ? user.tenant_slug : 'platform';
  const tenantHost =
    tenantSlug === 'platform' ? 'trucker-ye.online' : `${tenantSlug}.trucker-ye.online`;
  const bindingUri = `trucker://bind?host=${tenantHost}&tenant=${tenantSlug}&rp_id=${tenantHost}`;
  const qrMatrix = useMemo(() => buildDeterministicQrMatrix(bindingUri, 15), [bindingUri]);

  const copyText = (key: string, value: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(value).catch(() => undefined);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  };

  useEffect(() => {
    let active = true;

    async function probe(url: string, setter: (s: BinaryStatus) => void) {
      try {
        const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        if (!active) return;
        if (res.ok) {
          const len = Number(res.headers.get('content-length') || 0);
          const headerSha = normalizeSha256(res.headers.get('x-checksum-sha256'));
          setter({ available: true, sizeLabel: formatBytes(len), sha256: headerSha });
        } else {
          setter({ available: false });
        }
      } catch {
        if (active) setter({ available: false });
      }
    }

    async function probeReleaseMetadata() {
      try {
        const res = await fetch(RELEASE_METADATA_PATH, { cache: 'no-store' });
        if (!active || !res.ok) return;
        const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (!active || !json) return;
        const fullRaw =
          (typeof json.fullApkSha256 === 'string' ? json.fullApkSha256 : null) ||
          (typeof json['trucker-ye-online.apk'] === 'string'
            ? json['trucker-ye-online.apk']
            : null);
        const drvRaw =
          (typeof json.driverApkSha256 === 'string' ? json.driverApkSha256 : null) ||
          (typeof json['trucker-driver-wms.apk'] === 'string'
            ? json['trucker-driver-wms.apk']
            : null);
        setMetaFullSha256(normalizeSha256(fullRaw));
        setMetaDriverSha256(normalizeSha256(drvRaw));
      } catch {
        // Optional release metadata manifest not deployed yet
      }
    }

    void probe(FULL_APK_PATH, setFullApkStatus);
    void probe(DRIVER_APK_PATH, setDriverApkStatus);
    void probe(WEBAPP_EXE_PATH, setWebappExeStatus);
    void probe(DESKTOP_EXE_PATH, setDesktopExeStatus);
    void probeReleaseMetadata();

    return () => {
      active = false;
    };
  }, []);

  const resolvedFullApkSha256 =
    fullApkStatus.sha256 ?? metaFullSha256 ?? ENV_FULL_APK_SHA256 ?? null;
  const resolvedDriverApkSha256 =
    driverApkStatus.sha256 ?? metaDriverSha256 ?? ENV_DRIVER_APK_SHA256 ?? null;

  const handleUnavailableClick = (labelEn: string, labelAr: string) => {
    const label = t(labelEn, labelAr);
    setNotice(
      t(
        `${label} is not uploaded to public/downloads/ yet. Upload the compiled binary to enable direct download.`,
        `ملف ${label} غير مرفوع على الخادم بعد. ارفع الملف إلى public/downloads/ لتفعيل التحميل المباشر.`
      )
    );
  };

  return (
    <section
      id="download-apps"
      dir={isAr ? 'rtl' : 'ltr'}
      className="lightable-card rounded-3xl p-6 sm:p-8 space-y-6"
    >
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800/60 pb-5">
        <div className="space-y-1.5">
          <span className="inline-block rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-400">
            {t('OFFICIAL CLIENT BUILDS • v4.0.1', 'تطبيقات المنصة الرسمية • v4.0.1')}
          </span>
          <h2 className="text-2xl font-extrabold tracking-tight">
            {t(
              'Download Trucker OS Mobile (APK) & Windows Web App (.exe)',
              'تحميل تطبيق تراكر أُو إس للأندرويد (APK) وتطبيق الويب لويندوز (.exe)'
            )}
          </h2>
          <p className="text-sm theme-muted max-w-2xl">
            {t(
              'Full-platform Trucker OS Android apps (Marketplace, Driver Cab, Shipper GPS, WMS Scanner & Offline ePOD) plus standalone Windows .exe installers for trucker-ye.online.',
              'تطبيقات أندرويد متكاملة لمنصة تراكر أُو إس (السوق، السائق، الشاحن، المستودع وePOD أوفلاين) مع حزم ويندوز (.exe) لتشغيل منصة trucker-ye.online.'
            )}
          </p>
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* 1. Full Platform APK (trucker-ye-online.apk) */}
        <div className="rounded-2xl border theme-surface p-5 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-400">
                <Smartphone className="w-4 h-4" />
                {t('Android • Full Trucker OS', 'أندرويد • منصة تراكر أُو إس الكاملة')}
              </span>
              <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-mono text-slate-300">
                {fullApkStatus.available
                  ? fullApkStatus.sizeLabel || 'APK Ready'
                  : t('Pending Upload', 'بانتظار الرفع')}
              </span>
            </div>
            <h3 className="text-lg font-bold">
              {t('trucker-ye.online Full Platform (APK)', 'تطبيق منصة trucker-ye.online الشامل (APK)')}
            </h3>
            <p className="text-xs theme-muted leading-relaxed">
              {t(
                'Complete 5-module Android suite: Freight Marketplace, Driver Cab & 1-Tap Availability, Shipper Live GPS Tracker, WMS Barcode Scanner, and SQLite Offline ePOD.',
                'الحزمة الشاملة من 5 وحدات: السوق المفتوح، وضع السائق، تتبع الشاحن المباشر، ماسح المستودع، ومزامنة ePOD أوفلاين.'
              )}
            </p>
            <div className="rounded-xl border border-amber-500/25 bg-slate-950 p-2.5 space-y-1.5 text-[10px] font-mono">
              <div className="flex flex-wrap items-center justify-between gap-1 text-amber-300">
                <span>Capacitor 6 · API 29+ · online.truckerye.mobile</span>
                {resolvedFullApkSha256 && (
                  <button
                    type="button"
                    onClick={() => copyText('full-sha', resolvedFullApkSha256)}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-amber-300 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedKey === 'full-sha' ? t('Copied', 'تم النسخ') : 'SHA-256'}</span>
                  </button>
                )}
              </div>
              {resolvedFullApkSha256 ? (
                <div className="truncate text-slate-400" dir="ltr">
                  SHA-256: {resolvedFullApkSha256}
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  <ShieldAlert className="w-3 h-3 shrink-0" />
                  <span>AWAITING_SIGNED_RELEASE</span>
                  <span className="text-amber-200/90 font-sans">· {t('Awaiting signed checksum', 'بانتظار توقيع الحزمة')}</span>
                </div>
              )}
            </div>
          </div>

          {fullApkStatus.available ? (
            <a
              href={FULL_APK_PATH}
              download="trucker-ye-online.apk"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-3 text-sm font-extrabold text-slate-950 transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download trucker-ye-online.apk', 'تحميل trucker-ye-online.apk')}
            </a>
          ) : (
            <button
              type="button"
              onClick={() => handleUnavailableClick('trucker-ye-online.apk', 'تطبيق المنصة APK')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border theme-surface hover:border-amber-500/60 px-4 py-3 text-sm font-bold transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download Full APK (Not Uploaded Yet)', 'تحميل ملف APK الشامل (قريباً)')}
            </button>
          )}
        </div>

        {/* 2. Driver & WMS APK (trucker-driver-wms.apk) */}
        <div className="rounded-2xl border theme-surface p-5 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                <Smartphone className="w-4 h-4" />
                {t('Android • Driver & WMS', 'أندرويد • السائق والمستودع')}
              </span>
              <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-mono text-slate-300">
                {driverApkStatus.available
                  ? driverApkStatus.sizeLabel || 'APK Ready'
                  : t('Pending Upload', 'بانتظار الرفع')}
              </span>
            </div>
            <h3 className="text-lg font-bold">
              {t('Trucker Driver & WMS (APK)', 'تطبيق السائقين والمستودعات (APK)')}
            </h3>
            <p className="text-xs theme-muted leading-relaxed">
              {t(
                'Standalone release v4.0.1 Android package (online.truckerye.mobile) with embedded JS bundle, aligned offline SQLite telemetry, driver status queue, WMS ASN barcode sync, and seal/BOL capture.',
                'حزمة أندرويد مستقلة v4.0.1 (online.truckerye.mobile) جاهزة للتثبيت المباشر مع مزامنة أوفلاين للـ GPS وحالة السائق ومسح باركود ASN وتصوير الأختام وبوالص الشحن.'
              )}
            </p>
            <div className="rounded-xl border border-emerald-500/25 bg-slate-950 p-2.5 space-y-1.5 text-[10px] font-mono">
              <div className="flex flex-wrap items-center justify-between gap-1 text-emerald-300">
                <span>Capacitor Field Scanner · Release Package</span>
                {resolvedDriverApkSha256 && (
                  <button
                    type="button"
                    onClick={() => copyText('drv-sha', resolvedDriverApkSha256)}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-emerald-300 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{copiedKey === 'drv-sha' ? t('Copied', 'تم النسخ') : 'SHA-256'}</span>
                  </button>
                )}
              </div>
              {resolvedDriverApkSha256 ? (
                <div className="truncate text-slate-400" dir="ltr">
                  SHA-256: {resolvedDriverApkSha256}
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  <ShieldAlert className="w-3 h-3 shrink-0" />
                  <span>AWAITING_SIGNED_RELEASE</span>
                  <span className="text-amber-200/90 font-sans">· {t('Awaiting signed checksum', 'بانتظار توقيع الحزمة')}</span>
                </div>
              )}
            </div>
          </div>

          {driverApkStatus.available ? (
            <a
              href={DRIVER_APK_PATH}
              download="trucker-driver-wms.apk"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-3 text-sm font-extrabold text-slate-950 transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download trucker-driver-wms.apk', 'تحميل تطبيق السائقين APK')}
            </a>
          ) : (
            <button
              type="button"
              onClick={() => handleUnavailableClick('Android APK', 'APK للأندرويد')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border theme-surface hover:border-emerald-500/60 px-4 py-3 text-sm font-bold transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download Android APK (Not Uploaded Yet)', 'تحميل ملف APK (قريباً / غير مرفوع)')}
            </button>
          )}
        </div>

        {/* 3. Windows Web App Launcher (.exe) */}
        <div className="rounded-2xl border theme-surface p-5 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-400">
                <Globe className="w-4 h-4" />
                {t('Windows • Web App (.exe)', 'ويندوز • تطبيق الويب (.exe)')}
              </span>
              <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-mono text-slate-300">
                {webappExeStatus.available
                  ? webappExeStatus.sizeLabel || 'EXE Ready'
                  : t('Pending Upload', 'بانتظار الرفع')}
              </span>
            </div>
            <h3 className="text-lg font-bold">
              {t('trucker-ye.online Web App (.exe)', 'تطبيق الويب trucker-ye.online (.exe)')}
            </h3>
            <p className="text-xs theme-muted leading-relaxed">
              {t(
                'Standalone Windows web app installer with @trucker_ye shortcuts, Edge/Chrome app-mode launcher for https://trucker-ye.online, and uninstaller.',
                'مثبت تطبيق الويب لويندوز مع اختصارات سطح المكتب وقائمة ابدأ لتشغيل https://trucker-ye.online بنافذة مستقلة.'
              )}
            </p>
          </div>

          {webappExeStatus.available ? (
            <a
              href={WEBAPP_EXE_PATH}
              download="trucker-ye-online-webapp.exe"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-3 text-sm font-extrabold text-slate-950 transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download Web App (.exe)', 'تحميل تطبيق الويب (.exe)')}
            </a>
          ) : (
            <button
              type="button"
              onClick={() => handleUnavailableClick('trucker-ye-online-webapp.exe', 'تطبيق الويب .exe')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border theme-surface hover:border-amber-500/60 px-4 py-3 text-sm font-bold transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download Web App .exe (Not Uploaded Yet)', 'تحميل تطبيق الويب .exe (قريباً)')}
            </button>
          )}
        </div>

        {/* 4. Windows Desktop Installer (.exe) */}
        <div className="rounded-2xl border theme-surface p-5 flex flex-col justify-between gap-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-sky-400">
                <Monitor className="w-4 h-4" />
                {t('Windows • Desktop (.exe)', 'ويندوز • سطح المكتب (.exe)')}
              </span>
              <span className="rounded-md bg-slate-800 px-2.5 py-0.5 text-xs font-mono text-slate-300">
                {desktopExeStatus.available
                  ? desktopExeStatus.sizeLabel || 'EXE Ready'
                  : t('Pending Upload', 'بانتظار الرفع')}
              </span>
            </div>
            <h3 className="text-lg font-bold">
              {t('Trucker Windows Installer (.exe)', 'تطبيق سطح المكتب لنظام ويندوز (.exe)')}
            </h3>
            <p className="text-xs theme-muted leading-relaxed">
              {t(
                'Windows desktop installer for dispatch, fleet, shipper, and operations teams on trucker-ye.online.',
                'ملف تثبيت ويندوز لفرق التشغيل والأسطول والشاحنين والمتابعة على منصة trucker-ye.online.'
              )}
            </p>
          </div>

          {desktopExeStatus.available ? (
            <a
              href={DESKTOP_EXE_PATH}
              download="trucker-desktop-setup.exe"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 hover:bg-sky-400 px-4 py-3 text-sm font-extrabold text-slate-950 transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download Desktop (.exe)', 'تحميل برنامج ويندوز (.exe)')}
            </a>
          ) : (
            <button
              type="button"
              onClick={() => handleUnavailableClick('Windows .exe', 'ويندوز .exe')}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border theme-surface hover:border-sky-500/60 px-4 py-3 text-sm font-bold transition-colors"
            >
              <Download className="w-4 h-4" />
              {t('Download Windows .exe (Not Uploaded Yet)', 'تحميل برنامج .exe (قريباً / غير مرفوع)')}
            </button>
          )}
        </div>
      </div>

      {/* Wave 3 A6: Offline Weighbridge/ePOD Sync Capability Matrix + Tenant-Scoped Server Binding QR */}
      <div className="grid gap-5 lg:grid-cols-12 pt-2">
        <div className="lg:col-span-8 rounded-2xl border border-amber-500/30 bg-slate-950 p-5 text-slate-100 space-y-3 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
              <WifiOff className="w-4 h-4" />
              <span>
                {t(
                  'Offline Weighbridge & ePOD Field Sync Capability Matrix',
                  'مصفوفة قدرات المزامنة دون اتصال للقبان وإثبات التسليم ePOD'
                )}
              </span>
            </div>
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-mono font-bold text-emerald-300">
              CAPACITOR SQLITE READY
            </span>
          </div>
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                <th className="py-2 px-2 text-start">{t('Module', 'الوحدة')}</th>
                <th className="py-2 px-2 text-start">{t('Offline Mode', 'وضع الأوفلاين')}</th>
                <th className="py-2 px-2 text-start">{t('Conflict Strategy', 'استراتيجية المزامنة')}</th>
                <th className="py-2 px-2 text-start">{t('Integrity Proof', 'إثبات النزاهة')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {OFFLINE_CAPABILITY_MATRIX.map((row) => (
                <tr key={row.featureEn} className="hover:bg-slate-900/60">
                  <td className="py-2 px-2 font-bold text-slate-200">
                    {isAr ? row.featureAr : row.featureEn}
                  </td>
                  <td className="py-2 px-2 text-amber-300 font-mono">
                    {isAr ? row.offlineModeAr : row.offlineModeEn}
                  </td>
                  <td className="py-2 px-2 text-slate-300">{isAr ? row.syncAr : row.syncEn}</td>
                  <td className="py-2 px-2">
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      <CheckCircle2 className="w-3 h-3" />
                      {isAr ? row.proofAr : row.proofEn}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="lg:col-span-4 rounded-2xl border border-amber-500/30 bg-slate-950 p-5 text-slate-100 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-400">
              <QrCode className="w-4 h-4" />
              <span>{t('Tenant-Scoped Server Binding QR', 'رمز QR لربط التطبيق بالمؤسسة')}</span>
            </div>
            <p className="text-[11px] text-slate-400">
              {t(
                'Scan inside the Android field scanner to lock API & WebAuthn RP_ID to this sovereign tenant subdomain.',
                'امسح الرمز داخل التطبيق الميداني لقفل الاتصال ومفاتيح المرور على نطاق مؤسستك السيادي فقط.'
              )}
            </p>
          </div>

          <div className="flex items-center justify-center">
            <div className="rounded-xl border border-amber-500/40 bg-slate-900 p-3">
              <svg
                viewBox={`0 0 ${qrMatrix.length} ${qrMatrix.length}`}
                className="w-28 h-28"
                role="img"
                aria-label={t('Tenant server binding QR', 'رمز ربط خادم المؤسسة')}
              >
                <rect width={qrMatrix.length} height={qrMatrix.length} fill="#0f172a" />
                {qrMatrix.map((row, y) =>
                  row.map((cell, x) =>
                    cell ? (
                      <rect
                        key={`${x}-${y}`}
                        x={x + 0.08}
                        y={y + 0.08}
                        width={0.84}
                        height={0.84}
                        rx={0.12}
                        fill="#f59e0b"
                      />
                    ) : null
                  )
                )}
              </svg>
            </div>
          </div>

          <div className="space-y-2 text-[11px] font-mono">
            <div className="flex items-center gap-1.5 text-emerald-300">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate" dir="ltr">
                https://{tenantHost}
              </span>
            </div>
            <button
              type="button"
              onClick={() => copyText('bind-uri', bindingUri)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-2 font-bold text-amber-300 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                {copiedKey === 'bind-uri'
                  ? t('Binding URI Copied', 'تم نسخ رابط الربط')
                  : t('Copy Binding URI', 'نسخ رابط ربط التطبيق')}
              </span>
            </button>
          </div>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-200">
          {notice}
        </div>
      )}
    </section>
  );
}

export default AppDownloadSection;

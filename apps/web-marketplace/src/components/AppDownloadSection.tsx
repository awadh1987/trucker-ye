'use client';

import React, { useEffect, useState } from 'react';
import { Download, Globe, Monitor, Smartphone } from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

type BinaryStatus = {
  available: boolean;
  sizeLabel?: string;
};

const FULL_APK_PATH = '/downloads/trucker-ye-online.apk';
const DRIVER_APK_PATH = '/downloads/trucker-driver-wms.apk';
const WEBAPP_EXE_PATH = '/downloads/trucker-ye-online-webapp.exe';
const DESKTOP_EXE_PATH = '/downloads/trucker-desktop-setup.exe';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppDownloadSection() {
  const { isAr, t } = useTrucker();
  const [fullApkStatus, setFullApkStatus] = useState<BinaryStatus>({ available: false });
  const [driverApkStatus, setDriverApkStatus] = useState<BinaryStatus>({ available: false });
  const [webappExeStatus, setWebappExeStatus] = useState<BinaryStatus>({ available: false });
  const [desktopExeStatus, setDesktopExeStatus] = useState<BinaryStatus>({ available: false });
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function probe(url: string, setter: (s: BinaryStatus) => void) {
      try {
        const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
        if (!active) return;
        if (res.ok) {
          const len = Number(res.headers.get('content-length') || 0);
          setter({ available: true, sizeLabel: formatBytes(len) });
        } else {
          setter({ available: false });
        }
      } catch {
        if (active) setter({ available: false });
      }
    }

    probe(FULL_APK_PATH, setFullApkStatus);
    probe(DRIVER_APK_PATH, setDriverApkStatus);
    probe(WEBAPP_EXE_PATH, setWebappExeStatus);
    probe(DESKTOP_EXE_PATH, setDesktopExeStatus);

    return () => {
      active = false;
    };
  }, []);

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
                  ? fullApkStatus.sizeLabel || '91.1 MB'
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
                  ? driverApkStatus.sizeLabel || '91.1 MB'
                  : t('Pending Upload', 'بانتظار الرفع')}
              </span>
            </div>
            <h3 className="text-lg font-bold">
              {t('Trucker Driver & WMS (APK)', 'تطبيق السائقين والمستودعات (APK)')}
            </h3>
            <p className="text-xs theme-muted leading-relaxed">
              {t(
                'Signed standalone release v4.0.1 Android package (online.truckerye.mobile) with embedded JS bundle, aligned offline SQLite telemetry, driver status queue, WMS ASN barcode sync, and seal/BOL capture.',
                'حزمة أندرويد مستقلة وموقّعة v4.0.1 (online.truckerye.mobile) جاهزة للتثبيت المباشر مع مزامنة أوفلاين للـ GPS وحالة السائق ومسح باركود ASN وتصوير الأختام وبوالص الشحن.'
              )}
            </p>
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

      {notice && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-medium text-amber-200">
          {notice}
        </div>
      )}
    </section>
  );
}

export default AppDownloadSection;

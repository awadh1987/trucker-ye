'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Camera,
  CheckCircle2,
  DollarSign,
  FileText,
  Image as ImageIcon,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  normalizeTruckPricingProfile,
  resolveWorkspaceActionCapabilities,
  type TruckMediaCategory,
  type TruckPricingProfile,
  type TruckRichProfile,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '@/context/TruckerContext';
import { EquipmentSelect } from '@/components/EquipmentSelect';
import { TruckPricingProfileEditor } from '@/components/TruckPricingProfileEditor';

type PanelTab = 'IDENTITY' | 'MEDIA' | 'PRICING' | 'LIFECYCLE';

interface TruckControlPanelModalProps {
  truck: TruckUnitSummary;
  tenantType?: string;
  readOnly?: boolean;
  onClose: () => void;
  onUpdated: (updated: TruckUnitSummary) => void;
  onDeleted: (truckId: string) => void;
}

const MEDIA_CATEGORIES: Array<{ value: TruckMediaCategory; en: string; ar: string }> = [
  { value: 'PHOTO', en: 'Truck Photo', ar: 'صورة الشاحنة' },
  { value: 'PLATE', en: 'Plate Photo', ar: 'صورة اللوحة' },
  { value: 'REGISTRATION', en: 'Registration Card', ar: 'استمارة / تسجيل' },
  { value: 'INSURANCE', en: 'Insurance Certificate', ar: 'وثيقة التأمين' },
  { value: 'DOCUMENT', en: 'Compliance Document (PDF/Img)', ar: 'مستند امتثال (PDF/صورة)' },
];

const FUEL_TYPES = [
  { value: 'DIESEL', en: 'Diesel', ar: 'ديزل' },
  { value: 'GASOLINE', en: 'Gasoline', ar: 'بنزين' },
  { value: 'HYBRID', en: 'Hybrid', ar: 'هجين' },
  { value: 'CNG', en: 'CNG / Gas', ar: 'غاز طبيعي' },
  { value: 'ELECTRIC', en: 'Electric', ar: 'كهربائي' },
];

export function TruckControlPanelModal({
  truck: initialTruck,
  tenantType,
  readOnly = false,
  onClose,
  onUpdated,
  onDeleted,
}: TruckControlPanelModalProps) {
  const { locale, t, authFetch, user } = useTrucker();
  const userAccess = resolveWorkspaceActionCapabilities(
    tenantType || user?.tenant_type,
    user?.role,
    user?.active_role
  );
  const canMutate = !readOnly && userAccess.canMutateFleet;
  const [truck, setTruck] = useState<TruckUnitSummary>(initialTruck);
  const [tab, setTab] = useState<PanelTab>('IDENTITY');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string; upgradeUrl?: string } | null>(null);

  // Identity & Specs state
  const rp = truck.richProfile || {};
  const [model, setModel] = useState(truck.model || '');
  const [plate, setPlate] = useState(truck.plate || '');
  const [type, setType] = useState(truck.type || 'FLATBED_12M');
  const [customEquipmentLabel, setCustomEquipmentLabel] = useState(rp.custom_equipment_label || '');
  const [payloadKg, setPayloadKg] = useState(String(truck.payloadKg || 30000));
  const [driver, setDriver] = useState(truck.driver || '');
  const [license, setLicense] = useState(rp.driver_license_no || truck.license || '');
  const [year, setYear] = useState(rp.year ? String(rp.year) : '');
  const [vin, setVin] = useState(rp.vin_or_chassis || truck.vin || '');
  const [dimensionsM, setDimensionsM] = useState(rp.dimensions_m || '');
  const [palletCapacity, setPalletCapacity] = useState(
    rp.pallet_capacity ? String(rp.pallet_capacity) : ''
  );
  const [cbmCapacity, setCbmCapacity] = useState(rp.cbm_capacity ? String(rp.cbm_capacity) : '');
  const [fuelType, setFuelType] = useState(rp.fuel_type || 'DIESEL');
  const [gpsDeviceId, setGpsDeviceId] = useState(rp.gps_device_id || '');
  const [insurancePolicy, setInsurancePolicy] = useState(rp.insurance_policy || '');
  const [roadworthy, setRoadworthy] = useState(Boolean(rp.roadworthy_verified ?? true));
  const [unNgoCertified, setUnNgoCertified] = useState(Boolean(rp.un_ngo_certified ?? false));
  const [coldChainCertified, setColdChainCertified] = useState(
    Boolean(rp.cold_chain_certified ?? truck.has_reefer_unit)
  );
  const [gccApproved, setGccApproved] = useState(Boolean(truck.gcc_cross_border_approved));
  const [notes, setNotes] = useState(rp.notes || '');

  // Media upload state
  const [mediaCategory, setMediaCategory] = useState<TruckMediaCategory>('PHOTO');
  const [mediaLabel, setMediaLabel] = useState('');
  const [mediaMakePrimary, setMediaMakePrimary] = useState(false);

  // Pricing state
  const [pricingDraft, setPricingDraft] = useState<TruckPricingProfile>(() =>
    normalizeTruckPricingProfile(truck.pricingProfile, {
      dailyRateCents: truck.rate,
      perKmRateCents: truck.perKmRateCents,
    })
  );

  // Delete confirmation & conflict state
  const [deleteConfirmPlate, setDeleteConfirmPlate] = useState('');
  const [deleteBlockedCounts, setDeleteBlockedCounts] = useState<{
    shipments: number;
    rentals: number;
    bids: number;
  } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  function applyUpdatedTruck(next: TruckUnitSummary) {
    setTruck(next);
    onUpdated(next);
  }

  async function handleSaveIdentity(e: React.FormEvent) {
    e.preventDefault();
    if (!canMutate) {
      setNotice({ kind: 'err', text: t('Read-only role cannot edit fleet specs.', 'الدور الحالي للقراءة فقط ولا يسمح بتعديل الشاحنة.') });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const richPayload: TruckRichProfile = {
        year: year ? Number(year) : undefined,
        vin_or_chassis: vin.trim() || undefined,
        custom_equipment_label: type === 'OTHER' ? customEquipmentLabel.trim() || undefined : undefined,
        dimensions_m: dimensionsM.trim() || undefined,
        pallet_capacity: palletCapacity ? Number(palletCapacity) : undefined,
        cbm_capacity: cbmCapacity ? Number(cbmCapacity) : undefined,
        fuel_type: fuelType || 'DIESEL',
        gps_device_id: gpsDeviceId.trim() || undefined,
        driver_license_no: license.trim() || undefined,
        insurance_policy: insurancePolicy.trim() || undefined,
        roadworthy_verified: roadworthy,
        un_ngo_certified: unNgoCertified,
        cold_chain_certified: coldChainCertified,
        notes: notes.trim() || undefined,
      };
      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model.trim(),
          plate: plate.trim().toUpperCase(),
          type,
          payload_kg: Number(payloadKg) || truck.payloadKg || 30000,
          driver: driver.trim(),
          license: license.trim(),
          gcc_cross_border_approved: gccApproved,
          has_reefer_unit: coldChainCertified,
          rich_profile: richPayload,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          kind: 'err',
          text: String(data.detail || t('Failed to update truck profile.', 'تعذر تحديث ملف الشاحنة.')),
        });
        return;
      }
      applyUpdatedTruck(data as TruckUnitSummary);
      setNotice({
        kind: 'ok',
        text: t(
          'Truck identity, technical specs & certifications saved.',
          'تم حفظ هوية الشاحنة والمواصفات الفنية والشهادات بنجاح.'
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadMedia(file: File | null) {
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('category', mediaCategory);
      if (mediaLabel.trim()) fd.append('label', mediaLabel.trim());
      if (mediaMakePrimary) fd.append('is_primary', 'true');

      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}/media`, {
        method: 'POST',
        body: fd,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({
          kind: 'err',
          text: String(data.detail || t('Media upload failed.', 'تعذر رفع الملف.')),
        });
        return;
      }
      if (data.truck) {
        applyUpdatedTruck(data.truck as TruckUnitSummary);
      }
      setMediaLabel('');
      setMediaMakePrimary(false);
      setNotice({
        kind: 'ok',
        text: t('File uploaded and linked to truck profile.', 'تم رفع الملف وربطه بملف الشاحنة بنجاح.'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleSetPrimaryPhoto(photoUrl: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ primary_photo_url: photoUrl }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'err', text: String(data.detail || t('Failed to set cover photo.', 'تعذر تعيين صورة الغلاف.')) });
        return;
      }
      applyUpdatedTruck(data as TruckUnitSummary);
      setNotice({
        kind: 'ok',
        text: t('Primary cover photo updated across fleet & marketplace.', 'تم تحديث صورة الغلاف الرئيسية في الأسطول والسوق.'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMedia(mediaId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await authFetch(
        `/v2/fleet/units/${encodeURIComponent(truck.id)}/media/${encodeURIComponent(mediaId)}`,
        { method: 'DELETE' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'err', text: String(data.detail || t('Failed to remove media.', 'تعذر حذف الملف.')) });
        return;
      }
      if (data.truck) {
        applyUpdatedTruck(data.truck as TruckUnitSummary);
      }
      setNotice({ kind: 'ok', text: t('Media item removed.', 'تم حذف الملف بنجاح.') });
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePricing() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pricing_profile: pricingDraft }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: 'err', text: String(data.detail || t('Failed to update pricing.', 'تعذر حفظ التسعيرة.')) });
        return;
      }
      applyUpdatedTruck(data as TruckUnitSummary);
      setNotice({
        kind: 'ok',
        text: t('Pricing, 24h standby & سند terms saved.', 'تم حفظ التسعيرة وبدل الانتظار 24 ساعة وشروط السند.'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleArchive(nextArchived: boolean) {
    if (!canMutate) {
      setNotice({ kind: 'err', text: t('Read-only role cannot archive or restore fleet units.', 'الدور الحالي للقراءة فقط ولا يسمح بالأرشفة أو الاستعادة.') });
      return;
    }
    setBusy(true);
    setNotice(null);
    setDeleteBlockedCounts(null);
    try {
      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: nextArchived }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if ((data?.code === 'FREE_PLAN_TRUCK_LIMIT_REACHED' || res.status === 402) && userAccess.canSeeFleetUpgradeModal) {
          setNotice({
            kind: 'err',
            text:
              locale === 'ar'
                ? String(data.detail_ar || data.detail || 'الباقة المجانية تشمل شاحنة نشطة واحدة فقط. يرجى الترقية لاستعادة شاحنة إضافية.')
                : String(data.detail || 'Free tier includes 1 active truck. Upgrade to restore another truck.'),
            upgradeUrl: String(data.upgrade_url || 'https://trucker-ye.online/account?tab=billing&upgrade=fleet'),
          });
          return;
        }
        setNotice({ kind: 'err', text: String(data.detail || t('Archive update failed.', 'تعذر تحديث حالة الأرشفة.')) });
        return;
      }
      applyUpdatedTruck(data as TruckUnitSummary);
      setNotice({
        kind: 'ok',
        text: nextArchived
          ? t(
              'Truck archived. It is now hidden from /market, dispatch & tender counts while preserving full history.',
              'تمت أرشفة الشاحنة وإخفاؤها من السوق والتشغيل والمناقصات مع حفظ سجلها الكامل.'
            )
          : t('Truck restored to active fleet status.', 'تمت استعادة الشاحنة إلى الأسطول النشط بنجاح.'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleGuardedDelete() {
    if (!canMutate) {
      setNotice({ kind: 'err', text: t('Read-only role cannot delete fleet units.', 'الدور الحالي للقراءة فقط ولا يسمح بحذف الشاحنة.') });
      return;
    }
    if (deleteConfirmPlate.trim().toUpperCase() !== truck.plate.trim().toUpperCase()) {
      setNotice({
        kind: 'err',
        text: t(
          `Please type the exact plate "${truck.plate}" to confirm deletion.`,
          `يرجى كتابة رقم اللوحة "${truck.plate}" للتأكيد قبل الحذف.`
        ),
      });
      return;
    }
    setBusy(true);
    setNotice(null);
    setDeleteBlockedCounts(null);
    try {
      const res = await authFetch(`/v2/fleet/units/${encodeURIComponent(truck.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.error === 'ACTIVE_OBLIGATIONS_EXIST') {
        setDeleteBlockedCounts(
          data.activeCounts || { shipments: 0, rentals: 0, bids: 0 }
        );
        setNotice({
          kind: 'err',
          text:
            locale === 'ar' && data.detail_ar
              ? String(data.detail_ar)
              : String(
                  data.detail ||
                    'This truck has active trips or open obligations. Please archive it instead.'
                ),
        });
        return;
      }
      if (!res.ok) {
        setNotice({ kind: 'err', text: String(data.detail || t('Delete failed.', 'تعذر حذف الشاحنة.')) });
        return;
      }
      onDeleted(truck.id);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const mediaList = Array.isArray(truck.richProfile?.media) ? truck.richProfile.media : [];
  const primaryPhoto = truck.richProfile?.primary_photo_url || truck.imageUrl;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={t('Truck Control Panel', 'لوحة تحكم الشاحنة')}
    >
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-6 py-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl overflow-hidden border border-amber-500/35 bg-amber-500/10 flex items-center justify-center shrink-0">
              {primaryPhoto ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={primaryPhoto}
                  alt={truck.model}
                  className="w-full h-full object-cover"
                />
              ) : (
                <SlidersHorizontal className="w-5 h-5 text-amber-500" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-extrabold truncate">{truck.model}</h2>
                <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 font-mono text-xs font-bold" dir="ltr">
                  {truck.plate}
                </span>
                {truck.archived && (
                  <span className="px-2 py-0.5 rounded-lg bg-slate-500/20 text-slate-400 text-[11px] font-bold">
                    {t('ARCHIVED', 'مؤرشفة')}
                  </span>
                )}
              </div>
              <p className="text-xs theme-muted truncate">
                {t(
                  'Truck Control Panel — Amend Identity, Specs, Media, Pricing, Archive & Guarded Delete',
                  'لوحة تحكم الشاحنة — تعديل الهوية والمواصفات والصور والتسعيرة والأرشفة والحذف الآمن'
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close control panel', 'إغلاق لوحة التحكم')}
            className="p-2 rounded-xl border theme-surface hover:border-amber-500/50 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="px-6 pt-4 flex flex-wrap gap-2 border-b border-[var(--border-subtle)] pb-3">
          {(
            [
              { id: 'IDENTITY', icon: SlidersHorizontal, en: 'Identity & Specs', ar: 'الهوية والمواصفات' },
              { id: 'MEDIA', icon: Camera, en: `Media & Photos (${mediaList.length})`, ar: `الصور والمستندات (${mediaList.length})` },
              { id: 'PRICING', icon: DollarSign, en: 'Pricing, Standby & سند', ar: 'التسعيرة والانتظار والسند' },
              { id: 'LIFECYCLE', icon: Archive, en: 'Archive & Delete', ar: 'الأرشفة والحذف' },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setNotice(null);
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-amber-500 text-slate-950'
                    : 'border theme-surface theme-muted hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t(item.en, item.ar)}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {notice && (
            <div
              className={`p-3.5 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                notice.kind === 'ok'
                  ? 'bg-emerald-500/15 text-emerald-500 border border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
              }`}
            >
              {notice.kind === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{notice.text}</span>
              {notice.upgradeUrl && (
                <a
                  href={notice.upgradeUrl}
                  className="ms-auto px-3 py-1 rounded-lg bg-amber-500 text-slate-950 font-extrabold text-[11px] whitespace-nowrap"
                >
                  {t('Upgrade Plan →', 'ترقية الباقة ←')}
                </a>
              )}
            </div>
          )}

          {/* TAB 1: IDENTITY & TECHNICAL SPECS */}
          {tab === 'IDENTITY' && (
            <form onSubmit={handleSaveIdentity} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Truck Name / Make & Model *', 'اسم / ماركة وموديل الشاحنة *')}</span>
                  <input
                    required
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Plate Number *', 'رقم اللوحة *')}</span>
                  <input
                    required
                    value={plate}
                    onChange={(e) => setPlate(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('VIN / Chassis Number', 'رقم الهيكل / الشاصي (VIN)')}</span>
                  <input
                    value={vin}
                    onChange={(e) => setVin(e.target.value)}
                    placeholder="WDB9340321L..."
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <div className="space-y-1">
                  <span className="font-bold theme-muted block">{t('Truck / Equipment Class', 'فئة الشاحنة والمعدة')}</span>
                  <EquipmentSelect
                    value={type}
                    onChange={setType}
                    locale={locale}
                    compact
                    allowOther
                    customEquipmentLabel={customEquipmentLabel}
                    onCustomEquipmentLabelChange={setCustomEquipmentLabel}
                  />
                </div>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Manufacture Year', 'سنة الصنع')}</span>
                  <input
                    type="number"
                    min={1985}
                    max={2035}
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    placeholder="2022"
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Max Payload (kg)', 'الحمولة القصوى (كجم)')}</span>
                  <input
                    type="number"
                    min={500}
                    value={payloadKg}
                    onChange={(e) => setPayloadKg(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Dimensions (L × W × H m)', 'الأبعاد (طول × عرض × ارتفاع م)')}</span>
                  <input
                    value={dimensionsM}
                    onChange={(e) => setDimensionsM(e.target.value)}
                    placeholder="12.0 x 2.5 x 2.6"
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Pallet Capacity', 'سعة الطبالي (Pallets)')}</span>
                  <input
                    type="number"
                    min={1}
                    value={palletCapacity}
                    onChange={(e) => setPalletCapacity(e.target.value)}
                    placeholder="24"
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Volume Capacity (CBM)', 'السعة الحجمية (م³)')}</span>
                  <input
                    type="number"
                    step="0.1"
                    min={1}
                    value={cbmCapacity}
                    onChange={(e) => setCbmCapacity(e.target.value)}
                    placeholder="68"
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Fuel Type', 'نوع الوقود')}</span>
                  <select
                    value={fuelType}
                    onChange={(e) => setFuelType(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2"
                  >
                    {FUEL_TYPES.map((f) => (
                      <option key={f.value} value={f.value}>
                        {t(f.en, f.ar)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('GPS / ELD Device ID', 'معرّف جهاز GPS / ELD')}</span>
                  <input
                    value={gpsDeviceId}
                    onChange={(e) => setGpsDeviceId(e.target.value)}
                    placeholder="GPS-YE-8821"
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Insurance Policy No.', 'رقم وثيقة التأمين')}</span>
                  <input
                    value={insurancePolicy}
                    onChange={(e) => setInsurancePolicy(e.target.value)}
                    placeholder="INS-2026-..."
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>

                <label className="space-y-1">
                  <span className="font-bold theme-muted">{t('Assigned Driver Name / Phone', 'اسم ورقم السائق المعيّن')}</span>
                  <input
                    value={driver}
                    onChange={(e) => setDriver(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2"
                  />
                </label>

                <label className="space-y-1 sm:col-span-2">
                  <span className="font-bold theme-muted">{t('Driver Commercial License No.', 'رقم رخصة السائق التجارية')}</span>
                  <input
                    value={license}
                    onChange={(e) => setLicense(e.target.value)}
                    className="theme-input w-full rounded-xl px-3 py-2 font-mono"
                    dir="ltr"
                  />
                </label>
              </div>

              {/* Certification Checkboxes */}
              <div className="rounded-2xl border theme-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={roadworthy}
                    onChange={(e) => setRoadworthy(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>{t('Roadworthy Verified', 'فحص فني ساري')}</span>
                </label>
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gccApproved}
                    onChange={(e) => setGccApproved(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <span>{t('GCC Border Approved', 'تصريح عبور خليجي')}</span>
                </label>
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unNgoCertified}
                    onChange={(e) => setUnNgoCertified(e.target.checked)}
                    className="accent-sky-500"
                  />
                  <span>{t('UN / NGO Certified', 'معتمد لمنظمات UN/NGO')}</span>
                </label>
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={coldChainCertified}
                    onChange={(e) => setColdChainCertified(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  <span>{t('Cold-Chain / Reefer', 'مبرد / سلسلة تبريد')}</span>
                </label>
              </div>

              <label className="block space-y-1 text-xs">
                <span className="font-bold theme-muted">{t('Operational Notes & Equipment Details', 'ملاحظات تشغيلية وتفاصيل التجهيزات')}</span>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t(
                    'Tarps, heavy chains, tail-lift, night-driving compliance, customs seals...',
                    'شراعات، سلاسل تثبيت، رافعة خلفية، تجهيزات موانئ ومنافذ...'
                  )}
                  className="theme-input w-full rounded-xl px-3 py-2"
                />
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                >
                  {t('Close', 'إغلاق')}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{busy ? t('Saving...', 'جاري الحفظ...') : t('Save Profile Changes', 'حفظ تعديلات الملف')}</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: MEDIA & PHOTOS */}
          {tab === 'MEDIA' && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-amber-500/35 bg-amber-500/5 p-4 space-y-3 text-xs">
                <div className="font-extrabold flex items-center gap-2">
                  <Upload className="w-4 h-4 text-amber-500" />
                  <span>{t('Upload Truck Photos, Plate or Compliance Documents (Max 6 MB)', 'رفع صور الشاحنة أو اللوحة أو مستندات الامتثال (حد أقصى 6 ميجابايت)')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={mediaCategory}
                    onChange={(e) => setMediaCategory(e.target.value as TruckMediaCategory)}
                    className="theme-input rounded-xl px-3 py-2"
                  >
                    {MEDIA_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {t(c.en, c.ar)}
                      </option>
                    ))}
                  </select>
                  <input
                    value={mediaLabel}
                    onChange={(e) => setMediaLabel(e.target.value)}
                    placeholder={t('Caption / label (optional)', 'وصف الصورة / المستند (اختياري)')}
                    className="theme-input rounded-xl px-3 py-2"
                  />
                  <label className="inline-flex items-center gap-2 font-semibold cursor-pointer px-2">
                    <input
                      type="checkbox"
                      checked={mediaMakePrimary}
                      onChange={(e) => setMediaMakePrimary(e.target.checked)}
                      className="accent-amber-500"
                    />
                    <span>{t('Set as Primary Cover', 'تعيين كغلاف رئيسي')}</span>
                  </label>
                </div>
                <div>
                  <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold cursor-pointer">
                    <Camera className="w-4 h-4" />
                    <span>{busy ? t('Uploading...', 'جاري الرفع...') : t('Choose Photo / PDF to Upload', 'اختر صورة أو ملف PDF للرفع')}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                      disabled={busy}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        void handleUploadMedia(file);
                        e.currentTarget.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {mediaList.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] p-8 text-center text-xs theme-muted space-y-2">
                  <ImageIcon className="w-8 h-8 mx-auto opacity-50" />
                  <p>
                    {t(
                      'No photos or compliance documents uploaded for this truck yet. Upload a truck photo to feature it on fleet cards and the public marketplace.',
                      'لم يتم رفع صور أو مستندات لهذه الشاحنة بعد. ارفع صورة الشاحنة لتظهر على بطاقات الأسطول والسوق المفتوح.'
                    )}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {mediaList.map((item) => {
                    const isImg = item.mimeType.startsWith('image/');
                    const isCover = item.url === primaryPhoto || item.isPrimary;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border overflow-hidden flex flex-col justify-between ${
                          isCover ? 'border-amber-500/70' : 'border-[var(--border-subtle)]'
                        }`}
                      >
                        <div className="relative h-36 bg-slate-900/60 flex items-center justify-center overflow-hidden">
                          {isImg ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.url}
                              alt={item.label || item.category}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex flex-col items-center gap-1.5 text-amber-400 hover:underline text-xs font-bold"
                            >
                              <FileText className="w-8 h-8" />
                              <span>{t('Open PDF Document', 'فتح ملف PDF')}</span>
                            </a>
                          )}
                          <span className="absolute top-2 start-2 px-2 py-0.5 rounded-lg bg-slate-950/80 text-[10px] font-mono text-white">
                            {item.category}
                          </span>
                          {isCover && (
                            <span className="absolute top-2 end-2 px-2 py-0.5 rounded-lg bg-amber-500 text-slate-950 text-[10px] font-extrabold inline-flex items-center gap-1">
                              <Star className="w-3 h-3" />
                              {t('Cover', 'الغلاف')}
                            </span>
                          )}
                        </div>
                        <div className="p-3 space-y-2 text-xs">
                          <div className="font-bold truncate">{item.label || item.fileName}</div>
                          <div className="flex items-center justify-between gap-2">
                            {isImg && !isCover ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSetPrimaryPhoto(item.url)}
                                className="px-2.5 py-1 rounded-lg border border-amber-500/40 text-amber-500 hover:bg-amber-500/10 font-bold text-[11px] cursor-pointer"
                              >
                                {t('Set Cover', 'تعيين كغلاف')}
                              </button>
                            ) : (
                              <span className="text-[11px] theme-muted">
                                {(item.sizeBytes / 1024).toFixed(0)} KB
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveMedia(item.id)}
                              className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>{t('Remove', 'حذف')}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: PRICING, STANDBY & SANAD */}
          {tab === 'PRICING' && (
            <div className="space-y-4">
              <TruckPricingProfileEditor
                value={pricingDraft}
                onChange={setPricingDraft}
                t={t}
                truckType={type}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl border theme-surface text-xs font-bold cursor-pointer"
                >
                  {t('Close', 'إغلاق')}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleSavePricing()}
                  className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{busy ? t('Saving...', 'جاري الحفظ...') : t('Save Rate Card', 'حفظ التسعيرة')}</span>
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: ARCHIVE / RESTORE & GUARDED DELETE */}
          {tab === 'LIFECYCLE' && (
            <div className="space-y-5 text-xs">
              {/* Archive / Restore Card */}
              <div className="rounded-2xl border theme-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="font-extrabold text-sm flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-amber-500" />
                    <span>
                      {truck.archived
                        ? t('Restore Archived Truck', 'استعادة الشاحنة المؤرشفة')
                        : t('Archive Truck (Recommended Over Delete)', 'أرشفة الشاحنة (موصى به بدلاً من الحذف)')}
                    </span>
                  </div>
                  <p className="theme-muted leading-relaxed max-w-xl">
                    {truck.archived
                      ? t(
                          'This truck is currently archived and hidden from /market, active dispatch, and UN/NGO tender counts. Restore it at any time with one click.',
                          'هذه الشاحنة مؤرشفة حالياً ومخفية من السوق المفتوح والتشغيل النشط وعدد شاحنات المناقصات. يمكنك استعادتها بنقرة واحدة في أي وقت.'
                        )
                      : t(
                          'Archiving hides this truck from /market, active dispatch, and UN/NGO tender counts while keeping all financial, ePOD, and سند history completely intact.',
                          'الأرشفة تخفي الشاحنة من السوق المفتوح والتشغيل وعدد شاحنات المناقصات مع الحفاظ الكامل على السجل المالي وإثباتات التسليم والسندات.'
                        )}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleArchive(!truck.archived)}
                  className={`px-4 py-2.5 rounded-xl font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                    truck.archived
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                      : 'border border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400'
                  }`}
                >
                  {truck.archived ? (
                    <>
                      <RotateCcw className="w-4 h-4" />
                      <span>{t('Restore to Active Fleet', 'استعادة للأسطول النشط')}</span>
                    </>
                  ) : (
                    <>
                      <Archive className="w-4 h-4" />
                      <span>{t('Archive Truck', 'أرشفة الشاحنة')}</span>
                    </>
                  )}
                </button>
              </div>

              {/* Guarded Delete Card */}
              <div className="rounded-2xl border border-rose-500/40 bg-rose-500/5 p-5 space-y-4">
                <div className="space-y-1">
                  <div className="font-extrabold text-sm text-rose-400 flex items-center gap-2">
                    <Trash2 className="w-4 h-4" />
                    <span>{t('Permanently Delete Truck (Guarded)', 'حذف الشاحنة نهائياً (بحماية العمليات النشطة)')}</span>
                  </div>
                  <p className="theme-muted leading-relaxed">
                    {t(
                      'Deletion is permanently blocked whenever active shipments, pending rentals, or open bids exist for this truck. Type the exact plate number below to confirm.',
                      'يُمنع الحذف تلقائياً إذا كانت للشاحنة رحلات نشطة أو حجوزات تأجير أو عروض أسعار مفتوحة. اكتب رقم اللوحة أدناه لتأكيد الحذف.'
                    )}
                  </p>
                </div>

                {deleteBlockedCounts && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5">
                    <div className="font-bold text-amber-400">
                      {t(
                        `Deletion blocked: ${deleteBlockedCounts.shipments} active shipments, ${deleteBlockedCounts.rentals} pending rentals, ${deleteBlockedCounts.bids} open bids.`,
                        `تم منع الحذف لوجود: ${deleteBlockedCounts.shipments} رحلات نشطة، ${deleteBlockedCounts.rentals} حجوزات، ${deleteBlockedCounts.bids} عروض مفتوحة.`
                      )}
                    </div>
                    {!truck.archived && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleArchive(true)}
                        className="px-3.5 py-2 rounded-xl bg-amber-500 text-slate-950 font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>{t('Archive Truck Instead', 'أرشفة الشاحنة بدلاً من الحذف')}</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <input
                    value={deleteConfirmPlate}
                    onChange={(e) => setDeleteConfirmPlate(e.target.value)}
                    placeholder={t(`Type plate: ${truck.plate}`, `اكتب اللوحة: ${truck.plate}`)}
                    className="theme-input flex-1 rounded-xl px-3 py-2.5 font-mono"
                    dir="ltr"
                  />
                  <button
                    type="button"
                    disabled={
                      busy ||
                      deleteConfirmPlate.trim().toUpperCase() !== truck.plate.trim().toUpperCase()
                    }
                    onClick={() => void handleGuardedDelete()}
                    className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{t('Confirm Permanent Delete', 'تأكيد الحذف النهائي')}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

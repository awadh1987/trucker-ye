'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';

type HrmsTenantScope = 'CARRIER_FLEET' | 'FREIGHT_FORWARDER_3PL' | 'UN_NGO_HUMANITARIAN';
type DocCompliance = 'COMPLIANT' | 'EXPIRING_SOON' | 'EXPIRED';

interface DriverWpsRow {
  id: string;
  employeeCode: string;
  nameEn: string;
  nameAr: string;
  scopeType: HrmsTenantScope;
  identityNumber: string;
  cdlNumber: string;
  cdlExpiry: string;
  medicalExpiry: string;
  iban: string;
  bankCode: string;
  currency: string;
  baseSalary: number;
  housingAllowance: number;
  transportAllowance: number;
  tripAllowance: number;
  fuelAdvanceDeduction: number;
  otherDeduction: number;
  complianceStatus?: DocCompliance;
}

interface SerializedDriverContract {
  id?: string;
  employee_code?: string;
  driver_name_en?: string;
  driver_name_ar?: string;
  tenant_scope_type?: string;
  identity_number?: string;
  cdl_license_number?: string;
  cdl_expiry_date?: string;
  medical_card_expiry_date?: string;
  iban_number?: string;
  bank_code?: string;
  currency_code?: string;
  compliance?: {
    overall_status?: string;
  };
  wps_pay?: {
    base_salary_cents?: number;
    housing_allowance_cents?: number;
    transport_allowance_cents?: number;
    trip_allowance_cents?: number;
    fuel_advance_deduction_cents?: number;
    other_deduction_cents?: number;
  };
}

function normalizeScope(raw?: string): HrmsTenantScope {
  if (raw === 'FREIGHT_FORWARDER_3PL') return 'FREIGHT_FORWARDER_3PL';
  if (raw === 'UN_NGO_HUMANITARIAN') return 'UN_NGO_HUMANITARIAN';
  return 'CARRIER_FLEET';
}

function normalizeCompliance(raw?: string): DocCompliance | undefined {
  if (raw === 'COMPLIANT' || raw === 'EXPIRING_SOON' || raw === 'EXPIRED') return raw;
  return undefined;
}

function mapContractToRow(c: SerializedDriverContract): DriverWpsRow {
  const pay = c.wps_pay || {};
  return {
    id: String(c.id || c.employee_code || ''),
    employeeCode: String(c.employee_code || ''),
    nameEn: String(c.driver_name_en || ''),
    nameAr: String(c.driver_name_ar || c.driver_name_en || ''),
    scopeType: normalizeScope(c.tenant_scope_type),
    identityNumber: String(c.identity_number || ''),
    cdlNumber: String(c.cdl_license_number || ''),
    cdlExpiry: String(c.cdl_expiry_date || ''),
    medicalExpiry: String(c.medical_card_expiry_date || ''),
    iban: String(c.iban_number || ''),
    bankCode: String(c.bank_code || ''),
    currency: String(c.currency_code || 'SAR'),
    baseSalary: Number(pay.base_salary_cents || 0) / 100,
    housingAllowance: Number(pay.housing_allowance_cents || 0) / 100,
    transportAllowance: Number(pay.transport_allowance_cents || 0) / 100,
    tripAllowance: Number(pay.trip_allowance_cents || 0) / 100,
    fuelAdvanceDeduction: Number(pay.fuel_advance_deduction_cents || 0) / 100,
    otherDeduction: Number(pay.other_deduction_cents || 0) / 100,
    complianceStatus: normalizeCompliance(c.compliance?.overall_status),
  };
}

function classifyExpiry(isoDate: string): DocCompliance {
  const target = new Date(isoDate).getTime();
  if (!Number.isFinite(target)) return 'EXPIRED';
  const days = Math.ceil((target - Date.now()) / (1000 * 60 * 60 * 24));
  if (days < 0) return 'EXPIRED';
  if (days <= 30) return 'EXPIRING_SOON';
  return 'COMPLIANT';
}

function overallDriverCompliance(row: DriverWpsRow): DocCompliance {
  if (row.complianceStatus) return row.complianceStatus;
  const cdl = classifyExpiry(row.cdlExpiry);
  const med = classifyExpiry(row.medicalExpiry);
  if (cdl === 'EXPIRED' || med === 'EXPIRED') return 'EXPIRED';
  if (cdl === 'EXPIRING_SOON' || med === 'EXPIRING_SOON') return 'EXPIRING_SOON';
  return 'COMPLIANT';
}

function badgeClasses(status: DocCompliance): string {
  if (status === 'COMPLIANT') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (status === 'EXPIRING_SOON') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

const EMPTY_FORM = {
  employeeCode: '',
  nameEn: '',
  nameAr: '',
  scopeType: 'CARRIER_FLEET' as HrmsTenantScope,
  identityNumber: '',
  cdlNumber: '',
  cdlExpiry: '',
  medicalExpiry: '',
  iban: '',
  bankCode: '',
  currency: 'SAR',
  baseSalary: '',
  housingAllowance: '',
  transportAllowance: '',
  tripAllowance: '',
  fuelAdvanceDeduction: '',
  otherDeduction: '',
};

export function DriverHrmsWpsPanel() {
  const { t, locale, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [scopeFilter, setScopeFilter] = useState<'ALL' | HrmsTenantScope>('ALL');
  const [drivers, setDrivers] = useState<DriverWpsRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showAddDrawer, setShowAddDrawer] = useState(false);

  // Add driver contract form state
  const [form, setForm] = useState(EMPTY_FORM);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // WPS Export state
  const [payPeriod, setPayPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [establishmentId, setEstablishmentId] = useState('');
  const [bankRoutingCode, setBankRoutingCode] = useState('');
  const [exportFormat, setExportFormat] = useState<'SIF' | 'CSV'>('SIF');
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSummary, setExportSummary] = useState<{
    fileName: string;
    included: number;
    excluded: number;
    sha256: string;
    content: string;
  } | null>(null);

  const loadContracts = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await authFetch('/v2/hrms/drivers/contracts');
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const detail =
          (json && typeof json.detail === 'string' && json.detail) ||
          t(
            'Unable to load live driver HRMS contracts. Check tenant authorization.',
            'تعذر تحميل عقود السائقين الحية. يرجى التحقق من صلاحيات المؤسسة.'
          );
        setLoadError(detail);
        setDrivers([]);
        return;
      }
      const list = Array.isArray(json?.contracts)
        ? (json.contracts as SerializedDriverContract[]).map(mapContractToRow)
        : [];
      setDrivers(list);
    } catch {
      setLoadError(
        t(
          'Network error while loading live driver HRMS contracts.',
          'خطأ في الشبكة أثناء تحميل عقود السائقين الحية.'
        )
      );
      setDrivers([]);
    } finally {
      setLoading(false);
    }
  }, [authFetch, t]);

  useEffect(() => {
    void loadContracts();
  }, [loadContracts]);

  const filteredDrivers = useMemo(
    () => (scopeFilter === 'ALL' ? drivers : drivers.filter((d) => d.scopeType === scopeFilter)),
    [drivers, scopeFilter]
  );

  const stats = useMemo(() => {
    let eligible = 0;
    let expiringOrExpired = 0;
    let netTotal = 0;
    let ngoExemptCount = 0;
    filteredDrivers.forEach((d) => {
      const status = overallDriverCompliance(d);
      if (status !== 'EXPIRED') {
        eligible += 1;
      }
      if (status !== 'COMPLIANT') {
        expiringOrExpired += 1;
      }
      if (d.scopeType === 'UN_NGO_HUMANITARIAN') {
        ngoExemptCount += 1;
      }
      const gross = d.baseSalary + d.housingAllowance + d.transportAllowance + d.tripAllowance;
      const net = gross - d.fuelAdvanceDeduction - d.otherDeduction;
      netTotal += Math.max(0, net);
    });
    return {
      total: filteredDrivers.length,
      eligible,
      expiringOrExpired,
      netTotal,
      ngoExemptCount,
    };
  }, [filteredDrivers]);

  const handleAddDriver = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormBusy(true);
    setFormError(null);
    try {
      const payload = {
        employee_code: form.employeeCode.trim().toUpperCase(),
        driver_name_en: form.nameEn.trim() || form.nameAr.trim(),
        driver_name_ar: form.nameAr.trim() || form.nameEn.trim(),
        tenant_scope_type: form.scopeType,
        identity_number: form.identityNumber.trim(),
        cdl_license_number: form.cdlNumber.trim().toUpperCase(),
        cdl_expiry_date: form.cdlExpiry,
        medical_card_expiry_date: form.medicalExpiry,
        contract_start_date: new Date().toISOString().slice(0, 10),
        iban_number: form.iban.replace(/\s+/g, '').toUpperCase(),
        bank_code: form.bankCode.trim().toUpperCase(),
        bank_name: form.bankCode.trim().toUpperCase(),
        currency_code: form.currency,
        base_salary_cents: Math.round((Number(form.baseSalary) || 0) * 100),
        housing_allowance_cents: Math.round((Number(form.housingAllowance) || 0) * 100),
        transport_allowance_cents: Math.round((Number(form.transportAllowance) || 0) * 100),
        trip_allowance_cents: Math.round((Number(form.tripAllowance) || 0) * 100),
        fuel_advance_deduction_cents: Math.round((Number(form.fuelAdvanceDeduction) || 0) * 100),
        other_deduction_cents: Math.round((Number(form.otherDeduction) || 0) * 100),
      };

      const res = await authFetch('/v2/hrms/drivers/contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setFormError(
          (json && typeof json.detail === 'string' && json.detail) ||
            t(
              'Failed to create driver contract. Verify IBAN and required fields.',
              'فشل إنشاء عقد السائق. تحقق من رقم IBAN والحقول المطلوبة.'
            )
        );
        return;
      }
      const created = mapContractToRow(json as SerializedDriverContract);
      setDrivers((prev) => [created, ...prev]);
      setForm(EMPTY_FORM);
      setShowAddDrawer(false);
    } catch {
      setFormError(
        t(
          'Network error while saving driver contract.',
          'خطأ في الشبكة أثناء حفظ عقد السائق.'
        )
      );
    } finally {
      setFormBusy(false);
    }
  };

  const handleGenerateWps = async () => {
    setExportBusy(true);
    setExportError(null);
    setExportSummary(null);
    try {
      const res = await authFetch('/v2/hrms/drivers/wps/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pay_period: payPeriod,
          establishment_id: establishmentId.trim(),
          bank_routing_code: bankRoutingCode.trim().toUpperCase(),
          export_format: exportFormat,
          tenant_scope_type: scopeFilter === 'ALL' ? null : scopeFilter,
          exclude_non_compliant: true,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setExportError(
          (json && typeof json.detail === 'string' && json.detail) ||
            t(
              'WPS bank file export failed. Verify authorization and establishment inputs.',
              'فشل تصدير ملف WPS البنكي. تحقق من الصلاحيات وبيانات المنشأة.'
            )
        );
        return;
      }
      setExportSummary({
        fileName: json.file_name,
        included: json.included_count,
        excluded: json.excluded_count,
        sha256: json.file_sha256,
        content: json.content,
      });
    } catch {
      setExportError(
        t(
          'Network error while exporting WPS payroll file.',
          'خطأ في الشبكة أثناء تصدير ملف رواتب WPS.'
        )
      );
    } finally {
      setExportBusy(false);
    }
  };

  const handleDownloadExport = () => {
    if (!exportSummary) return;
    const blob = new Blob([exportSummary.content], {
      type: exportFormat === 'CSV' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportSummary.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const canExportWps =
    !exportBusy &&
    filteredDrivers.length > 0 &&
    Boolean(payPeriod.trim()) &&
    Boolean(establishmentId.trim()) &&
    Boolean(bankRoutingCode.trim());

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="rounded-2xl border border-amber-500/30 bg-slate-950 p-5 sm:p-6 text-slate-100 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-amber-500/20 pb-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-[11px] font-mono font-bold text-amber-400">
            <ShieldCheck className="w-4 h-4" />
            <span>
              {t(
                'DRIVER HRMS & REGIONAL WPS PAYROLL COMPLIANCE',
                'شؤون السائقين والامتثال ورواتب نظام حماية الأجور WPS'
              )}
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold text-slate-100">
            {t(
              'Contracts, CDL / Medical Expiry Tracker & SIF/CSV Bank Export',
              'عقود السائقين، متابعة الرخص والكشف الطبي، وتصدير ملفات البنوك SIF/CSV'
            )}
          </h2>
          <p className="text-xs text-slate-400">
            {t(
              'Live tenant-scoped registry. ABAC & Maker-Checker SoD enforced. Trip allowances, 40%-capped fuel-advance deductions, and 0% WPS fee for UN/NGO Humanitarian fleets.',
              'سجل حي معزول للمؤسسة ومحمي بسياسات ABAC وفصل الصلاحيات. يشمل بدلات الرحلات وخصم سلف الوقود وإعفاء المنظمات الإنسانية من رسوم WPS.'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadContracts()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 hover:border-amber-500/50 px-3 py-2 text-xs font-bold text-slate-200 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t('Refresh', 'تحديث')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setShowAddDrawer((v) => !v);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-3.5 py-2 text-xs font-extrabold text-slate-950 cursor-pointer"
          >
            {showAddDrawer ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>
              {showAddDrawer
                ? t('Close Form', 'إغلاق النموذج')
                : t('Add Driver Contract', 'إضافة عقد سائق')}
            </span>
          </button>
        </div>
      </div>

      {/* Live API Error Banner */}
      {loadError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadContracts()}
            className="rounded-lg border border-rose-500/50 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-1 font-bold text-rose-200 cursor-pointer"
          >
            {t('Retry', 'إعادة المحاولة')}
          </button>
        </div>
      )}

      {/* 4-Metric Compliance Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-amber-500/25 bg-slate-900/80 p-3.5">
          <div className="text-slate-400">{t('Active Drivers', 'السائقون النشطون')}</div>
          <div className="text-xl font-mono font-extrabold text-slate-100 mt-1">
            {loading ? '—' : stats.total}
          </div>
        </div>
        <div className="rounded-xl border border-emerald-500/30 bg-slate-900/80 p-3.5">
          <div className="text-slate-400 flex items-center gap-1">
            <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>{t('Dispatch-Eligible', 'جاهز للتشغيل')}</span>
          </div>
          <div className="text-xl font-mono font-extrabold text-emerald-400 mt-1">
            {loading ? '—' : `${stats.eligible} / ${stats.total}`}
          </div>
        </div>
        <div className="rounded-xl border border-amber-500/30 bg-slate-900/80 p-3.5">
          <div className="text-slate-400 flex items-center gap-1">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span>{t('CDL / Medical Alerts', 'تنبيهات الرخص/الطبي')}</span>
          </div>
          <div className="text-xl font-mono font-extrabold text-amber-400 mt-1">
            {loading ? '—' : stats.expiringOrExpired}
          </div>
        </div>
        <div className="rounded-xl border border-amber-500/25 bg-slate-900/80 p-3.5">
          <div className="text-slate-400">{t('Projected Net WPS', 'صافي رواتب WPS المتوقع')}</div>
          <div className="text-xl font-mono font-extrabold text-amber-300 mt-1" dir="ltr">
            {loading
              ? '—'
              : stats.netTotal.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
          </div>
        </div>
      </div>

      {/* Tenant Scope Selector */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {(['ALL', 'CARRIER_FLEET', 'FREIGHT_FORWARDER_3PL', 'UN_NGO_HUMANITARIAN'] as const).map(
          (sc) => (
            <button
              key={sc}
              type="button"
              onClick={() => setScopeFilter(sc)}
              className={`px-3 py-1.5 rounded-xl border font-mono font-bold cursor-pointer transition-colors ${
                scopeFilter === sc
                  ? 'border-amber-500/70 bg-amber-500/20 text-amber-300'
                  : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-amber-200'
              }`}
            >
              {sc === 'UN_NGO_HUMANITARIAN' ? `${sc} (0% Fee)` : sc}
            </button>
          )
        )}
      </div>

      {/* Collapsible Add Driver Drawer */}
      {showAddDrawer && (
        <form
          onSubmit={(e) => void handleAddDriver(e)}
          className="rounded-2xl border border-amber-500/35 bg-slate-900/90 p-4 space-y-3 text-xs"
        >
          <div className="font-bold text-amber-300">
            {t('New Driver HRMS Contract & WPS Bank Account', 'عقد سائق جديد وحساب بنكي لنظام WPS')}
          </div>

          {formError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              required
              value={form.employeeCode}
              onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
              placeholder={t('Employee Code', 'الرقم الوظيفي')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              required
              value={form.nameEn}
              onChange={(e) => setForm({ ...form, nameEn: e.target.value })}
              placeholder={t('Driver Name (EN)', 'اسم السائق (EN)')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <input
              value={form.nameAr}
              onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
              placeholder={t('Driver Name (AR)', 'اسم السائق (AR)')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <select
              value={form.scopeType}
              onChange={(e) => setForm({ ...form, scopeType: e.target.value as HrmsTenantScope })}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            >
              <option value="CARRIER_FLEET">CARRIER_FLEET</option>
              <option value="FREIGHT_FORWARDER_3PL">FREIGHT_FORWARDER_3PL</option>
              <option value="UN_NGO_HUMANITARIAN">UN_NGO_HUMANITARIAN</option>
            </select>
            <input
              required
              value={form.identityNumber}
              onChange={(e) => setForm({ ...form, identityNumber: e.target.value })}
              placeholder={t('Identity / Iqama #', 'رقم الهوية / الإقامة')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              required
              value={form.cdlNumber}
              onChange={(e) => setForm({ ...form, cdlNumber: e.target.value })}
              placeholder={t('CDL License #', 'رقم رخصة النقل الثقيل')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              required
              type="date"
              value={form.cdlExpiry}
              onChange={(e) => setForm({ ...form, cdlExpiry: e.target.value })}
              aria-label={t('CDL Expiry Date', 'تاريخ انتهاء الرخصة')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              required
              type="date"
              value={form.medicalExpiry}
              onChange={(e) => setForm({ ...form, medicalExpiry: e.target.value })}
              aria-label={t('Medical Card Expiry Date', 'تاريخ انتهاء الكشف الطبي')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              required
              value={form.iban}
              onChange={(e) => setForm({ ...form, iban: e.target.value })}
              placeholder={t('IBAN (SA / GCC / YE)', 'رقم الآيبان (SA / GCC / YE)')}
              dir="ltr"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              required
              value={form.bankCode}
              onChange={(e) => setForm({ ...form, bankCode: e.target.value })}
              placeholder={t('Bank Code', 'رمز البنك')}
              dir="ltr"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <select
              value={form.currency}
              onChange={(e) => setForm({ ...form, currency: e.target.value })}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            >
              <option value="SAR">SAR</option>
              <option value="USD">USD</option>
              <option value="AED">AED</option>
              <option value="YER">YER</option>
            </select>
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.baseSalary}
              onChange={(e) => setForm({ ...form, baseSalary: e.target.value })}
              placeholder={t('Base Salary', 'الراتب الأساسي')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.housingAllowance}
              onChange={(e) => setForm({ ...form, housingAllowance: e.target.value })}
              placeholder={t('Housing Allowance', 'بدل السكن')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.transportAllowance}
              onChange={(e) => setForm({ ...form, transportAllowance: e.target.value })}
              placeholder={t('Transport Allowance', 'بدل النقل')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.tripAllowance}
              onChange={(e) => setForm({ ...form, tripAllowance: e.target.value })}
              placeholder={t('Trip Allowance', 'بدل الرحلات')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.fuelAdvanceDeduction}
              onChange={(e) => setForm({ ...form, fuelAdvanceDeduction: e.target.value })}
              placeholder={t('Fuel Advance Deduction', 'خصم سلفة الوقود')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              type="number"
              min={0}
              step="0.01"
              value={form.otherDeduction}
              onChange={(e) => setForm({ ...form, otherDeduction: e.target.value })}
              placeholder={t('Other Deduction', 'خصومات أخرى')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <button
              type="submit"
              disabled={formBusy}
              className="rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 px-3 py-2 font-extrabold text-slate-950 cursor-pointer"
            >
              {formBusy
                ? t('Saving…', 'جارٍ الحفظ…')
                : t('Save Contract & WPS Row', 'حفظ العقد وبيانات WPS')}
            </button>
          </div>
        </form>
      )}

      {/* Driver Compliance Table or Honest Empty/Loading State */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
        {loading ? (
          <div className="py-12 px-4 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
            <span>
              {t('Loading live driver HRMS contracts…', 'جارٍ تحميل عقود السائقين الحية…')}
            </span>
          </div>
        ) : filteredDrivers.length === 0 ? (
          <div className="py-12 px-6 flex flex-col items-center justify-center gap-3 text-center">
            <div className="w-11 h-11 rounded-2xl border border-amber-500/30 bg-amber-500/10 flex items-center justify-center text-amber-400">
              <UserCheck className="w-5 h-5" />
            </div>
            <div className="space-y-1 max-w-md">
              <div className="text-sm font-bold text-slate-100">
                {t('No live driver contracts registered yet', 'لا توجد عقود سائقين مسجلة بعد')}
              </div>
              <p className="text-xs text-slate-400">
                {t(
                  'This tenant registry contains zero synthetic records. Add a verified driver contract with a valid IBAN to begin CDL compliance tracking and WPS exports.',
                  'هذا السجل خالٍ من البيانات التجريبية. أضف عقد سائق موثق مع رقم IBAN صحيح لبدء متابعة الامتثال وتصدير ملفات WPS.'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setShowAddDrawer(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 px-3.5 py-2 text-xs font-bold text-amber-300 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('Add Driver Contract', 'إضافة عقد سائق')}</span>
            </button>
          </div>
        ) : (
          <table className="w-full text-xs text-start border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <th className="px-3.5 py-2.5 text-start">{t('Driver & Scope', 'السائق والنطاق')}</th>
                <th className="px-3.5 py-2.5 text-start">
                  {t('CDL / Medical Expiry', 'انتهاء الرخصة / الطبي')}
                </th>
                <th className="px-3.5 py-2.5 text-start">{t('WPS IBAN', 'حساب IBAN')}</th>
                <th className="px-3.5 py-2.5 text-end">
                  {t('Trip + Base', 'الأساسي + الرحلات')}
                </th>
                <th className="px-3.5 py-2.5 text-end">{t('Fuel Ded.', 'خصم الوقود')}</th>
                <th className="px-3.5 py-2.5 text-end">{t('Net WPS', 'صافي WPS')}</th>
                <th className="px-3.5 py-2.5 text-center">{t('Compliance', 'الامتثال')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredDrivers.map((d) => {
                const status = overallDriverCompliance(d);
                const gross =
                  d.baseSalary + d.housingAllowance + d.transportAllowance + d.tripAllowance;
                const net = gross - d.fuelAdvanceDeduction - d.otherDeduction;
                return (
                  <tr key={d.id} className="hover:bg-slate-900/80">
                    <td className="px-3.5 py-3">
                      <div className="font-bold text-slate-100">{isAr ? d.nameAr : d.nameEn}</div>
                      <div className="text-[11px] font-mono text-amber-400/90">
                        {d.employeeCode} · {d.scopeType}
                      </div>
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[11px]">
                      <div className="text-slate-200">CDL: {d.cdlExpiry}</div>
                      <div className="text-slate-400">MED: {d.medicalExpiry}</div>
                    </td>
                    <td className="px-3.5 py-3 font-mono text-[11px] text-slate-300" dir="ltr">
                      <div>{d.iban}</div>
                      <div className="text-slate-500">{d.bankCode}</div>
                    </td>
                    <td className="px-3.5 py-3 text-end font-mono text-slate-200" dir="ltr">
                      {gross.toFixed(2)} {d.currency}
                    </td>
                    <td className="px-3.5 py-3 text-end font-mono text-rose-300" dir="ltr">
                      -{d.fuelAdvanceDeduction.toFixed(2)}
                    </td>
                    <td
                      className="px-3.5 py-3 text-end font-mono font-bold text-emerald-300"
                      dir="ltr"
                    >
                      {net.toFixed(2)} {d.currency}
                    </td>
                    <td className="px-3.5 py-3 text-center">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-mono font-bold ${badgeClasses(status)}`}
                      >
                        {status === 'COMPLIANT' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Regional WPS Bank SIF / CSV Generator Bar */}
      <div className="rounded-xl border border-amber-500/30 bg-slate-900/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
            <FileSpreadsheet className="w-4 h-4" />
            <span>
              {t(
                'Regional WPS Payroll File Generator (SIF / CSV)',
                'توليد ملف رواتب نظام حماية الأجور (SIF / CSV)'
              )}
            </span>
          </div>
          {stats.ngoExemptCount > 0 && (
            <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-mono font-bold text-emerald-300">
              {t('UN/NGO 0% WPS Fee Exempt Active', 'إعفاء المنظمات الإنسانية 0% مفعل')}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs">
          <input
            value={payPeriod}
            onChange={(e) => setPayPeriod(e.target.value)}
            placeholder="YYYY-MM"
            dir="ltr"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
          />
          <input
            value={establishmentId}
            onChange={(e) => setEstablishmentId(e.target.value)}
            placeholder={t('Establishment ID', 'رقم المنشأة')}
            dir="ltr"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
          />
          <input
            value={bankRoutingCode}
            onChange={(e) => setBankRoutingCode(e.target.value)}
            placeholder={t('Bank Routing Code', 'رمز التوجيه البنكي')}
            dir="ltr"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
          />
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-700 bg-slate-950 p-1">
            {(['SIF', 'CSV'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setExportFormat(fmt)}
                className={`rounded-md text-xs font-mono font-bold cursor-pointer ${
                  exportFormat === fmt ? 'bg-amber-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                {fmt}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!canExportWps}
            onClick={() => void handleGenerateWps()}
            className="rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed px-3 py-2 font-extrabold text-slate-950 cursor-pointer"
          >
            {exportBusy ? t('Generating…', 'جارٍ التوليد…') : t('Generate WPS File', 'توليد ملف WPS')}
          </button>
        </div>

        {exportError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-xs text-rose-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{exportError}</span>
          </div>
        )}

        {exportSummary && (
          <div className="rounded-lg border border-emerald-500/35 bg-slate-950 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 font-mono">
              <div className="text-emerald-300 font-bold">{exportSummary.fileName}</div>
              <div className="text-[11px] text-slate-400">
                {t('Included', 'مقبول')}: {exportSummary.included} ·{' '}
                {t('Excluded (Expired/Invalid)', 'مستبعد')}: {exportSummary.excluded} · SHA-256:{' '}
                {exportSummary.sha256.slice(0, 18)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 font-bold text-amber-300 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t('Download', 'تحميل الملف')}</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export default DriverHrmsWpsPanel;

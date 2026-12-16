'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  MapPin,
  Package,
  Phone,
  Receipt,
  Search,
  Send,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import {
  isTenantKybApproved,
  type TenantPublicProfile,
  type TruckUnitSummary,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { TenantStandaloneShell } from './TenantStandaloneShell';

interface TenantClientPortalViewProps {
  tenant: TenantPublicProfile;
  trucks: TruckUnitSummary[];
  supportPhone?: string;
}

type ClientTab = 'REQUEST' | 'TRACK' | 'QUOTES';

interface TrackLookupResult {
  found: boolean;
  kind?: 'SHIPMENT' | 'CLIENT_REQUEST';
  reference_code?: string;
  title_en?: string;
  title_ar?: string;
  client_name?: string;
  status?: string;
  origin_en?: string;
  origin_ar?: string;
  destination_en?: string;
  destination_ar?: string;
  cargo_weight_kg?: number;
  quoted_amount_cents?: number;
  volume?: string;
  notes?: string;
  created_at?: string;
  epod_verified?: boolean;
  vouchers_count?: number;
  proof_bundle?: Record<string, unknown> | null;
  official_vouchers?: Record<string, unknown>[];
  detail?: string;
}

export function TenantClientPortalView({
  tenant,
  trucks,
  supportPhone,
}: TenantClientPortalViewProps) {
  const { t, formatMoney } = useTrucker();
  const [activeTab, setActiveTab] = useState<ClientTab>('REQUEST');

  // Client Request Form state
  const [clientName, setClientName] = useState('');
  const [clientCompany, setClientCompany] = useState('');
  const [clientPhone, setClientPhone] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [cargoDescription, setCargoDescription] = useState('');
  const [weightTons, setWeightTons] = useState('15');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  // Track & ePOD Verification state
  const [trackRef, setTrackRef] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackResult, setTrackResult] = useState<TrackLookupResult | null>(null);

  const primaryColor = tenant.branding?.primary_color || '#d97706';
  const accentColor = tenant.branding?.accent_color || '#10b981';

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSubmittedRef(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/v2/tenant-portal/client-request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Tenant-Slug': tenant.slug,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          tenant_slug: tenant.slug,
          client_name: clientName,
          client_company: clientCompany || clientName,
          client_phone: clientPhone,
          client_email: clientEmail,
          origin,
          destination,
          cargo_description: cargoDescription,
          weight_tons: weightTons,
          notes,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(
          data?.detail || t('Could not submit request. Please check your details.', 'تعذر إرسال الطلب. يرجى مراجعة البيانات.')
        );
        return;
      }
      setSubmittedRef(data.reference_code);
      setTrackRef(data.reference_code);
      setClientName('');
      setClientCompany('');
      setClientPhone('');
      setClientEmail('');
      setOrigin('');
      setDestination('');
      setCargoDescription('');
      setNotes('');
    } catch {
      setSubmitError(t('Connection error while sending request.', 'حدث خطأ في الاتصال أثناء إرسال الطلب.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = trackRef.trim();
    if (!cleaned) return;
    setTrackingLoading(true);
    setTrackResult(null);
    try {
      const res = await fetch(
        `/api/v2/tenant-portal/track?slug=${encodeURIComponent(tenant.slug)}&ref=${encodeURIComponent(cleaned)}`,
        {
          headers: {
            'X-Tenant-Slug': tenant.slug,
          },
        }
      );
      const data = (await res.json()) as TrackLookupResult;
      setTrackResult(data);
    } catch {
      setTrackResult({
        found: false,
        detail: t('Unable to query tracking status right now.', 'تعذر الاستعلام عن حالة التتبع حالياً.'),
      });
    } finally {
      setTrackingLoading(false);
    }
  };

  const tabs: { id: ClientTab; icon: typeof ClipboardList; en: string; ar: string }[] = [
    { id: 'REQUEST', icon: Send, en: 'Submit Shipment Request', ar: 'طلب شحن / خدمة' },
    { id: 'TRACK', icon: FileCheck2, en: 'Track & Verify سند / ePOD', ar: 'التتبع والتحقق من السند' },
    { id: 'QUOTES', icon: Receipt, en: 'Quotes, Rates & Invoices', ar: 'عروض الأسعار والفواتير' },
  ];

  return (
    <TenantStandaloneShell tenant={tenant} activeNav="client-portal" supportPhone={supportPhone}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8">
        {/* Client Portal Hero */}
        <section
          className="lightable-card rounded-3xl p-6 sm:p-8 border space-y-4"
          style={{ borderColor: `${primaryColor}45` }}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-bold uppercase tracking-wide" style={{ color: primaryColor }}>
                {t('Dedicated Client & Partner Portal', 'بوابة العملاء والشركاء المخصصة')}
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold">
                {t(tenant.name_en, tenant.name_ar)}
              </h1>
              <p className="text-xs sm:text-sm theme-muted max-w-2xl">
                {t(
                  'Submit direct freight & service requests, track active shipments, inspect quotes/invoices, and verify official سند / ePOD delivery proofs directly with our operations team.',
                  'أرسل طلبات الشحن والخدمات مباشرة، وتابع شحناتك الحية، واطلع على عروض الأسعار والفواتير، وتحقق من سندات الاستلام والتسليم الإلكترونية (ePOD) مباشرة مع فريق العمليات لدينا.'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isTenantKybApproved(tenant) ? (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{t('Approved', 'معتمد رسمياً')}</span>
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                >
                  <span>{t('Pending Verification', 'قيد المراجعة والتوثيق')}</span>
                </span>
              )}
              {supportPhone && (
                <a
                  href={`https://wa.me/${supportPhone.replace(/[^\d]/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/35 hover:bg-emerald-500/25 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span dir="ltr">{supportPhone}</span>
                </a>
              )}
            </div>
          </div>

          {/* Portal Tabs */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-3 px-4 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors border ${
                    active
                      ? 'text-slate-950 border-transparent'
                      : 'theme-surface theme-muted hover:text-[var(--text-primary)]'
                  }`}
                  style={active ? { backgroundColor: primaryColor } : undefined}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{t(tab.en, tab.ar)}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Tab 1: Submit Service / Shipment Request */}
        {activeTab === 'REQUEST' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSubmitRequest}
              className="lg:col-span-8 lightable-card rounded-3xl p-6 sm:p-8 space-y-5"
            >
              <div className="space-y-1">
                <h2 className="text-lg font-extrabold flex items-center gap-2">
                  <Package className="w-5 h-5" style={{ color: primaryColor }} />
                  <span>{t('New Service / Shipment Request', 'طلب شحن أو خدمة نقل جديدة')}</span>
                </h2>
                <p className="text-xs theme-muted">
                  {t(
                    'Your request is recorded directly inside this company’s isolated operations database.',
                    'يتم حفظ طلبك مباشرة داخل قاعدة بيانات العمليات المعزولة لهذه المؤسسة فقط.'
                  )}
                </p>
              </div>

              {submittedRef && (
                <div className="p-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-xs space-y-1.5">
                  <div className="font-extrabold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      {t('Request Submitted Successfully!', 'تم استلام طلب الشحن بنجاح!')}
                    </span>
                  </div>
                  <div className="font-mono text-sm font-bold text-[var(--text-primary)]" dir="ltr">
                    {t('Reference Code:', 'رقم المرجع:')} {submittedRef}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('TRACK')}
                    className="underline font-bold text-amber-400 cursor-pointer"
                  >
                    {t('Track this request now →', 'تتبع هذا الطلب الآن ←')}
                  </button>
                </div>
              )}

              {submitError && (
                <div className="p-3.5 rounded-xl bg-rose-500/15 text-rose-700 dark:text-rose-400 text-xs font-bold">
                  {submitError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Your Name *', 'الاسم الكامل *')}
                  </label>
                  <input
                    required
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder={t('e.g. Abdullah Al-Mansoor', 'مثال: عبدالله المنصور')}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Company / Organization', 'اسم الشركة / الجهة')}
                  </label>
                  <input
                    value={clientCompany}
                    onChange={(e) => setClientCompany(e.target.value)}
                    placeholder={t('Optional', 'اختياري')}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('WhatsApp / Phone *', 'رقم الهاتف / واتساب *')}
                  </label>
                  <input
                    required
                    value={clientPhone}
                    onChange={(e) => setClientPhone(e.target.value)}
                    placeholder="+967 77x xxx xxx"
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Email (Optional)', 'البريد الإلكتروني (اختياري)')}
                  </label>
                  <input
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="client@company.ye"
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Origin City / Port *', 'مدينة / ميناء التحميل *')}
                  </label>
                  <input
                    required
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                    placeholder={t('e.g. Aden Port / Sanaa', 'مثال: ميناء عدن / صنعاء')}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Destination City / Hub *', 'مدينة / وجهة التفريغ *')}
                  </label>
                  <input
                    required
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder={t('e.g. Taiz / Marib / Riyadh', 'مثال: تعز / مأرب / الرياض')}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Cargo Description *', 'وصف البضاعة *')}
                  </label>
                  <input
                    required
                    value={cargoDescription}
                    onChange={(e) => setCargoDescription(e.target.value)}
                    placeholder={t('e.g. Building materials, food pallets', 'مثال: مواد بناء، طرود غذائية')}
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold block">
                    {t('Estimated Weight (Metric Tons)', 'الوزن التقديري (طن)')}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={weightTons}
                    onChange={(e) => setWeightTons(e.target.value)}
                    dir="ltr"
                    className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold block">
                  {t('Additional Notes / Special Handling', 'ملاحظات إضافية أو متطلبات خاصة')}
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('Preferred loading date, customs needs, or truck type...', 'تاريخ التحميل المفضل، متطلبات جمركية، أو نوع الشاحنة...')}
                  className="theme-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto px-6 py-3 rounded-xl text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-opacity hover:opacity-90"
                style={{ backgroundColor: primaryColor }}
              >
                <Send className="w-4 h-4" />
                <span>
                  {submitting
                    ? t('Submitting Request...', 'جاري إرسال الطلب...')
                    : t('Submit Direct Request', 'إرسال الطلب مباشرة')}
                </span>
              </button>
            </form>

            {/* Right Sidebar: Fleet Availability Snapshot */}
            <aside className="lg:col-span-4 space-y-4">
              <div className="lightable-card rounded-3xl p-6 space-y-4">
                <h3 className="font-extrabold text-sm flex items-center gap-2">
                  <Truck className="w-4 h-4" style={{ color: primaryColor }} />
                  <span>{t('Available Fleet Units', 'الشاحنات المتاحة لدى المؤسسة')}</span>
                </h3>
                {trucks.length === 0 ? (
                  <p className="text-xs theme-muted">
                    {t(
                      'Submit your shipment details and our dispatch team will assign the optimal unit.',
                      'أرسل تفاصيل شحنتك وسيقوم فريق التشغيل بتخصيص الشاحنة المناسبة.'
                    )}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {trucks.slice(0, 4).map((tr) => (
                      <div
                        key={tr.id}
                        className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold" style={{ color: primaryColor }} dir="ltr">
                            {tr.plate}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500">
                            {tr.status}
                          </span>
                        </div>
                        <div className="font-bold">{tr.model}</div>
                        <div className="theme-muted">
                          {tr.type} · {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons', 'طن')}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </section>
        )}

        {/* Tab 2: Track Shipment & Verify سند / ePOD */}
        {activeTab === 'TRACK' && (
          <section className="lightable-card rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold flex items-center gap-2">
                <FileCheck2 className="w-5 h-5" style={{ color: primaryColor }} />
                <span>{t('Track Shipment & Verify سند / ePOD Proof', 'تتبع الشحنات والتحقق من سند الاستلام (ePOD)')}</span>
              </h2>
              <p className="text-xs theme-muted">
                {t(
                  'Enter your shipment reference, client request reference (REQ-...), or official سند voucher code.',
                  'أدخل رقم مرجع الشحنة أو رقم الطلب (REQ-...) أو رمز السند الرسمي للتحقق من الحالة وإثبات التسليم.'
                )}
              </p>
            </div>

            <form onSubmit={handleTrackLookup} className="flex flex-col sm:flex-row gap-3">
              <input
                required
                value={trackRef}
                onChange={(e) => setTrackRef(e.target.value)}
                placeholder="REQ-... / TRK-..."
                dir="ltr"
                className="theme-input flex-1 rounded-xl px-4 py-3 font-mono text-sm"
              />
              <button
                type="submit"
                disabled={trackingLoading}
                className="px-6 py-3 rounded-xl text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                <Search className="w-4 h-4" />
                <span>{trackingLoading ? t('Searching...', 'جاري البحث...') : t('Verify & Track', 'تحقق وتتبع')}</span>
              </button>
            </form>

            {trackResult && (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 text-xs">
                {!trackResult.found ? (
                  <div className="text-rose-600 dark:text-rose-400 font-bold">
                    {trackResult.detail ||
                      t('No record found matching this reference.', 'لم يتم العثور على سجل مطابق لهذا المرجع.')}
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-mono text-sm font-extrabold" style={{ color: primaryColor }} dir="ltr">
                          {trackResult.reference_code}
                        </div>
                        <div className="font-bold text-base mt-0.5">
                          {trackResult.kind === 'CLIENT_REQUEST'
                            ? `${t('Client Request', 'طلب عميل')} — ${trackResult.client_name || ''}`
                            : t(trackResult.title_en || '', trackResult.title_ar || trackResult.title_en || '')}
                        </div>
                      </div>
                      <span className="px-3 py-1 rounded-full font-mono font-bold bg-emerald-500/15 text-emerald-500">
                        {trackResult.status}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-1">
                        <div className="theme-muted flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>{t('Corridor / Notes', 'المسار / التفاصيل')}</span>
                        </div>
                        <div className="font-semibold">
                          {trackResult.notes ||
                            `${t(trackResult.origin_en || '', trackResult.origin_ar || '')}${
                              trackResult.destination_en ? ` → ${t(trackResult.destination_en, trackResult.destination_ar || '')}` : ''
                            }`}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-1">
                        <div className="theme-muted">{t('Weight / Volume', 'الوزن / الحمولة')}</div>
                        <div className="font-mono font-bold" dir="ltr">
                          {trackResult.volume ||
                            `${((trackResult.cargo_weight_kg || 0) / 1000).toFixed(1)} MT`}
                        </div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-subtle)] p-3 space-y-1">
                        <div className="theme-muted">{t('سند / ePOD Verification', 'التحقق من السند / ePOD')}</div>
                        <div className="font-bold text-emerald-500 flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {trackResult.epod_verified
                              ? t('ePOD Cryptographic Proof Verified', 'تم التحقق من السند الإلكتروني ePOD')
                              : t('Registered in Tenant Isolated DB', 'مسجل وموثق في قاعدة المؤسسة')}
                          </span>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* Tab 3: Quotes & Invoices */}
        {activeTab === 'QUOTES' && (
          <section className="lightable-card rounded-3xl p-6 sm:p-8 space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-extrabold flex items-center gap-2">
                <Receipt className="w-5 h-5" style={{ color: primaryColor }} />
                <span>{t('Service Rates, Quotes & Invoices', 'عروض الأسعار والتسعير والفواتير')}</span>
              </h2>
              <p className="text-xs theme-muted">
                {t(
                  'Standard indicative fleet tariffs for this organization. Final quotes and digital invoices are issued upon shipment request confirmation.',
                  'التعرفة الاسترشادية لأسطول المؤسسة. يتم إصدار عروض الأسعار النهائية والفواتير الرقمية فور تأكيد طلب الشحن.'
                )}
              </p>
            </div>

            {trucks.length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] p-6 text-xs theme-muted">
                {t(
                  'Contact our operations desk or submit a shipment request to receive a tailored quotation and proforma invoice.',
                  'تواصل مع مكتب التشغيل أو أرسل طلب شحن للحصول على عرض سعر مخصص وفاتورة مبدئية.'
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {trucks.map((tr) => (
                  <div
                    key={tr.id}
                    className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="font-mono text-xs font-bold" style={{ color: primaryColor }} dir="ltr">
                        {tr.plate} · {tr.type}
                      </div>
                      <div className="font-extrabold text-sm">{tr.model}</div>
                      <div className="text-xs theme-muted">
                        {((tr.payloadKg || 28000) / 1000).toFixed(1)} {t('Tons capacity', 'طن حمولة')}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="font-mono font-extrabold text-base text-amber-500" dir="ltr">
                        {formatMoney(tr.rate || 45000)}
                      </div>
                      <div className="text-[11px] theme-muted">
                        {t('Daily / Charter Base', 'التسعيرة اليومية الاسترشادية')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </TenantStandaloneShell>
  );
}

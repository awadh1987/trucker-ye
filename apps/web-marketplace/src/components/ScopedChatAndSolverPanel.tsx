'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  FileText,
  Hash,
  Lock,
  MessageSquare,
  Paperclip,
  Receipt,
  ShieldCheck,
} from 'lucide-react';
import { evaluateSolverConstraints } from '../lib/solverConstraints';

export interface ScopedChatAndSolverPanelProps {
  locale: 'ar' | 'en';
  tenantSlug: string;
}

interface ScopedThreadSample {
  code: string;
  channelType: 'SHIPMENT' | 'TENDER' | 'PO' | 'CUSTOMS';
  entityRef: string;
  titleEn: string;
  titleAr: string;
  cardKind: 'QUOTE_CARD' | 'PO_CARD';
  amountCents: number;
  currency: string;
  auditShaShort: string;
  attachmentName: string;
}

const SAMPLE_SCOPED_THREADS: ScopedThreadSample[] = [
  {
    code: 'THR-PO-9041A2',
    channelType: 'PO',
    entityRef: 'PO-UNGM-2026-441',
    titleEn: 'Aden Port → Sanaa Cold-Chain PO Thread',
    titleAr: 'سلسلة أمر الشراء — قافلة التبريد عدن ← صنعاء',
    cardKind: 'PO_CARD',
    amountCents: 260_000_00,
    currency: 'USD',
    auditShaShort: 'sha256:9f4c2a8b1e7d',
    attachmentName: 'UNGM_PO_2026_441_Signed.pdf',
  },
  {
    code: 'THR-TENDER-71B8C0',
    channelType: 'TENDER',
    entityRef: 'UN-TND-2026-SEAL1',
    titleEn: 'Sealed Bid Clarification & Quote Card',
    titleAr: 'استفسارات العطاء المختوم وبطاقة السعر',
    cardKind: 'QUOTE_CARD',
    amountCents: 52_000_00,
    currency: 'USD',
    auditShaShort: 'sha256:4a1e8f30c29b',
    attachmentName: 'Customs_Exemption_3004_90.pdf',
  },
];

export function ScopedChatAndSolverPanel({
  locale,
  tenantSlug,
}: ScopedChatAndSolverPanelProps) {
  const isAr = locale === 'ar';
  const t = (en: string, ar: string) => (isAr ? ar : en);

  const [selectedThreadCode, setSelectedThreadCode] = useState(SAMPLE_SCOPED_THREADS[0].code);
  const [grossFreightUsd, setGrossFreightUsd] = useState('10000');
  const [fuelAdvanceUsd, setFuelAdvanceUsd] = useState('4500');
  const [sourceGl, setSourceGl] = useState('1010');
  const [hsCode, setHsCode] = useState('3004.90');
  const [exemptionExpired, setExemptionExpired] = useState(false);

  const activeThread =
    SAMPLE_SCOPED_THREADS.find((th) => th.code === selectedThreadCode) || SAMPLE_SCOPED_THREADS[0];

  const evalResult = useMemo(
    () =>
      evaluateSolverConstraints({
        grossFreightCents: Math.round((Number(grossFreightUsd) || 0) * 100),
        requestedFuelAdvanceCents: Math.round((Number(fuelAdvanceUsd) || 0) * 100),
        sourceGlAccount: sourceGl,
        hsCode,
        exemptionHsCodes: ['3004.90', '1001.99'],
        exemptionExpired,
      }),
    [grossFreightUsd, fuelAdvanceUsd, sourceGl, hsCode, exemptionExpired]
  );

  const fmtUsd = (cents: number) => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="grid grid-cols-1 xl:grid-cols-12 gap-5"
    >
      {/* Left: Tenant-Scoped Threads, Attachments & Immutable Quote/PO Cards */}
      <div className="xl:col-span-7 theme-card rounded-2xl border border-amber-500/25 bg-slate-950/95 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-amber-400" />
              {t('Tenant-Scoped Threads & Quote / PO Cards', 'محادثات معزولة للمستأجر وبطاقات العروض وأوامر الشراء')}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {t(
                `Workspace: ${tenantSlug} · enforce_tenant_scope active · Immutable SHA-256 audit references`,
                `مساحة العمل: ${tenantSlug} · عزل صارم للمستأجر · مراجع تدقيق SHA-256 غير قابلة للتعديل`
              )}
            </p>
          </div>
          <span className="rounded-lg border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1 text-[10px] font-bold text-emerald-300 inline-flex items-center gap-1">
            <Lock className="w-3 h-3" />
            TENANT SCOPED
          </span>
        </div>

        {/* Thread Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {SAMPLE_SCOPED_THREADS.map((th) => {
            const selected = th.code === activeThread.code;
            return (
              <button
                key={th.code}
                type="button"
                onClick={() => setSelectedThreadCode(th.code)}
                className={`text-start rounded-xl border p-3 transition-colors cursor-pointer ${
                  selected
                    ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                    : 'border-slate-800 bg-slate-900/90 text-slate-300 hover:border-amber-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                  <span className="text-amber-400 font-bold inline-flex items-center gap-1">
                    <Hash className="w-3 h-3" />
                    {th.code}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">{th.channelType}</span>
                </div>
                <div className="text-xs font-extrabold mt-1">{t(th.titleEn, th.titleAr)}</div>
                <div className="text-[11px] font-mono text-slate-400 mt-0.5">{th.entityRef}</div>
              </button>
            );
          })}
        </div>

        {/* Active Quote / PO Card with SHA-256 Audit Ref & Attachment */}
        <div className="rounded-2xl border border-amber-500/35 bg-slate-900/95 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-black text-slate-950">
              <Receipt className="w-3.5 h-3.5" />
              {activeThread.cardKind === 'PO_CARD'
                ? t('PO CARD (LOCKED)', 'بطاقة أمر شراء (PO)')
                : t('QUOTE CARD', 'بطاقة عرض سعر')}
            </span>
            <span className="font-mono text-[10px] text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 rounded-lg px-2 py-0.5">
              {activeThread.auditShaShort}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-200">{activeThread.entityRef}</div>
              <div className="text-[11px] text-slate-400">{t(activeThread.titleEn, activeThread.titleAr)}</div>
            </div>
            <div className="font-mono text-base font-black text-amber-400">
              {fmtUsd(activeThread.amountCents)} <span className="text-xs text-slate-400">{activeThread.currency}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300">
              <Paperclip className="w-3.5 h-3.5 text-amber-400" />
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              <span className="font-mono">{activeThread.attachmentName}</span>
            </div>
            <span className="text-[10px] font-bold text-amber-300 inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {t('Maker-Checker Verified Audit Trail', 'سجل تدقيق معتمد بصانع-مدقق')}
            </span>
          </div>
        </div>
      </div>

      {/* Right: Deterministic AI Logistics & Escrow Constraint Solver */}
      <div className="xl:col-span-5 theme-card rounded-2xl border border-amber-500/25 bg-slate-950/95 p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-amber-300 flex items-center gap-2">
            <Bot className="w-4 h-4 text-amber-400" />
            {t('AI Logistics & Escrow Constraint Solver', 'محلل القيود اللوجستية والضمان المالي بالذكاء الاصطناعي')}
          </h3>
          <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
            MAKER-CHECKER ONLY
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400 font-semibold">{t('Gross Freight ($)', 'قيمة الشحن ($)')}</span>
            <input
              type="number"
              min="0"
              value={grossFreightUsd}
              onChange={(e) => setGrossFreightUsd(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 font-semibold">{t('Fuel Advance ($)', 'سلفة الوقود ($)')}</span>
            <input
              type="number"
              min="0"
              value={fuelAdvanceUsd}
              onChange={(e) => setFuelAdvanceUsd(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 font-semibold">{t('Source GL Account', 'حساب الأستاذ المصدر')}</span>
            <select
              value={sourceGl}
              onChange={(e) => setSourceGl(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-amber-200 focus:border-amber-500 focus:outline-none"
            >
              <option value="1000">1000 — Operating Cash</option>
              <option value="1010">1010 — Escrow Trust Cash</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400 font-semibold">{t('HS Code', 'الرمز الجمركي (HS)')}</span>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={hsCode}
                onChange={(e) => setHsCode(e.target.value)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setExemptionExpired((v) => !v)}
                className={`rounded-xl border px-2 py-1 text-[10px] font-extrabold cursor-pointer ${
                  exemptionExpired
                    ? 'border-rose-500/40 bg-rose-950/50 text-rose-300'
                    : 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                }`}
              >
                {exemptionExpired ? t('EXP', 'منتهي') : t('OK', 'ساري')}
              </button>
            </div>
          </label>
        </div>

        {/* Live Constraint Check Results */}
        <div className="space-y-2 pt-2 border-t border-slate-800 text-xs">
          <div className="flex items-center justify-between rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2">
            <span className="text-slate-300 font-semibold">{t('1010 Escrow Segregation', 'عزل أمانة الضمان 1010')}</span>
            <span className={evalResult.escrow1010Blocked ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
              {evalResult.escrow1010Blocked ? t('BLOCKED → DRAFT', 'محظور ← مسودة') : t('PASS', 'سليم')}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2">
            <span className="text-slate-300 font-semibold">
              {t(`40% Fuel Cap (Max ${fmtUsd(evalResult.fuelAdvanceCappedCents)})`, `سقف سلفة الوقود 40% (الحد ${fmtUsd(evalResult.fuelAdvanceCappedCents)})`)}
            </span>
            <span className={evalResult.fuelAdvanceExceeded ? 'text-amber-400 font-bold' : 'text-emerald-400 font-bold'}>
              {evalResult.fuelAdvanceExceeded ? t('CAPPED → DRAFT', 'مقيد ← مسودة') : t('PASS', 'سليم')}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2">
            <span className="text-slate-300 font-semibold">{t('HS / Exemption Validity', 'صلاحية الإعفاء ورمز HS')}</span>
            <span className={evalResult.hsExemptionValid ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
              {evalResult.hsExemptionValid ? t('VALID', 'صالح') : t('FLAGGED', 'تنبيه')}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-amber-950/25 p-3 text-[11px] text-amber-200 flex items-start gap-2">
          {evalResult.violations.length > 0 ? (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          )}
          <span>
            {evalResult.violations.length > 0
              ? t(
                  `${evalResult.violations.length} guardrail(s) triggered (${evalResult.violations.join(', ')}). All ProposedAction drafts require two-person Maker-Checker approval.`,
                  `تم تفعيل ${evalResult.violations.length} ضوابط رقابية. جميع مسودات الإجراءات المقترحة تتطلب موافقة صانع-مدقق.`
                )
              : t(
                  'All logistics & escrow invariants satisfied. Any proposed action still queues for Maker-Checker approval.',
                  'جميع ضوابط التشغيل والضمان مستوفاة. أي إجراء مقترح يمر عبر بوابة صانع-مدقق.'
                )}
          </span>
        </div>
      </div>
    </section>
  );
}

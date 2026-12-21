'use client';

/**
 * Trucker OS (trucker-ye.online) — Wave 4 Live Gateway Payout Dispatch Modal
 *
 * Obsidian + Amber/Gold themed (dark-only surface).
 * Enforces server-side 40% Fuel-Advance Cap and 1010 Escrow Trust Cash source restrictions.
 */

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Send, X } from 'lucide-react';
import { resolveWorkspaceActionCapabilities } from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { ObsidianSelect } from './ObsidianSelect';
import type { TreasuryVaultItem } from './TreasuryVaultAndGatewayDrawer';

interface GatewayPayoutModalProps {
  open: boolean;
  bankAccount: TreasuryVaultItem | null;
  onClose: () => void;
  onDispatched?: () => void;
}

export function GatewayPayoutModal({
  open,
  bankAccount,
  onClose,
  onDispatched,
}: GatewayPayoutModalProps) {
  const { t, isAr, formatMoney, authFetch, user } = useTrucker();
  const userAccess = resolveWorkspaceActionCapabilities(
    user?.tenant_type,
    user?.role,
    user?.active_role
  );
  const [sourceType, setSourceType] = useState<'ESCROW_SETTLEMENT' | 'FUEL_ADVANCE' | 'QUICKPAY' | 'AP_BILL'>('AP_BILL');
  const [sourceId, setSourceId] = useState('SHP-2026-001');
  const [beneficiaryName, setBeneficiaryName] = useState('');
  const [beneficiaryAccount, setBeneficiaryAccount] = useState('');
  const [amountUsd, setAmountUsd] = useState('500.00');
  const [grossFreightUsd, setGrossFreightUsd] = useState('1500.00');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  if (!open || !bankAccount) return null;

  const amountCents = Math.max(0, Math.round((Number(amountUsd) || 0) * 100));
  const grossCents = Math.max(0, Math.round((Number(grossFreightUsd) || 0) * 100));
  const maxFuelCents = Math.floor((grossCents * 4000) / 10000);
  const fuelCapExceeded = sourceType === 'FUEL_ADVANCE' && amountCents > maxFuelCents;
  const estFeeCents = Math.floor((amountCents * (bankAccount.transfer_fee_bps || 0)) / 10000);

  const handleDispatch = async () => {
    if (!userAccess.canDispatchTreasuryPayouts) {
      setResult({
        kind: 'err',
        text: t(
          'Maker-Checker governance: Payout dispatch requires Checker or Admin role.',
          'حوكمة صانع-مدقق: تنفيذ أوامر الصرف يتطلب صلاحية مدقق أو مدير.'
        ),
      });
      return;
    }
    if (!beneficiaryName.trim() || !beneficiaryAccount.trim() || amountCents <= 0 || fuelCapExceeded) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await authFetch('/v2/accounting/payment-gateways/dispatches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bank_account_id: bankAccount.id,
          source_type: sourceType,
          source_id: sourceId.trim() || 'MANUAL',
          beneficiary_name: beneficiaryName.trim(),
          beneficiary_account: beneficiaryAccount.trim(),
          amount_cents: amountCents,
          gross_freight_cents: sourceType === 'FUEL_ADVANCE' ? grossCents : null,
          currency_code: bankAccount.currency_code || 'USD',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setResult({ kind: 'err', text: data.detail || t('Payout dispatch failed.', 'فشل إرسال أمر الصرف.') });
      } else {
        setResult({
          kind: 'ok',
          text: t(
            `Dispatched ${data.dispatch_number} (${data.status}) · Ref: ${data.external_reference_id || '—'}`,
            `تم تنفيذ أمر الصرف ${data.dispatch_number} (${data.status}) · المرجع: ${data.external_reference_id || '—'}`
          ),
        });
        onDispatched?.();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="theme-card w-full max-w-lg rounded-2xl border border-amber-500/30 bg-[#0F172A] p-5 shadow-2xl space-y-4 text-xs">
        <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <Send className="w-4 h-4 text-amber-400" />
              {t('Dispatch Live Payout', 'تنفيذ أمر صرف مباشر')} — {bankAccount.account_name}
            </h3>
            <p className="text-[11px] theme-muted">
              {bankAccount.bank_name} · {bankAccount.provider_code || 'MANUAL'} · GL {bankAccount.gl_account_code}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-white/10 p-1 theme-muted hover:text-amber-300 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Payout Purpose', 'نوع الصرف')}</label>
            <ObsidianSelect
              value={sourceType}
              onChange={(val) => setSourceType(val as typeof sourceType)}
              locale={isAr ? 'ar' : 'en'}
              options={[
                { value: 'AP_BILL', label: t('AP_BILL (Carrier/Vendor Bill)', 'فاتورة مورد / ناقل (AP_BILL)') },
                { value: 'ESCROW_SETTLEMENT', label: t('ESCROW_SETTLEMENT (GL 1010)', 'تسوية ضمان مالي (GL 1010)') },
                ...(userAccess.canUseFuelAdvancePayouts
                  ? [
                      { value: 'QUICKPAY', label: t('QUICKPAY (Carrier Accelerated)', 'سداد سريع للناقل (QUICKPAY)') },
                      { value: 'FUEL_ADVANCE', label: t('FUEL_ADVANCE (40% Cap Enforced)', 'سلفة وقود (بحد أقصى 40%)') },
                    ]
                  : []),
              ]}
            />
          </div>
          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Reference ID', 'المرجع')}</label>
            <input value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="theme-input rounded-xl px-3 py-2 text-xs w-full font-mono" />
          </div>
          <input value={beneficiaryName} onChange={(e) => setBeneficiaryName(e.target.value)} placeholder={t('Beneficiary Name', 'اسم المستفيد')} className="theme-input rounded-xl px-3 py-2 text-xs" />
          <input value={beneficiaryAccount} onChange={(e) => setBeneficiaryAccount(e.target.value)} placeholder={t('Wallet Phone / IBAN', 'رقم المحفظة / الآيبان')} className="theme-input rounded-xl px-3 py-2 text-xs font-mono" />
          <div>
            <label className="block text-[11px] theme-muted mb-1">{t('Payout Amount (USD)', 'مبلغ الصرف (دولار)')}</label>
            <input value={amountUsd} onChange={(e) => setAmountUsd(e.target.value)} className="theme-input rounded-xl px-3 py-2 text-xs w-full font-mono" />
          </div>
          {sourceType === 'FUEL_ADVANCE' && (
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Gross Freight (USD · 40% Cap)', 'إجمالي الشحن (سقف 40%)')}</label>
              <input value={grossFreightUsd} onChange={(e) => setGrossFreightUsd(e.target.value)} className="theme-input rounded-xl px-3 py-2 text-xs w-full font-mono" />
            </div>
          )}
        </div>

        {fuelCapExceeded && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 p-2.5 text-rose-300 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              {t(
                `Exceeds 40% fuel-advance cap (max ${formatMoney(maxFuelCents)} on ${formatMoney(grossCents)} gross).`,
                `يتجاوز سقف سلفة الوقود 40% (الحد الأقصى ${formatMoney(maxFuelCents)}).`
              )}
            </span>
          </div>
        )}

        <div className="rounded-xl border border-white/10 bg-slate-950/60 p-3 flex items-center justify-between">
          <span className="theme-muted">{t('Estimated Gateway Fee', 'رسوم التحويل التقديرية')}</span>
          <span className="font-mono font-bold text-amber-300">{formatMoney(estFeeCents)}</span>
        </div>

        {result && (
          <div
            className={`rounded-xl border p-2.5 font-semibold flex items-center gap-2 ${
              result.kind === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            {result.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{result.text}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
          <button type="button" onClick={onClose} className="rounded-xl border border-white/15 bg-slate-950/60 px-3 py-1.5 font-bold theme-muted cursor-pointer">
            {t('Cancel', 'إلغاء')}
          </button>
          <button
            type="button"
            disabled={
              !userAccess.canDispatchTreasuryPayouts ||
              busy ||
              fuelCapExceeded ||
              amountCents <= 0 ||
              !beneficiaryName.trim() ||
              !beneficiaryAccount.trim()
            }
            onClick={() => void handleDispatch()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-1.5 font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            {userAccess.canDispatchTreasuryPayouts
              ? t('Execute Payout', 'تنفيذ الصرف')
              : t('Checker / Admin Required', 'يتطلب مدقق / مدير')}
          </button>
        </div>
      </div>
    </div>
  );
}

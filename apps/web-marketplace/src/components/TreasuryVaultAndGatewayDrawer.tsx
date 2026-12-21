'use client';

/**
 * Trucker OS (trucker-ye.online) — Wave 4 Treasury Vault/Bank/E-Wallet & Payment Gateway Drawer
 *
 * Obsidian + Amber/Gold themed (dark-only surface):
 * - Vault / Bank / E-Wallet CRUD (Kuraimi, Qutaibi, Jawali, Flosak, Jeeb, OneCash, Bank Wire, Cash Vault)
 * - Default receipt/disbursement routing flags + SoD-compliant opening balance draft
 * - API Gateway configuration with write-only AES-256-GCM secrets (never renders plaintext secrets)
 * - Strictly gates PLATFORM / 1010 Escrow Trust Cash options to SUPER_ADMIN
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Landmark,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Vault,
  X,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { resolveWorkspaceActionCapabilities } from '@trucker-os/shared-contracts';

export interface TreasuryVaultItem {
  id: string;
  bank_name: string;
  account_name: string;
  iban_masked: string;
  swift_code?: string | null;
  gl_account_code: string;
  currency_code: string;
  is_escrow_trust: boolean;
  is_active?: boolean;
  account_type?: string;
  provider_code?: string;
  party_scope?: string;
  account_holder_name?: string;
  wallet_phone_or_number?: string | null;
  branch_or_agent?: string | null;
  transfer_fee_bps?: number;
  daily_limit_cents?: number;
  is_default_receipt?: boolean;
  is_default_disbursement?: boolean;
}

export interface PaymentGatewayItem {
  id: string;
  party_scope: string;
  bank_account_id: string | null;
  provider: string;
  display_name_en: string;
  display_name_ar: string;
  merchant_id: string;
  endpoint_url: string;
  has_api_secret: boolean;
  api_secret_masked: string | null;
  has_webhook_secret: boolean;
  sandbox_mode: boolean;
  is_escrow_gateway: boolean;
  is_active: boolean;
}

interface TreasuryVaultAndGatewayDrawerProps {
  open: boolean;
  initialTab?: 'VAULT' | 'GATEWAY';
  editingVault?: TreasuryVaultItem | null;
  onClose: () => void;
  onSaved?: () => void;
}

const WALLET_PROVIDERS = [
  { code: 'KURAIMI', label: 'Al-Kuraimi Islamic Bank (الكريمي)' },
  { code: 'QUTAIBI', label: 'Al-Qutaibi Islamic Bank (القطيبي)' },
  { code: 'JAWALI', label: 'Jawali Wallet (جوالي)' },
  { code: 'FLOSAK', label: 'Flosak Wallet (فلوسك)' },
  { code: 'JEEB', label: 'Jeeb Wallet / CAC (جيب)' },
  { code: 'ONECASH', label: 'OneCash Wallet (ون كاش)' },
  { code: 'BANK_WIRE', label: 'GCC / Intl Bank Wire (حوالة بنكية)' },
  { code: 'CASH_VAULT', label: 'Physical Cash Vault (صندوق نقدي)' },
];

const GATEWAY_PROVIDERS = [
  { code: 'KURAIMI_API', label: 'Kuraimi Express API (الكريمي)' },
  { code: 'QUTAIBI_API', label: 'Qutaibi Bank API (القطيبي)' },
  { code: 'JAWALI_API', label: 'Jawali Wallet API (جوالي)' },
  { code: 'FLOSAK_API', label: 'Flosak API (فلوسك)' },
  { code: 'JEEB_API', label: 'Jeeb Wallet API (جيب)' },
  { code: 'ONECASH_API', label: 'OneCash API (ون كاش)' },
  { code: 'MADA_SADAD', label: 'GCC Mada / SADAD' },
  { code: 'STRIPE', label: 'Stripe Global Billing' },
  { code: 'CUSTOM_WEBHOOK', label: 'Custom HMAC Webhook' },
];

export function TreasuryVaultAndGatewayDrawer({
  open,
  initialTab = 'VAULT',
  editingVault = null,
  onClose,
  onSaved,
}: TreasuryVaultAndGatewayDrawerProps) {
  const { t, isAr, authFetch, user } = useTrucker();
  const role = (user?.role || '').toUpperCase();
  const userAccess = resolveWorkspaceActionCapabilities(
    user?.tenant_type,
    user?.role,
    user?.active_role
  );
  const isSuperAdmin = role === 'SUPER_ADMIN';
  const isTreasuryAdmin = isSuperAdmin || role === 'FINANCE_CONTROLLER' || userAccess.canDispatchTreasuryPayouts;

  const [tab, setTab] = useState<'VAULT' | 'GATEWAY'>(initialTab);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Vault / Bank / Wallet state
  const [accountType, setAccountType] = useState<'VAULT' | 'BANK' | 'WALLET'>('WALLET');
  const [providerCode, setProviderCode] = useState('KURAIMI');
  const [partyScope, setPartyScope] = useState<'PLATFORM' | 'TENANT' | 'SHIPPER' | 'CARRIER'>(
    role === 'SHIPPER_ADMIN' ? 'SHIPPER' : role === 'CARRIER_ADMIN' ? 'CARRIER' : 'TENANT'
  );
  const [bankName, setBankName] = useState('');
  const [accountName, setAccountName] = useState('');
  const [ibanMasked, setIbanMasked] = useState('');
  const [holderName, setHolderName] = useState('');
  const [walletPhone, setWalletPhone] = useState('');
  const [branchOrAgent, setBranchOrAgent] = useState('');
  const [currencyCode, setCurrencyCode] = useState('USD');
  const [isEscrowTrust, setIsEscrowTrust] = useState(false);
  const [feeBps, setFeeBps] = useState('0');
  const [dailyLimitUsd, setDailyLimitUsd] = useState('0');
  const [isDefaultReceipt, setIsDefaultReceipt] = useState(false);
  const [isDefaultDisbursement, setIsDefaultDisbursement] = useState(false);
  const [openingBalanceUsd, setOpeningBalanceUsd] = useState('0');
  const [openingDate, setOpeningDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Gateways list & form state
  const [gateways, setGateways] = useState<PaymentGatewayItem[]>([]);
  const [gwProvider, setGwProvider] = useState('KURAIMI_API');
  const [gwScope, setGwScope] = useState<'PLATFORM' | 'TENANT'>(isSuperAdmin ? 'PLATFORM' : 'TENANT');
  const [gwNameEn, setGwNameEn] = useState('Kuraimi Express Gateway');
  const [gwNameAr, setGwNameAr] = useState('بوابة بنك الكريمي إكسبرس');
  const [gwMerchantId, setGwMerchantId] = useState('');
  const [gwEndpointUrl, setGwEndpointUrl] = useState('');
  const [gwApiSecret, setGwApiSecret] = useState('');
  const [gwWebhookSecret, setGwWebhookSecret] = useState('');
  const [gwSandbox, setGwSandbox] = useState(true);
  const [gwEscrow, setGwEscrow] = useState(false);

  const loadGateways = useCallback(async () => {
    if (!isTreasuryAdmin) return;
    const res = await authFetch('/v2/accounting/payment-gateways');
    if (res.ok) {
      const d = await res.json();
      setGateways(Array.isArray(d.items) ? d.items : []);
    }
  }, [authFetch, isTreasuryAdmin]);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setFeedback(null);
    if (editingVault) {
      setAccountType((editingVault.account_type as 'VAULT' | 'BANK' | 'WALLET') || 'BANK');
      setProviderCode(editingVault.provider_code || 'MANUAL');
      setBankName(editingVault.bank_name || '');
      setAccountName(editingVault.account_name || '');
      setIbanMasked(editingVault.iban_masked || '');
      setHolderName(editingVault.account_holder_name || '');
      setWalletPhone(editingVault.wallet_phone_or_number || '');
      setBranchOrAgent(editingVault.branch_or_agent || '');
      setIsEscrowTrust(Boolean(editingVault.is_escrow_trust));
      setFeeBps(String(editingVault.transfer_fee_bps || 0));
      setDailyLimitUsd(String(((editingVault.daily_limit_cents || 0) / 100).toFixed(2)));
      setIsDefaultReceipt(Boolean(editingVault.is_default_receipt));
      setIsDefaultDisbursement(Boolean(editingVault.is_default_disbursement));
    }
    void loadGateways();
  }, [open, initialTab, editingVault, loadGateways]);

  if (!open) return null;

  const handleSaveVault = async () => {
    if (!userAccess.canDispatchTreasuryPayouts) {
      setFeedback({
        kind: 'err',
        text: t(
          'Treasury vault mutations require Admin or Finance Checker role.',
          'تعديل خزائن وحسابات الخزينة يتطلب صلاحية مدير أو مدقق مالي.'
        ),
      });
      return;
    }
    if (!bankName.trim() || !accountName.trim() || !ibanMasked.trim()) {
      setFeedback({ kind: 'err', text: t('Bank/Provider name, Account name, and IBAN/Wallet number are required.', 'يرجى تعبئة اسم البنك/المحفظة واسم الحساب ورقم الحساب.') });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const isEdit = Boolean(editingVault?.id);
      const url = isEdit ? `/v2/accounting/bank/accounts/${editingVault!.id}` : '/v2/accounting/bank/accounts';
      const payload = isEdit
        ? {
            bank_name: bankName.trim(),
            account_name: accountName.trim(),
            iban_masked: ibanMasked.trim(),
            provider_code: providerCode,
            account_holder_name: holderName.trim(),
            wallet_phone_or_number: walletPhone.trim() || null,
            branch_or_agent: branchOrAgent.trim() || null,
            transfer_fee_bps: Math.max(0, Math.min(2500, Math.round(Number(feeBps) || 0))),
            daily_limit_cents: Math.max(0, Math.round((Number(dailyLimitUsd) || 0) * 100)),
            is_default_receipt: isDefaultReceipt,
            is_default_disbursement: isDefaultDisbursement,
          }
        : {
            gl_account_code: isSuperAdmin && isEscrowTrust ? '1010' : '1000',
            bank_name: bankName.trim(),
            account_name: accountName.trim(),
            iban_masked: ibanMasked.trim(),
            currency_code: currencyCode,
            is_escrow_trust: isSuperAdmin && isEscrowTrust,
            account_type: accountType,
            provider_code: providerCode,
            party_scope: partyScope,
            account_holder_name: holderName.trim(),
            wallet_phone_or_number: walletPhone.trim() || null,
            branch_or_agent: branchOrAgent.trim() || null,
            transfer_fee_bps: Math.max(0, Math.min(2500, Math.round(Number(feeBps) || 0))),
            daily_limit_cents: Math.max(0, Math.round((Number(dailyLimitUsd) || 0) * 100)),
            is_default_receipt: isDefaultReceipt,
            is_default_disbursement: isDefaultDisbursement,
            opening_balance_cents: Math.max(0, Math.round((Number(openingBalanceUsd) || 0) * 100)),
            opening_balance_date: Number(openingBalanceUsd) > 0 ? openingDate : null,
          };

      const res = await authFetch(url, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Failed to save treasury account.', 'تعذر حفظ الحساب.') });
      } else {
        setFeedback({
          kind: 'ok',
          text: data.opening_journal_entry_id
            ? t('Saved! Non-zero opening balance queued into PENDING_APPROVAL (SoD).', 'تم الحفظ وإدراج الرصيد الافتتاحي في قائمة الاعتماد (SoD).')
            : t('Treasury vault/bank/wallet saved successfully.', 'تم حفظ حساب الخزينة/المحفظة بنجاح.'),
        });
        onSaved?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveGateway = async () => {
    if (!gwMerchantId.trim()) {
      setFeedback({ kind: 'err', text: t('Merchant ID is required.', 'معرّف التاجر مطلوب.') });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/accounting/payment-gateways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          party_scope: isSuperAdmin ? gwScope : 'TENANT',
          provider: gwProvider,
          display_name_en: gwNameEn.trim(),
          display_name_ar: gwNameAr.trim(),
          merchant_id: gwMerchantId.trim(),
          endpoint_url: gwEndpointUrl.trim(),
          api_secret: gwApiSecret.trim() || null,
          webhook_secret: gwWebhookSecret.trim() || null,
          sandbox_mode: gwSandbox,
          is_escrow_gateway: isSuperAdmin && gwEscrow,
          is_active: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Failed to save payment gateway.', 'تعذر حفظ بوابة الدفع.') });
      } else {
        setGwApiSecret('');
        setGwWebhookSecret('');
        setFeedback({
          kind: 'ok',
          text: t(
            `Gateway ${data.provider} saved with AES-256-GCM encrypted secrets (${data.api_secret_masked || 'no secret'}).`,
            `تم حفظ البوابة ${data.provider} مع تشفير المفاتيح بـ AES-256-GCM.`
          ),
        });
        await loadGateways();
        onSaved?.();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/80 backdrop-blur-sm">
      <div className="theme-card w-full max-w-2xl h-full overflow-y-auto border-s border-amber-500/30 bg-[#0F172A] p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-[var(--text-primary)] flex items-center gap-2">
              <Landmark className="w-4 h-4 text-amber-400" />
              {t('Treasury Vaults, E-Wallets & Encrypted API Gateways', 'الخزائن والمحافظ الإلكترونية وبوابات الدفع المشفرة')}
            </h3>
            <p className="text-xs theme-muted mt-0.5">
              {t(
                'AES-256-GCM encrypted secrets (write-only), 1010 Escrow Trust segregation & SoD opening balances.',
                'تشفير المفاتيح بـ AES-256-GCM، فصل نقد الضمان 1010، والرقابة الثنائية للأرصدة الافتتاحية.'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-white/10 p-1.5 theme-muted hover:text-amber-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('VAULT')}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold cursor-pointer ${
              tab === 'VAULT' ? 'bg-amber-500 text-slate-950' : 'bg-slate-950/60 border border-white/10 theme-muted'
            }`}
          >
            <Vault className="w-3.5 h-3.5" />
            {editingVault ? t('Edit Vault / Wallet', 'تعديل الخزينة / المحفظة') : t('New Vault / Bank / Wallet', 'خزينة / بنك / محفظة جديدة')}
          </button>
          {isTreasuryAdmin && (
            <button
              type="button"
              onClick={() => setTab('GATEWAY')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-extrabold cursor-pointer ${
                tab === 'GATEWAY' ? 'bg-amber-500 text-slate-950' : 'bg-slate-950/60 border border-white/10 theme-muted'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              {t(`API Gateways (${gateways.length})`, `بوابات الدفع (${gateways.length})`)}
            </button>
          )}
        </div>

        {feedback && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
              feedback.kind === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {tab === 'VAULT' && (
          <div className="rounded-xl border border-amber-500/25 bg-slate-950/60 p-4 space-y-3 text-xs">
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] theme-muted mb-1">{t('Account Type', 'نوع الحساب')}</label>
                <select
                  value={accountType}
                  disabled={Boolean(editingVault)}
                  onChange={(e) => setAccountType(e.target.value as 'VAULT' | 'BANK' | 'WALLET')}
                  className="theme-input rounded-xl px-3 py-2 text-xs w-full"
                >
                  <option value="VAULT">VAULT — {t('Cash Box', 'صندوق نقدي')}</option>
                  <option value="BANK">BANK — {t('Bank Account', 'حساب بنكي')}</option>
                  <option value="WALLET">WALLET — {t('Mobile E-Wallet', 'محفظة إلكترونية')}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] theme-muted mb-1">{t('Provider (Yemen / GCC)', 'المزود (اليمن / الخليج)')}</label>
                <select
                  value={providerCode}
                  onChange={(e) => setProviderCode(e.target.value)}
                  className="theme-input rounded-xl px-3 py-2 text-xs w-full"
                >
                  {WALLET_PROVIDERS.map((p) => (
                    <option key={p.code} value={p.code}>{p.label}</option>
                  ))}
                </select>
              </div>
              <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder={t('Bank / Wallet Provider Name', 'اسم البنك أو المحفظة')} className="theme-input rounded-xl px-3 py-2 text-xs" />
              <input value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder={t('Account Display Name', 'اسم الحساب التعريفي')} className="theme-input rounded-xl px-3 py-2 text-xs" />
              <input value={ibanMasked} onChange={(e) => setIbanMasked(e.target.value)} placeholder={t('IBAN / Account # (masked)', 'رقم الآيبان أو الحساب')} className="theme-input rounded-xl px-3 py-2 text-xs font-mono" />
              <input value={walletPhone} onChange={(e) => setWalletPhone(e.target.value)} placeholder={t('Wallet Phone / Express ID', 'رقم هاتف المحفظة')} className="theme-input rounded-xl px-3 py-2 text-xs font-mono" />
              <input value={holderName} onChange={(e) => setHolderName(e.target.value)} placeholder={t('Account Holder Name', 'اسم صاحب الحساب')} className="theme-input rounded-xl px-3 py-2 text-xs" />
              <input value={branchOrAgent} onChange={(e) => setBranchOrAgent(e.target.value)} placeholder={t('Branch / Agent City', 'الفرع / الوكيل')} className="theme-input rounded-xl px-3 py-2 text-xs" />
              <div>
                <label className="block text-[11px] theme-muted mb-1">{t('Transfer Fee (bps, e.g. 50 = 0.5%)', 'رسوم التحويل (نقطة أساس)')}</label>
                <input value={feeBps} onChange={(e) => setFeeBps(e.target.value)} className="theme-input rounded-xl px-3 py-2 text-xs w-full font-mono" />
              </div>
              <div>
                <label className="block text-[11px] theme-muted mb-1">{t('Daily Cap (USD)', 'الحد اليومي (دولار)')}</label>
                <input value={dailyLimitUsd} onChange={(e) => setDailyLimitUsd(e.target.value)} className="theme-input rounded-xl px-3 py-2 text-xs w-full font-mono" />
              </div>
            </div>

            {!editingVault && (
              <div className="grid gap-2.5 sm:grid-cols-3 pt-1">
                <div>
                  <label className="block text-[11px] theme-muted mb-1">{t('Currency', 'العملة')}</label>
                  <select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)} className="theme-input rounded-xl px-2.5 py-2 text-xs w-full">
                    {['USD', 'SAR', 'YER_ADEN', 'YER_SANAA', 'AED', 'OMR', 'QAR', 'KWD'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] theme-muted mb-1">{t('Opening Balance (USD -> SoD)', 'الرصيد الافتتاحي (دولار)')}</label>
                  <input value={openingBalanceUsd} onChange={(e) => setOpeningBalanceUsd(e.target.value)} className="theme-input rounded-xl px-2.5 py-2 text-xs w-full font-mono" />
                </div>
                <div>
                  <label className="block text-[11px] theme-muted mb-1">{t('Opening Date', 'تاريخ الافتتاح')}</label>
                  <input type="date" value={openingDate} onChange={(e) => setOpeningDate(e.target.value)} className="theme-input rounded-xl px-2.5 py-2 text-xs w-full" />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isDefaultReceipt} onChange={(e) => setIsDefaultReceipt(e.target.checked)} className="accent-amber-500" />
                <span>{t('Default Receipt Account', 'افتراضي للتحصيل')}</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={isDefaultDisbursement} onChange={(e) => setIsDefaultDisbursement(e.target.checked)} className="accent-amber-500" />
                <span>{t('Default Payout Account', 'افتراضي للصرف')}</span>
              </label>
              {isSuperAdmin && !editingVault && (
                <label className="inline-flex items-center gap-1.5 text-amber-300 font-bold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isEscrowTrust}
                    onChange={(e) => {
                      setIsEscrowTrust(e.target.checked);
                      if (e.target.checked) setPartyScope('PLATFORM');
                    }}
                    className="accent-amber-500"
                  />
                  <Lock className="w-3 h-3" />
                  <span>{t('1010 Escrow Trust Custodian (SUPER_ADMIN)', 'حساب ضمان مقيد 1010')}</span>
                </label>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-white/10">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveVault()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {editingVault ? t('Save Changes', 'حفظ التعديلات') : t('Register Account', 'تسجيل الحساب')}
              </button>
            </div>
          </div>
        )}

        {tab === 'GATEWAY' && isTreasuryAdmin && (
          <div className="space-y-4">
            {/* Existing Encrypted Gateways */}
            <div className="space-y-2">
              {gateways.map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-[var(--text-primary)] flex items-center gap-2">
                      <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                      <span>{isAr ? g.display_name_ar : g.display_name_en}</span>
                      <span className="font-mono text-[10px] text-amber-300">{g.provider}</span>
                      {g.is_escrow_gateway && (
                        <span className="rounded-full bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[10px] font-extrabold text-amber-300">
                          1010 ESCROW
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] theme-muted font-mono">
                      Merchant: {g.merchant_id} · Secret: {g.has_api_secret ? g.api_secret_masked || 'Configured' : 'Not set'} · {g.sandbox_mode ? 'SANDBOX' : 'LIVE'}
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${g.is_active ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300' : 'bg-rose-500/15 border-rose-500/35 text-rose-300'}`}>
                    {g.is_active ? 'ACTIVE' : 'DISABLED'}
                  </span>
                </div>
              ))}
              {gateways.length === 0 && (
                <div className="rounded-xl border border-dashed border-white/15 p-3 text-center text-xs theme-muted">
                  {t('No payment gateways configured yet.', 'لا توجد بوابات دفع مهيأة بعد.')}
                </div>
              )}
            </div>

            {/* New Gateway Form (Write-Only Secrets) */}
            <div className="rounded-xl border border-amber-500/25 bg-slate-950/60 p-4 space-y-3 text-xs">
              <div className="font-extrabold text-amber-400 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                {t('Register Encrypted Payment Gateway (Write-Only Secrets)', 'تسجيل بوابة دفع مشفرة (مفاتيح للكتابة فقط)')}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <select value={gwProvider} onChange={(e) => setGwProvider(e.target.value)} className="theme-input rounded-xl px-3 py-2 text-xs">
                  {GATEWAY_PROVIDERS.map((p) => (
                    <option key={p.code} value={p.code}>{p.label}</option>
                  ))}
                </select>
                <input value={gwMerchantId} onChange={(e) => setGwMerchantId(e.target.value)} placeholder={t('Merchant ID / Terminal ID', 'معرّف التاجر')} className="theme-input rounded-xl px-3 py-2 text-xs font-mono" />
                <input value={gwNameEn} onChange={(e) => setGwNameEn(e.target.value)} placeholder="Display Name (EN)" className="theme-input rounded-xl px-3 py-2 text-xs" />
                <input value={gwNameAr} onChange={(e) => setGwNameAr(e.target.value)} placeholder="الاسم التعريفي (AR)" className="theme-input rounded-xl px-3 py-2 text-xs" />
                <input value={gwEndpointUrl} onChange={(e) => setGwEndpointUrl(e.target.value)} placeholder="https://api.provider.example/v1" className="theme-input rounded-xl px-3 py-2 text-xs font-mono sm:col-span-2" />
                <input type="password" autoComplete="new-password" value={gwApiSecret} onChange={(e) => setGwApiSecret(e.target.value)} placeholder={t('API Secret (encrypted at rest, never shown again)', 'مفتاح API السري (يُشفر فوراً)')} className="theme-input rounded-xl px-3 py-2 text-xs font-mono" />
                <input type="password" autoComplete="new-password" value={gwWebhookSecret} onChange={(e) => setGwWebhookSecret(e.target.value)} placeholder={t('HMAC Webhook Secret (optional)', 'مفتاح التحقق HMAC (اختياري)')} className="theme-input rounded-xl px-3 py-2 text-xs font-mono" />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={gwSandbox} onChange={(e) => setGwSandbox(e.target.checked)} className="accent-amber-500" />
                  <span>{t('Sandbox Mode', 'وضع التجربة (Sandbox)')}</span>
                </label>
                {isSuperAdmin && (
                  <>
                    <select value={gwScope} onChange={(e) => setGwScope(e.target.value as 'PLATFORM' | 'TENANT')} className="theme-input rounded-lg px-2 py-1 text-xs">
                      <option value="PLATFORM">PLATFORM</option>
                      <option value="TENANT">TENANT</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-amber-300 font-bold cursor-pointer">
                      <input type="checkbox" checked={gwEscrow} onChange={(e) => setGwEscrow(e.target.checked)} className="accent-amber-500" />
                      <span>{t('1010 Escrow Gateway', 'بوابة الضمان 1010')}</span>
                    </label>
                  </>
                )}
              </div>
              <div className="flex justify-end pt-2 border-t border-white/10">
                <button
                  type="button"
                  disabled={busy || !userAccess.canDispatchTreasuryPayouts}
                  onClick={() => void handleSaveGateway()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
                >
                  {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {userAccess.canDispatchTreasuryPayouts
                    ? t('Encrypt & Save Gateway', 'تشفير وحفظ البوابة')
                    : t('Admin / Checker Required', 'يتطلب مدير / مدقق')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

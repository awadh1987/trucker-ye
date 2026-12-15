'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Eye,
  FileCode2,
  Loader2,
  Mail,
  Palette,
  Play,
  RefreshCw,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  AutoReplyRule,
  BrandedEmailTemplateId,
  EmailBrandingConfig,
  RenderedEmailPreview,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '@/context/TruckerContext';

interface EmailTemplatesConfigPanelProps {
  defaultTenantSlug?: string;
  allowTenantSelector?: boolean;
}

type SubTab = 'CONFIG' | 'TEMPLATES' | 'AUTO_REPLIES' | 'OUTBOX';

interface OutboxItem {
  id: string;
  to?: string;
  recipient?: string;
  subjectEn?: string;
  subjectAr?: string;
  status?: string;
  channel?: string;
  createdAt?: string;
}

const TEMPLATE_CATALOG: Array<{
  id: BrandedEmailTemplateId;
  en: string;
  ar: string;
  categoryEn: string;
  categoryAr: string;
}> = [
  { id: 'REGISTRATION_VERIFY', en: 'Registration & Verification', ar: 'التسجيل وتفعيل الحساب', categoryEn: 'Auth', categoryAr: 'الهوية' },
  { id: 'PASSWORD_RESET', en: 'Password Reset', ar: 'إعادة تعيين كلمة المرور', categoryEn: 'Auth', categoryAr: 'الهوية' },
  { id: 'SECURITY_ALERT', en: 'Security & 2FA Alert', ar: 'تنبيه أمني والتحقق الثنائي', categoryEn: 'Security', categoryAr: 'الأمان' },
  { id: 'BID_AWARD_RENTAL', en: 'Bid Award & Truck Rental', ar: 'ترسية العرض وتأجير الشاحنة', categoryEn: 'Dispatch', categoryAr: 'التشغيل' },
  { id: 'RATE_CONFIRMATION', en: 'Rate Confirmation', ar: 'تأكيد السعر والتعاقد', categoryEn: 'Dispatch', categoryAr: 'التشغيل' },
  { id: 'MILESTONE_GEOFENCE_EPOD', en: 'Milestone, Geofence & ePOD', ar: 'مراحل الرحلة والسياج وإثبات التسليم', categoryEn: 'Tracking', categoryAr: 'التتبع' },
  { id: 'INVOICE_RECEIPT', en: 'Freight Invoice & Receipt', ar: 'الفاتورة وإيصال السداد', categoryEn: 'Finance', categoryAr: 'المالية' },
  { id: 'PAYMENT_HOLD_REFUND', en: 'Payment Hold & Refund Notice', ar: 'إشعار تجميد الدفعة أو الاسترداد', categoryEn: 'Finance', categoryAr: 'المالية' },
  { id: 'SUPPORT_TICKET_DISPUTE', en: 'Support Ticket & Dispute', ar: 'تذكرة الدعم أو النزاع', categoryEn: 'Support', categoryAr: 'الدعم' },
];

interface ParsedEmailPreviewSections {
  sender: string;
  headline: string;
  body: string;
  currencyLine: string;
  portalUrl: string;
  signature: string;
}

function toSafePreviewHref(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return 'https://trucker-ye.online';
}

function parsePreviewSections(text: string): ParsedEmailPreviewSections {
  const blocks = (text || '').split('\n\n');
  const sender = (blocks[0] || '').trim();
  const bodyLines = (blocks[1] || '').split('\n');
  const headline = (bodyLines[0] || '').trim();
  const body = bodyLines.slice(1).join('\n').trim();
  const metaLines = (blocks[2] || '').split('\n');
  const currencyLine = (metaLines[0] || '').trim();
  const portalLine = (metaLines[1] || '').trim();
  const rawPortalUrl = portalLine.replace(/^(?:Portal|الرابط):\s*/i, '').trim();
  const signature = (blocks.slice(3).join('\n\n') || '').trim();

  return {
    sender,
    headline,
    body,
    currencyLine,
    portalUrl: toSafePreviewHref(rawPortalUrl),
    signature,
  };
}

export function EmailTemplatesConfigPanel({
  defaultTenantSlug = 'platform',
  allowTenantSelector = false,
}: EmailTemplatesConfigPanelProps) {
  const { t, isAr, user, authFetch } = useTrucker();
  const [subTab, setSubTab] = useState<SubTab>('CONFIG');
  const [tenantSlug, setTenantSlug] = useState(defaultTenantSlug);
  const [availableTenants, setAvailableTenants] = useState<string[]>(['platform']);
  const [config, setConfig] = useState<EmailBrandingConfig | null>(null);
  const [rules, setRules] = useState<AutoReplyRule[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Template preview state
  const [selectedTemplate, setSelectedTemplate] = useState<BrandedEmailTemplateId>('INVOICE_RECEIPT');
  const [previewLang, setPreviewLang] = useState<'ar' | 'en'>(isAr ? 'ar' : 'en');
  const [previewFormat, setPreviewFormat] = useState<'HTML' | 'TEXT'>('HTML');
  const [preview, setPreview] = useState<RenderedEmailPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [testRecipient, setTestRecipient] = useState(user?.email || 'ops@trucker-ye.online');
  const [sampleRef, setSampleRef] = useState('TRK-YE-2026-1001');

  // Auto-reply editing state
  const [editingRule, setEditingRule] = useState<AutoReplyRule | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/v2/governance/email/config?tenantSlug=${encodeURIComponent(tenantSlug)}`);
      const data = await res.json();
      if (res.ok) {
        setConfig(data.config || null);
        setRules(Array.isArray(data.autoReplyRules) ? data.autoReplyRules : []);
        setOutbox(Array.isArray(data.recentEmails) ? data.recentEmails : []);
        if (Array.isArray(data.availableTenants) && data.availableTenants.length > 0) {
          setAvailableTenants(data.availableTenants);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch, tenantSlug]);

  const loadTemplatePreview = useCallback(async () => {
    setPreviewLoading(true);
    try {
      const res = await authFetch('/v2/governance/email/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: selectedTemplate,
          tenantSlug,
          recipientName: user?.full_name_en || 'Khalid Al-Saeed',
          operationRef: sampleRef,
          amountUsdCents: 245000,
        }),
      });
      const data = await res.json();
      if (res.ok && data.preview) {
        setPreview(data.preview);
      }
    } finally {
      setPreviewLoading(false);
    }
  }, [authFetch, sampleRef, selectedTemplate, tenantSlug, user?.full_name_en]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (subTab === 'TEMPLATES') {
      void loadTemplatePreview();
    }
  }, [loadTemplatePreview, subTab]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/governance/email/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...config, tenantSlug }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Failed to save email configuration.', 'تعذر حفظ إعدادات البريد.') });
      } else {
        setConfig(data.config);
        setFeedback({
          kind: 'ok',
          text: t('Branded email configuration & SMTP profile saved.', 'تم حفظ إعدادات البريد الإلكتروني والهوية البصرية بنجاح.'),
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSendTestEmail = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/governance/email/test-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: testRecipient,
          templateId: selectedTemplate,
          tenantSlug,
          operationRef: sampleRef,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Test email dispatch failed.', 'فشل إرسال البريد التجريبي.') });
      } else {
        setFeedback({
          kind: 'ok',
          text: t(`Test email queued for ${testRecipient} (${selectedTemplate}).`, `تم إرسال البريد التجريبي إلى ${testRecipient} (${selectedTemplate}).`),
        });
        void loadConfig();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRule = async (rule: AutoReplyRule) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/governance/email/auto-replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: rule.id, enabled: !rule.enabled }),
      });
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t(`Auto-reply rule "${rule.nameEn}" updated.`, `تم تحديث قاعدة الرد التلقائي "${rule.nameAr}".`),
        });
        await loadConfig();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRuleEdit = async () => {
    if (!editingRule) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/governance/email/auto-replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingRule),
      });
      if (res.ok) {
        setEditingRule(null);
        setFeedback({
          kind: 'ok',
          text: t('Auto-reply template & SLA settings saved.', 'تم حفظ قالب الرد التلقائي وإعدادات مستوى الخدمة SLA.'),
        });
        await loadConfig();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTriggerAutoReplyTest = async (rule: AutoReplyRule) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/governance/email/auto-replies/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          triggerType: rule.triggerType,
          recipientEmail: testRecipient,
          referenceCode: sampleRef,
          tenantSlug,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t(
            `Auto-reply triggered for ${testRecipient} (SLA: ${rule.slaHours}h) — logged to outbox.`,
            `تم تفعيل الرد التلقائي إلى ${testRecipient} (خلال ${rule.slaHours} ساعة) وتسجيله في الصادر.`
          ),
        });
        await loadConfig();
      } else {
        setFeedback({ kind: 'err', text: data.detail || t('Auto-reply test failed.', 'تعذر اختبار الرد التلقائي.') });
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Tenant Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/70 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">
              {t('Branded Email Engine, Bilingual Templates & Auto-Replies', 'محرك البريد المخصص، القوالب الثنائية والردود التلقائية')}
            </h2>
            <p className="text-xs text-slate-400">
              {t(
                'Configure sender identity, tenant branding, 9 RTL/LTR HTML templates, and SLA-backed auto-responders.',
                'إدارة هوية المرسل والعلامة التجارية و9 قوالب عربية/إنجليزية والردود التلقائية المرتبطة بـ SLA.'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowTenantSelector && (
            <select
              value={tenantSlug}
              onChange={(e) => setTenantSlug(e.target.value)}
              className="rounded-xl border border-white/15 bg-slate-950/90 px-3 py-2 text-xs text-slate-100 outline-none focus:border-amber-400"
            >
              {availableTenants.map((slug) => (
                <option key={slug} value={slug} className="bg-slate-950 text-slate-100">
                  {slug === 'platform' ? t('Global Platform Default', 'الإعداد العام للمنصة') : slug}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => void loadConfig()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t('Refresh', 'تحديث')}
          </button>
        </div>
      </div>

      {/* Sub-tab Segmented Bar */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'CONFIG', icon: Settings2, en: 'Sender & Brand Config', ar: 'إعدادات المرسل والهوية' },
            { id: 'TEMPLATES', icon: Eye, en: '9 Bilingual Templates', ar: '9 قوالب ثنائية اللغة' },
            { id: 'AUTO_REPLIES', icon: Sparkles, en: `Auto-Replies (${rules.length})`, ar: `الردود التلقائية (${rules.length})` },
            { id: 'OUTBOX', icon: Send, en: `Outbox Log (${outbox.length})`, ar: `سجل الصادر (${outbox.length})` },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                active
                  ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-slate-900/60 text-slate-300 hover:border-white/20 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {isAr ? item.ar : item.en}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/10 bg-slate-900/50 py-12 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
          {t('Loading email branding profile...', 'جاري تحميل إعدادات البريد والهوية...')}
        </div>
      ) : null}

      {/* SUB-TAB 1: SENDER & BRAND CONFIG */}
      {!loading && subTab === 'CONFIG' && config && (
        <form onSubmit={handleSaveConfig} className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/65 p-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-sm font-semibold text-white">
                {t('Sender Identity & SMTP Transport', 'هوية المرسل وبوابة SMTP')}
              </h3>
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <ShieldCheck className="h-3 w-3" />
                {config.providerMode}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('Sender Name (EN)', 'اسم المرسل (إنجليزي)')}</span>
                <input
                  value={config.senderNameEn}
                  onChange={(e) => setConfig({ ...config, senderNameEn: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('Sender Name (AR)', 'اسم المرسل (عربي)')}</span>
                <input
                  dir="rtl"
                  value={config.senderNameAr}
                  onChange={(e) => setConfig({ ...config, senderNameAr: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('From Email Address', 'عنوان البريد المرسل')}</span>
                <input
                  type="email"
                  value={config.senderEmail}
                  onChange={(e) => setConfig({ ...config, senderEmail: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('Reply-To Email', 'بريد الرد Reply-To')}</span>
                <input
                  type="email"
                  value={config.replyToEmail}
                  onChange={(e) => setConfig({ ...config, replyToEmail: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('SMTP Host', 'خادم SMTP')}</span>
                <input
                  value={config.smtpHost}
                  onChange={(e) => setConfig({ ...config, smtpHost: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">{t('SMTP Port', 'المنفذ')}</span>
                  <input
                    type="number"
                    value={config.smtpPort}
                    onChange={(e) => setConfig({ ...config, smtpPort: Number(e.target.value) || 587 })}
                    className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                  />
                </label>
                <label className="flex items-end gap-2 pb-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={config.smtpUseTls}
                    onChange={(e) => setConfig({ ...config, smtpUseTls: e.target.checked })}
                    className="h-4 w-4 rounded accent-amber-500"
                  />
                  <span>STARTTLS</span>
                </label>
              </div>
            </div>
          </div>

          <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/65 p-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                <Palette className="h-4 w-4 text-amber-400" />
                {t('White-Label Branding & Bilingual Signatures', 'الهوية البصرية والتوقيع الثنائي')}
              </h3>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('Brand Primary Color', 'اللون الأساسي للعلامة')}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={config.brandPrimaryColor}
                    onChange={(e) => setConfig({ ...config, brandPrimaryColor: e.target.value })}
                    className="h-9 w-12 cursor-pointer rounded-lg border border-white/15 bg-transparent"
                  />
                  <input
                    value={config.brandPrimaryColor}
                    onChange={(e) => setConfig({ ...config, brandPrimaryColor: e.target.value })}
                    className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                  />
                </div>
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-slate-400">{t('Support WhatsApp Number', 'رقم واتساب الدعم')}</span>
                <input
                  value={config.supportWhatsApp}
                  onChange={(e) => setConfig({ ...config, supportWhatsApp: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="text-slate-400">{t('Email Signature (EN)', 'توقيع البريد (إنجليزي)')}</span>
                <input
                  value={config.signatureEn}
                  onChange={(e) => setConfig({ ...config, signatureEn: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="text-slate-400">{t('Email Signature (AR)', 'توقيع البريد (عربي)')}</span>
                <input
                  dir="rtl"
                  value={config.signatureAr}
                  onChange={(e) => setConfig({ ...config, signatureAr: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="text-slate-400">{t('Legal Footer (EN)', 'التذييل القانوني (إنجليزي)')}</span>
                <input
                  value={config.footerLegalEn}
                  onChange={(e) => setConfig({ ...config, footerLegalEn: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="space-y-1 text-xs sm:col-span-2">
                <span className="text-slate-400">{t('Legal Footer (AR)', 'التذييل القانوني (عربي)')}</span>
                <input
                  dir="rtl"
                  value={config.footerLegalAr}
                  onChange={(e) => setConfig({ ...config, footerLegalAr: e.target.value })}
                  className="w-full rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-slate-400">
                {t(`Last updated by ${config.updatedBy}`, `آخر تحديث بواسطة ${config.updatedBy}`)}
              </span>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {t('Save Email Profile', 'حفظ إعدادات البريد')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* SUB-TAB 2: 9 BILINGUAL EMAIL TEMPLATES */}
      {!loading && subTab === 'TEMPLATES' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="space-y-2 rounded-2xl border border-white/10 bg-slate-900/65 p-3 lg:col-span-4">
            <div className="px-2 py-1 text-xs font-semibold text-slate-300">
              {t('Operational Email Templates (9)', 'قوالب البريد التشغيلية (9)')}
            </div>
            <div className="space-y-1.5">
              {TEMPLATE_CATALOG.map((tpl) => {
                const active = selectedTemplate === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedTemplate(tpl.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-start transition ${
                      active
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-100'
                        : 'border-white/5 bg-slate-950/50 text-slate-300 hover:border-white/15 hover:text-white'
                    }`}
                  >
                    <div>
                      <div className="text-xs font-medium">{isAr ? tpl.ar : tpl.en}</div>
                      <div className="font-mono text-[10px] text-slate-400">{tpl.id}</div>
                    </div>
                    <span className="rounded-md bg-white/5 px-2 py-0.5 text-[10px] text-slate-300">
                      {isAr ? tpl.categoryAr : tpl.categoryEn}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-900/65 p-4 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPreviewLang('ar')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    previewLang === 'ar' ? 'bg-amber-500 text-slate-950' : 'bg-white/5 text-slate-300'
                  }`}
                >
                  العربية (RTL)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewLang('en')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                    previewLang === 'en' ? 'bg-amber-500 text-slate-950' : 'bg-white/5 text-slate-300'
                  }`}
                >
                  English (LTR)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFormat(previewFormat === 'HTML' ? 'TEXT' : 'HTML')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  {previewFormat === 'HTML' ? t('View Plain Text', 'عرض نص عادي') : t('View HTML', 'عرض HTML')}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={sampleRef}
                  onChange={(e) => setSampleRef(e.target.value)}
                  placeholder="TRK-YE-2026-1001"
                  className="w-36 rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100"
                />
                <input
                  type="email"
                  value={testRecipient}
                  onChange={(e) => setTestRecipient(e.target.value)}
                  placeholder="ops@trucker-ye.online"
                  className="w-44 rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSendTestEmail()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" />
                  {t('Send Test', 'إرسال تجريبي')}
                </button>
              </div>
            </div>

            {previewLoading || !preview ? (
              <div className="flex items-center justify-center py-16 text-xs text-slate-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-amber-400" />
                {t('Rendering branded email...', 'جاري معاينة القالب...')}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl border border-white/10 bg-slate-950/70 px-3.5 py-2 text-xs">
                  <span className="text-slate-400">{t('Subject:', 'العنوان:')} </span>
                  <span className="font-medium text-white">
                    {previewLang === 'ar' ? preview.subjectAr : preview.subjectEn}
                  </span>
                </div>

                {previewFormat === 'HTML' ? (() => {
                  const isPreviewAr = previewLang === 'ar';
                  const sections = parsePreviewSections(
                    isPreviewAr ? preview.textAr : preview.textEn
                  );
                  const accent =
                    config?.brandPrimaryColor &&
                    /^#[0-9a-f]{3,8}$/i.test(config.brandPrimaryColor)
                      ? config.brandPrimaryColor
                      : '#F59E0B';
                  const senderName =
                    sections.sender ||
                    (isPreviewAr ? config?.senderNameAr : config?.senderNameEn) ||
                    'Trucker OS';
                  const subjectLine = isPreviewAr ? preview.subjectAr : preview.subjectEn;
                  const waDigits = (config?.supportWhatsApp || '+967736735733').replace(/[^\d]/g, '');
                  const waHref = waDigits ? `https://wa.me/${waDigits}` : 'https://trucker-ye.online';

                  return (
                    <div
                      role="region"
                      aria-label={`Branded email preview ${preview.templateId}`}
                      dir={isPreviewAr ? 'rtl' : 'ltr'}
                      className="h-[460px] w-full overflow-y-auto rounded-xl border border-white/15 bg-[#0F172A] p-6 text-slate-200"
                    >
                      <div className="mx-auto max-w-[600px] overflow-hidden rounded-2xl border border-slate-800 bg-[#111827] shadow-lg">
                        <div
                          className="bg-[#0B1220] px-6 py-5"
                          style={{ borderBottom: `3px solid ${accent}` }}
                        >
                          <div className="text-base font-extrabold text-white">{senderName}</div>
                          <div className="mt-1 text-xs text-slate-400">
                            {config?.senderEmail || 'no-reply@trucker-ye.online'} · Ref {sampleRef}
                          </div>
                        </div>

                        <div className="space-y-4 px-6 py-6">
                          <h4 className="text-lg font-bold text-slate-50">
                            {sections.headline || subjectLine}
                          </h4>
                          {sections.body && (
                            <p className="whitespace-pre-line text-sm leading-relaxed text-slate-300">
                              {sections.body}
                            </p>
                          )}
                          {sections.currencyLine && (
                            <div className="rounded-xl border border-slate-700/80 bg-[#0F172A] px-4 py-3 font-mono text-xs text-slate-200">
                              {sections.currencyLine}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-2.5 pt-1">
                            <a
                              href={sections.portalUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ backgroundColor: accent }}
                              className="inline-block rounded-xl px-5 py-2.5 text-xs font-bold text-slate-950 no-underline transition-opacity hover:opacity-90"
                            >
                              {isPreviewAr ? 'فتح البوابة والتتبع الحي' : 'Open Portal & Tracking'}
                            </a>
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-block rounded-xl bg-[#10B981] px-4 py-2.5 text-xs font-bold text-slate-950 no-underline transition-colors hover:bg-emerald-400"
                            >
                              WhatsApp 24/7
                            </a>
                          </div>
                        </div>

                        <div className="border-t border-slate-800 bg-[#0B1220] px-6 py-4 text-[11px] leading-relaxed text-slate-400">
                          {(sections.signature ||
                            (isPreviewAr ? config?.signatureAr : config?.signatureEn)) && (
                            <div className="mb-1 font-semibold text-slate-300">
                              {sections.signature ||
                                (isPreviewAr ? config?.signatureAr : config?.signatureEn)}
                            </div>
                          )}
                          {(isPreviewAr ? config?.footerLegalAr : config?.footerLegalEn) && (
                            <div>
                              {isPreviewAr ? config?.footerLegalAr : config?.footerLegalEn}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })() : (
                  <pre
                    dir={previewLang === 'ar' ? 'rtl' : 'ltr'}
                    className="max-h-[460px] overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-slate-950/90 p-4 font-mono text-xs text-slate-200"
                  >
                    {previewLang === 'ar' ? preview.textAr : preview.textEn}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: AUTOMATIC REPLIES & SMART AUTO-RESPONDERS */}
      {!loading && subTab === 'AUTO_REPLIES' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            {rules.map((rule) => (
              <div
                key={rule.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/65 p-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-white">
                        {isAr ? rule.nameAr : rule.nameEn}
                      </h4>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span className="font-mono">{rule.triggerType}</span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <Clock className="h-3 w-3" />
                          SLA {rule.slaHours}h
                        </span>
                        {rule.afterHoursOnly && (
                          <>
                            <span>·</span>
                            <span>{t('After-Hours (22:00–05:00 AST)', 'خارج أوقات الدوام (22:00–05:00)')}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleToggleRule(rule)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                        rule.enabled
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/15 bg-white/5 text-slate-400'
                      }`}
                    >
                      {rule.enabled ? t('Active', 'مفعّل') : t('Paused', 'متوقف')}
                    </button>
                  </div>

                  <p className="rounded-xl border border-white/5 bg-slate-950/60 p-2.5 text-xs text-slate-300">
                    {isAr ? rule.bodyAr : rule.bodyEn}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setEditingRule(rule)}
                    className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10"
                  >
                    {t('Edit Rule & SLA', 'تعديل القاعدة و SLA')}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleTriggerAutoReplyTest(rule)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <Play className="h-3 w-3" />
                    {t('Trigger Live Test', 'اختبار فوري للرد')}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {editingRule && (
            <div className="rounded-2xl border border-amber-400/30 bg-slate-900/90 p-5">
              <h4 className="mb-3 text-sm font-semibold text-amber-200">
                {t(`Edit Auto-Reply Rule: ${editingRule.nameEn}`, `تعديل قاعدة الرد التلقائي: ${editingRule.nameAr}`)}
              </h4>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">{t('Subject (EN)', 'العنوان (إنجليزي)')}</span>
                  <input
                    value={editingRule.subjectEn}
                    onChange={(e) => setEditingRule({ ...editingRule, subjectEn: e.target.value })}
                    className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">{t('Subject (AR)', 'العنوان (عربي)')}</span>
                  <input
                    dir="rtl"
                    value={editingRule.subjectAr}
                    onChange={(e) => setEditingRule({ ...editingRule, subjectAr: e.target.value })}
                    className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">{t('Auto-Reply Body (EN)', 'نص الرد التلقائي (إنجليزي)')}</span>
                  <textarea
                    rows={3}
                    value={editingRule.bodyEn}
                    onChange={(e) => setEditingRule({ ...editingRule, bodyEn: e.target.value })}
                    className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">{t('Auto-Reply Body (AR)', 'نص الرد التلقائي (عربي)')}</span>
                  <textarea
                    rows={3}
                    dir="rtl"
                    value={editingRule.bodyAr}
                    onChange={(e) => setEditingRule({ ...editingRule, bodyAr: e.target.value })}
                    className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-slate-400">{t('Response SLA (Hours)', 'زمن الاستجابة SLA (ساعات)')}</span>
                  <input
                    type="number"
                    min={1}
                    max={72}
                    value={editingRule.slaHours}
                    onChange={(e) => setEditingRule({ ...editingRule, slaHours: Number(e.target.value) || 2 })}
                    className="w-32 rounded-xl border border-white/15 bg-slate-950 px-3 py-2 font-mono text-slate-100"
                  />
                </label>
                <label className="flex items-end gap-2 pb-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={editingRule.afterHoursOnly}
                    onChange={(e) => setEditingRule({ ...editingRule, afterHoursOnly: e.target.checked })}
                    className="h-4 w-4 accent-amber-500"
                  />
                  <span>{t('Restrict to After-Hours Window (22:00–05:00 AST)', 'تفعيل خارج ساعات العمل فقط (22:00–05:00)')}</span>
                </label>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingRule(null)}
                  className="rounded-xl border border-white/15 px-3.5 py-2 text-xs text-slate-300 hover:bg-white/5"
                >
                  {t('Cancel', 'إلغاء')}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveRuleEdit()}
                  className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  {t('Save Auto-Reply Rule', 'حفظ قاعدة الرد التلقائي')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: EMAIL OUTBOX LOG */}
      {!loading && subTab === 'OUTBOX' && (
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-slate-900/65">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-white/10 bg-slate-950/60 text-slate-400">
              <tr>
                <th className="px-4 py-3 text-start font-medium">{t('Recipient', 'المستلم')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('Subject', 'الموضوع')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('Status', 'الحالة')}</th>
                <th className="px-4 py-3 text-start font-medium">{t('Timestamp', 'التوقيت')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-slate-200">
              {outbox.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                    {t('No emails dispatched yet. Send a test email or trigger an auto-reply.', 'لا توجد رسائل صادرة بعد. جرّب إرسال بريد تجريبي أو تفعيل رد تلقائي.')}
                  </td>
                </tr>
              ) : (
                outbox.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-mono text-amber-200">{item.to || item.recipient || '—'}</td>
                    <td className="px-4 py-2.5">{isAr ? item.subjectAr || item.subjectEn : item.subjectEn || item.subjectAr}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                        {item.status || 'DELIVERED'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                      {item.createdAt ? new Date(item.createdAt).toLocaleString() : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

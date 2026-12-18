'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Globe,
  History,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlink,
  Webhook,
  X,
} from 'lucide-react';
import { API_BASE_URL, useTrucker } from '../context/TruckerContext';

interface WebhookItem {
  id: string;
  name: string;
  description: string;
  url: string;
  events: string[];
  maskedSecret: string;
  plainSecret?: string;
  isEnabled: boolean;
}

interface DeliveryItem {
  id: string;
  deliveryId: string;
  webhookId: string;
  eventType: string;
  responseStatus: number | null;
  latencyMs: number | null;
  errorMessage: string;
  attemptCount: number;
  status: string;
}

interface DomainItem {
  id: string;
  domain: string;
  verificationToken: string;
  status: string;
  sslStatus: string;
  dnsRecords: Array<{ type: string; host: string; value: string; ttl: string }>;
  nginxNote: string;
}

interface AuditItem {
  id: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string;
  createdAt: string | null;
}

const TRUCKER_EVENTS = [
  { id: 'load.posted', en: 'Load Posted', ar: 'نشر حمولة' },
  { id: 'bid.accepted', en: 'Bid Accepted', ar: 'قبول عرض نقل' },
  { id: 'shipment.dispatched', en: 'Shipment Dispatched', ar: 'انطلاق شحنة' },
  { id: 'shipment.delivered', en: 'Shipment Delivered', ar: 'تسليم شحنة' },
  { id: 'epod.verified', en: 'ePOD Verified', ar: 'توثيق ePOD' },
  { id: 'escrow.released', en: 'Escrow Released', ar: 'تحرير الضمان' },
];

export function WorkspaceWebhooksDomainsPanel() {
  const { locale, user, t } = useTrucker();
  const isAr = locale === 'ar';
  const slug =
    String(
      (user as unknown as { tenant_slug?: string; workspace_slug?: string } | null)?.tenant_slug ||
        (user as unknown as { workspace_slug?: string } | null)?.workspace_slug ||
        'default'
    )
      .trim()
      .toLowerCase() || 'default';

  const [tab, setTab] = useState<'webhooks' | 'domains' | 'audit'>('webhooks');
  const [loading, setLoading] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [webhooks, setWebhooks] = useState<WebhookItem[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryItem[]>([]);
  const [domains, setDomains] = useState<DomainItem[]>([]);
  const [subdomain, setSubdomain] = useState('');
  const [auditLogs, setAuditLogs] = useState<AuditItem[]>([]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['load.posted', 'shipment.dispatched']);
  const [isEnabled, setIsEnabled] = useState(true);
  const [savingWh, setSavingWh] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [oneTimeSecret, setOneTimeSecret] = useState<{ label: string; secret: string } | null>(null);
  const [rotateConfirm, setRotateConfirm] = useState<WebhookItem | null>(null);

  const [domainInput, setDomainInput] = useState('');
  const [linkingDom, setLinkingDom] = useState(false);
  const [verifyingDomId, setVerifyingDomId] = useState<string | null>(null);
  const [unlinkConfirm, setUnlinkConfirm] = useState<DomainItem | null>(null);

  const notify = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    setTimeout(() => setBanner((p) => (p?.text === text ? null : p)), 4500);
  };

  const loadAll = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const base = `${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}`;
      const [wRes, dRes, aRes] = await Promise.all([
        fetch(`${base}/webhooks`, { credentials: 'include' }),
        fetch(`${base}/domains`, { credentials: 'include' }),
        fetch(`${base}/audit-logs?limit=30`, { credentials: 'include' }),
      ]);
      if (wRes.status === 403 || dRes.status === 403) {
        setBlocked(true);
        return;
      }
      setBlocked(false);
      if (wRes.ok) {
        const wd = await wRes.json();
        setWebhooks(Array.isArray(wd.webhooks) ? wd.webhooks : []);
        setDeliveries(Array.isArray(wd.deliveries) ? wd.deliveries : []);
      }
      if (dRes.ok) {
        const dd = await dRes.json();
        setDomains(Array.isArray(dd.domains) ? dd.domains : []);
        if (dd.subdomain) setSubdomain(dd.subdomain);
      }
      if (aRes.ok) {
        const ad = await aRes.json();
        setAuditLogs(Array.isArray(ad.logs) ? ad.logs : []);
      }
    } finally {
      setLoading(false);
    }
  }, [slug, user]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const copyText = (k: string, val: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedKey(k);
    setTimeout(() => setCopiedKey((p) => (p === k ? null : p)), 1800);
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setUrl('');
    setEvents(['load.posted', 'shipment.dispatched']);
    setIsEnabled(true);
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setSavingWh(true);
    try {
      const base = `${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/webhooks`;
      const res = await fetch(editingId ? `${base}/${encodeURIComponent(editingId)}` : base, {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ name: name.trim(), description: description.trim(), url: url.trim(), events, isEnabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', data.detail || t('Failed to save webhook', 'تعذر حفظ نقطة الويب هوك'));
        return;
      }
      if (!editingId && data.webhook?.plainSecret) {
        setOneTimeSecret({ label: data.webhook.name, secret: data.webhook.plainSecret });
      }
      notify('ok', editingId ? t('Webhook updated', 'تم تحديث الويب هوك') : t('Webhook created with HMAC-SHA256 secret', 'تم إنشاء الويب هوك وتوليد مفتاح التوقيع'));
      resetForm();
      await loadAll();
    } finally {
      setSavingWh(false);
    }
  };

  const handleRotate = async (wh: WebhookItem) => {
    setRotateConfirm(null);
    const res = await fetch(`${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/webhooks/${encodeURIComponent(wh.id)}/rotate`, {
      method: 'POST',
      credentials: 'include',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || 'Rotate failed');
      return;
    }
    if (data.webhook?.plainSecret) setOneTimeSecret({ label: wh.name, secret: data.webhook.plainSecret });
    notify('ok', t('Signing secret rotated — copy it now', 'تم تدوير المفتاح السري — انسخه الآن'));
    await loadAll();
  };

  const handleTest = async (wh: WebhookItem) => {
    setTestingId(wh.id);
    try {
      const res = await fetch(`${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/webhooks/${encodeURIComponent(wh.id)}/test`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      notify(
        data.delivered ? 'ok' : 'err',
        data.delivered
          ? `HTTP ${data.delivery?.responseStatus} · ${data.delivery?.latencyMs}ms`
          : data.delivery?.errorMessage || data.detail || 'Test failed'
      );
      await loadAll();
    } finally {
      setTestingId(null);
    }
  };

  const handleRetry = async (d: DeliveryItem) => {
    setRetryingId(d.id);
    try {
      const res = await fetch(
        `${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/webhooks/${encodeURIComponent(d.webhookId)}/deliveries/${encodeURIComponent(d.deliveryId)}/retry`,
        { method: 'POST', credentials: 'include' }
      );
      const data = await res.json().catch(() => ({}));
      notify(data.delivered ? 'ok' : 'err', data.delivered ? t('Retry succeeded', 'نجحت إعادة المحاولة') : data.delivery?.errorMessage || 'Retry failed');
      await loadAll();
    } finally {
      setRetryingId(null);
    }
  };

  const handleLinkDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!domainInput.trim()) return;
    setLinkingDom(true);
    try {
      const res = await fetch(`${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/domains`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ domain: domainInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('err', data.detail || 'Link failed');
        return;
      }
      setDomainInput('');
      notify('ok', t('Custom domain linked — configure DNS records below', 'تم ربط النطاق المخصص — أضف سجلات DNS بالأسفل'));
      await loadAll();
    } finally {
      setLinkingDom(false);
    }
  };

  const handleVerifyDomain = async (dom: DomainItem) => {
    setVerifyingDomId(dom.id);
    try {
      const res = await fetch(`${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/domains/${encodeURIComponent(dom.id)}/verify`, {
        method: 'POST',
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      notify(data.verified ? 'ok' : 'err', data.note || data.detail || 'Checked');
      await loadAll();
    } finally {
      setVerifyingDomId(null);
    }
  };

  const handleUnlinkDomain = async (dom: DomainItem) => {
    setUnlinkConfirm(null);
    const res = await fetch(`${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/domains/${encodeURIComponent(dom.id)}`, {
      method: 'DELETE',
      credentials: 'include',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('err', data.detail || 'Unlink failed');
      return;
    }
    notify('ok', t('Custom domain unlinked safely', 'تم فك ربط النطاق المخصص بأمان'));
    await loadAll();
  };

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="max-w-5xl mx-auto px-4 py-8 space-y-5 text-xs">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Webhook className="w-5 h-5 text-amber-500" />
            <h1 className="text-base font-black">{t('Workspace Admin — Webhooks & Custom Domains', 'إدارة مساحة العمل — الويب هوك والنطاق المخصص')}</h1>
          </div>
          <p className="text-slate-500 dark:text-slate-400">
            {t('HMAC-SHA256 signed webhooks, SSRF guardrails, DNS verification, and strict Super Admin isolation.', 'توقيع HMAC-SHA256، حماية SSRF، التحقق من DNS، وعزل صارم عن المدير العام للمنصة.')}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" onClick={() => setTab('webhooks')} className={`px-3 py-1.5 rounded-xl font-bold inline-flex items-center gap-1.5 ${tab === 'webhooks' ? 'bg-amber-500 text-slate-950' : 'border border-slate-300 dark:border-slate-700'}`}>
            <Webhook className="w-3.5 h-3.5" /><span>{t(`Webhooks (${webhooks.length})`, `الويب هوك (${webhooks.length})`)}</span>
          </button>
          <button type="button" onClick={() => setTab('domains')} className={`px-3 py-1.5 rounded-xl font-bold inline-flex items-center gap-1.5 ${tab === 'domains' ? 'bg-amber-500 text-slate-950' : 'border border-slate-300 dark:border-slate-700'}`}>
            <Globe className="w-3.5 h-3.5" /><span>{t(`Custom Domains (${domains.length})`, `النطاق المخصص (${domains.length})`)}</span>
          </button>
          <button type="button" onClick={() => setTab('audit')} className={`px-3 py-1.5 rounded-xl font-bold inline-flex items-center gap-1.5 ${tab === 'audit' ? 'bg-amber-500 text-slate-950' : 'border border-slate-300 dark:border-slate-700'}`}>
            <History className="w-3.5 h-3.5" /><span>{t(`Audit (${auditLogs.length})`, `التدقيق (${auditLogs.length})`)}</span>
          </button>
          <button type="button" onClick={() => void loadAll()} disabled={loading} className="p-2 rounded-xl border border-slate-300 dark:border-slate-700">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {banner && (
        <div className={`rounded-xl px-4 py-3 font-bold border ${banner.kind === 'ok' ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200' : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'}`}>
          {banner.text}
        </div>
      )}

      {!user ? (
        <div className="rounded-2xl border p-6 text-center text-slate-500">{t('Please sign in to a workspace admin account to manage webhooks and custom domains.', 'يرجى تسجيل الدخول بحساب مشرف مساحة العمل لإدارة الويب هوك والنطاق المخصص.')}</div>
      ) : blocked ? (
        <div className="rounded-2xl border border-amber-400 bg-amber-50 dark:bg-amber-950/30 p-5 flex items-start gap-3 text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5" />
          <p dir="auto" style={{ unicodeBidi: 'plaintext' }}>
            {t(
              'Strict Isolation Enforced: Platform Super Admin cannot view, test, rotate, or modify workspace webhooks, signing secrets, or custom domain bindings.',
              'عزل صارم مفعّل: لا يملك المدير العام للمنصة صلاحية الوصول إلى نقاط الويب هوك أو مفاتيح التوقيع أو النطاقات المخصصة لمساحات العمل.'
            )}
          </p>
        </div>
      ) : (
        <>
          {oneTimeSecret && (
            <div className="rounded-2xl border-2 border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 p-4 space-y-2">
              <div className="flex items-center justify-between font-bold text-emerald-900 dark:text-emerald-200">
                <span>{t(`One-Time HMAC-SHA256 Secret — ${oneTimeSecret.label}`, `مفتاح HMAC-SHA256 السري (مرة واحدة) — ${oneTimeSecret.label}`)}</span>
                <button type="button" onClick={() => setOneTimeSecret(null)}><X className="w-4 h-4" /></button>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 font-mono text-[11px] break-all">{oneTimeSecret.secret}</code>
                <button type="button" onClick={() => copyText('sec', oneTimeSecret.secret)} className="px-3 py-2 rounded-xl bg-emerald-700 text-white font-bold inline-flex items-center gap-1">
                  {copiedKey === 'sec' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'sec' ? t('Copied', 'تم') : t('Copy', 'نسخ')}</span>
                </button>
              </div>
            </div>
          )}

          {tab === 'webhooks' && (
            <div className="space-y-4">
              <form onSubmit={handleSaveWebhook} className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <div className="md:col-span-4">
                  <label className="block font-bold mb-1">{t('Name', 'الاسم')}</label>
                  <input type="text" dir="auto" required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent" />
                </div>
                <div className="md:col-span-5">
                  <label className="block font-bold mb-1">{t('Target URL (Public HTTPS)', 'رابط الاستقبال (HTTPS)')}</label>
                  <input type="url" dir="ltr" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.example.com/trucker" className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent font-mono" />
                </div>
                <div className="md:col-span-3">
                  <label className="block font-bold mb-1">{t('Description', 'الوصف')}</label>
                  <input type="text" dir="auto" value={description} onChange={(e) => setDescription(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent" />
                </div>
                <div className="md:col-span-12 flex flex-wrap gap-1.5">
                  {TRUCKER_EVENTS.map((ev) => {
                    const on = events.includes(ev.id);
                    return (
                      <button key={ev.id} type="button" onClick={() => setEvents((p) => (p.includes(ev.id) ? p.filter((x) => x !== ev.id) : [...p, ev.id]))} className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold ${on ? 'border-amber-500 bg-amber-500/20 text-amber-700 dark:text-amber-300' : 'border-slate-300 dark:border-slate-700'}`}>
                        {isAr ? ev.ar : ev.en}
                      </button>
                    );
                  })}
                </div>
                <div className="md:col-span-12 flex items-center justify-between">
                  <label className="inline-flex items-center gap-2"><input type="checkbox" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} /><span>{t('Enabled', 'مفعّل')}</span></label>
                  <div className="flex gap-2">
                    {editingId && <button type="button" onClick={resetForm} className="px-3 py-1.5 rounded-xl border font-bold">{t('Cancel', 'إلغاء')}</button>}
                    <button type="submit" disabled={savingWh} className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-black inline-flex items-center gap-1.5">
                      {savingWh ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : editingId ? <ShieldCheck className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                      <span>{editingId ? t('Update', 'حفظ') : t('Create Webhook', 'إنشاء ويب هوك')}</span>
                    </button>
                  </div>
                </div>
              </form>

              <div className="space-y-2.5">
                {webhooks.map((wh) => (
                  <div key={wh.id} className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-sm">{wh.name}</div>
                        <div className="font-mono text-[11px] text-slate-500 break-all">{wh.url}</div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" disabled={testingId === wh.id} onClick={() => void handleTest(wh)} className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold inline-flex items-center gap-1"><Send className="w-3 h-3" /><span>{t('Send Test', 'اختبار')}</span></button>
                        <button type="button" onClick={() => setRotateConfirm(wh)} className="px-2.5 py-1 rounded-lg border font-bold inline-flex items-center gap-1"><KeyRound className="w-3 h-3" /><span>{t('Rotate', 'تدوير')}</span></button>
                        <button type="button" onClick={() => { setEditingId(wh.id); setName(wh.name); setDescription(wh.description); setUrl(wh.url); setEvents(wh.events); setIsEnabled(wh.isEnabled); }} className="p-1.5 rounded-lg border"><Edit3 className="w-3.5 h-3.5" /></button>
                        <button type="button" onClick={async () => { await fetch(`${API_BASE_URL}/v2/workspaces/${encodeURIComponent(slug)}/webhooks/${encodeURIComponent(wh.id)}`, { method: 'DELETE', credentials: 'include' }); await loadAll(); }} className="p-1.5 rounded-lg border border-rose-300 text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-500">{t('Secret:', 'المفتاح:')} <code className="font-mono">{wh.maskedSecret}</code></div>
                  </div>
                ))}
              </div>

              {deliveries.length > 0 && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
                  <div className="font-bold flex items-center gap-1.5"><Clock className="w-4 h-4 text-amber-500" /><span>{t('Recent Deliveries', 'آخر التسليمات')}</span></div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px]">
                      <tbody>
                        {deliveries.slice(0, 10).map((d) => (
                          <tr key={d.id} className="border-t border-slate-200 dark:border-slate-800">
                            <td className="py-1.5 font-mono">{d.eventType}</td>
                            <td className="py-1.5">{d.responseStatus ? `HTTP ${d.responseStatus}` : d.status}</td>
                            <td className="py-1.5 font-mono">{d.latencyMs !== null ? `${d.latencyMs}ms` : '—'}</td>
                            <td className="py-1.5 text-rose-500 truncate max-w-[150px]">{d.errorMessage || '—'}</td>
                            <td className="py-1.5 text-end">
                              <button type="button" disabled={retryingId === d.id} onClick={() => void handleRetry(d)} className="px-2 py-0.5 rounded border inline-flex items-center gap-1 font-bold">
                                <RotateCcw className={`w-3 h-3 ${retryingId === d.id ? 'animate-spin' : ''}`} /><span>{t('Retry', 'إعادة')}</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'domains' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              {subdomain && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <span className="text-slate-500">{t('Protected Default Subdomain:', 'النطاق الفرعي المحمي:')}</span>{' '}
                  <code className="font-mono font-bold text-amber-600 dark:text-amber-400">{subdomain}</code>
                </div>
              )}
              <form onSubmit={handleLinkDomain} className="flex flex-wrap gap-2">
                <input type="text" dir="ltr" value={domainInput} onChange={(e) => setDomainInput(e.target.value)} placeholder="fleet.yourdomain.com" className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent font-mono" />
                <button type="submit" disabled={linkingDom || !domainInput.trim()} className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-black inline-flex items-center gap-1.5 disabled:opacity-60">
                  {linkingDom ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                  <span>{t('Link Custom Domain', 'ربط النطاق المخصص')}</span>
                </button>
              </form>
              <div className="space-y-3">
                {domains.map((dom) => (
                  <div key={dom.id} className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <code className="font-mono font-bold text-sm">{dom.domain}</code>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300">{dom.status} · {dom.sslStatus}</span>
                      </div>
                      <div className="flex gap-1.5">
                        <button type="button" disabled={verifyingDomId === dom.id} onClick={() => void handleVerifyDomain(dom)} className="px-2.5 py-1 rounded-lg border border-amber-500 text-amber-700 dark:text-amber-300 font-bold inline-flex items-center gap-1">
                          {verifyingDomId === dom.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                          <span>{t('Verify DNS', 'فحص DNS')}</span>
                        </button>
                        <button type="button" onClick={() => setUnlinkConfirm(dom)} className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-600 font-bold inline-flex items-center gap-1">
                          <Unlink className="w-3 h-3" /><span>{t('Unlink', 'فك الربط')}</span>
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2" dir="ltr">
                      {dom.dnsRecords.map((rec) => (
                        <div key={`${dom.id}_${rec.type}`} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-[10px] font-bold text-amber-600">{rec.type} · {rec.host}</div>
                            <div className="font-mono text-[10px] truncate">{rec.value}</div>
                          </div>
                          <button type="button" onClick={() => copyText(`${dom.id}_${rec.type}`, rec.value)} className="p-1 rounded border shrink-0">
                            {copiedKey === `${dom.id}_${rec.type}` ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500">{dom.nginxNote}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'audit' && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto">
              <table className="w-full text-[11px]">
                <tbody>
                  {auditLogs.map((l) => (
                    <tr key={l.id} className="border-t border-slate-200 dark:border-slate-800">
                      <td className="py-1.5 font-mono text-slate-500">{l.createdAt ? new Date(l.createdAt).toLocaleString() : '—'}</td>
                      <td className="py-1.5 font-mono font-bold text-amber-600 dark:text-amber-400">{l.action}</td>
                      <td className="py-1.5">{l.actorEmail} ({l.actorRole})</td>
                      <td className="py-1.5 font-mono text-slate-500">{l.resourceType}:{l.resourceId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {rotateConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 font-bold text-sm"><AlertTriangle className="w-4 h-4 text-amber-500" /><span>{t('Confirm Secret Rotation', 'تأكيد تدوير المفتاح')}</span></div>
            <p>{t(`Rotating secret for "${rotateConfirm.name}" immediately invalidates the old secret.`, `سيتم إلغاء المفتاح السابق لنقطة "${rotateConfirm.name}" فوراً.`)}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRotateConfirm(null)} className="px-3 py-1.5 rounded-xl border font-bold">{t('Cancel', 'إلغاء')}</button>
              <button type="button" onClick={() => void handleRotate(rotateConfirm)} className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-black">{t('Rotate', 'تدوير')}</button>
            </div>
          </div>
        </div>
      )}

      {unlinkConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2 font-bold text-sm"><Unlink className="w-4 h-4 text-rose-500" /><span>{t('Confirm Unlink Domain', 'تأكيد فك ربط النطاق')}</span></div>
            <p>{t(`Detach "${unlinkConfirm.domain}" and fall back to your protected subdomain.`, `فك ربط "${unlinkConfirm.domain}" والعودة إلى النطاق الفرعي المحمي.`)}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setUnlinkConfirm(null)} className="px-3 py-1.5 rounded-xl border font-bold">{t('Cancel', 'إلغاء')}</button>
              <button type="button" onClick={() => void handleUnlinkDomain(unlinkConfirm)} className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold">{t('Unlink', 'فك الربط')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

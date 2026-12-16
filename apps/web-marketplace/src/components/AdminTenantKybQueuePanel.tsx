'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { PgKybQueueEntry } from '../lib/pgPlatformBridge';
import { useTrucker } from '../context/TruckerContext';

export function AdminTenantKybQueuePanel() {
  const { t, authFetch } = useTrucker();
  const [items, setItems] = useState<PgKybQueueEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/v2/admin/kyb/queue');
      if (!res.ok) return;
      const data = (await res.json()) as { items?: PgKybQueueEntry[] };
      setItems(Array.isArray(data.items) ? data.items : []);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const handleReview = async (
    slug: string,
    payload: {
      decision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED' | 'UNVERIFIED_DRAFT';
      doc_id?: string;
      doc_status?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REJECTED';
    }
  ) => {
    setBusySlug(slug);
    setBanner(null);
    try {
      const res = await authFetch(`/v2/admin/kyb/${encodeURIComponent(slug)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          reviewer_note: notes[slug] || '',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({ kind: 'err', text: data?.detail || t('Review action failed.', 'تعذر تنفيذ إجراء المراجعة.') });
        return;
      }
      setBanner({
        kind: 'ok',
        text: t(
          `Updated KYB dossier for ${slug} -> ${data.kyb_status}.`,
          `تم تحديث حالة التوثيق للمؤسسة ${slug} إلى ${data.kyb_status}.`
        ),
      });
      await loadQueue();
    } finally {
      setBusySlug(null);
    }
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-amber-500" />
            <span>{t('Tenant KYB & Official Document Approval Queue', 'طابور اعتماد الوثائق والتراخيص الرسمية للمؤسسات')}</span>
          </h2>
          <p className="text-xs theme-muted">
            {t(
              'Only tenants approved here display the public "Approved" (معتمد رسمياً) stamp on their subdomain and the marketplace.',
              'فقط المؤسسات المعتمدة من هنا تحصل على ختم "معتمد رسمياً" العام على نطاقها الفرعي وفي السوق.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadQueue()}
          className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('Refresh Queue', 'تحديث الطابور')}</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-xl text-xs font-bold border ${
            banner.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400'
          }`}
        >
          {banner.text}
        </div>
      )}

      {items.length === 0 && !loading ? (
        <div className="theme-card rounded-2xl p-6 text-xs theme-muted">
          {t('No tenant KYB dossiers found.', 'لا توجد ملفات توثيق مؤسسات حالياً.')}
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((entry) => {
            const docs = entry.kyb_dossier?.documents || [];
            const isApproved = entry.kyb_status === 'APPROVED';
            return (
              <div key={entry.tenant_slug} className="theme-card rounded-2xl p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="font-bold text-amber-600 dark:text-amber-400">{entry.tenant_slug}.trucker-ye.online</span>
                      <span>·</span>
                      <span>{entry.tenant_type}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isApproved
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : entry.kyb_status === 'SUBMITTED_UNDER_REVIEW'
                              ? 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                              : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {entry.kyb_status}
                      </span>
                    </div>
                    <div className="text-sm font-extrabold">
                      {t(entry.name_en, entry.name_ar)}
                    </div>
                    {entry.kyb_dossier?.reviewed_by && (
                      <div className="text-[11px] theme-muted font-mono">
                        {t('Last reviewed by:', 'آخر مراجعة بواسطة:')} {entry.kyb_dossier.reviewed_by}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`https://${entry.tenant_slug}.trucker-ye.online/`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] font-bold inline-flex items-center gap-1"
                    >
                      <span>{t('Visit Subdomain', 'زيارة النطاق')}</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {/* Uploaded Legal Documents */}
                {docs.length > 0 ? (
                  <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                    {docs.map((doc) => (
                      <div
                        key={doc.id}
                        className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold">{doc.doc_type} · #{doc.document_number}</div>
                          <div className="text-[11px] theme-muted">
                            {doc.issuing_authority} {doc.expiry_date ? `· Exp: ${doc.expiry_date}` : ''} · {doc.status}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {doc.file_url && (
                            <a
                              href={doc.file_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] font-bold inline-flex items-center gap-1"
                            >
                              <span>{t('Inspect', 'معاينة')}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={busySlug === entry.tenant_slug}
                            onClick={() => handleReview(entry.tenant_slug, { doc_id: doc.id, doc_status: 'APPROVED' })}
                            className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-bold cursor-pointer"
                          >
                            {t('OK', 'مقبول')}
                          </button>
                          <button
                            type="button"
                            disabled={busySlug === entry.tenant_slug}
                            onClick={() => handleReview(entry.tenant_slug, { doc_id: doc.id, doc_status: 'CHANGES_REQUESTED' })}
                            className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-400 font-bold cursor-pointer"
                          >
                            {t('Fix', 'تعديل')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] theme-muted pt-1">
                    {t('No legal documents uploaded yet.', 'لم يتم رفع وثائق قانونية بعد.')}
                  </div>
                )}

                {/* Overall Decision Controls */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-[var(--border-subtle)]">
                  <input
                    value={notes[entry.tenant_slug] ?? entry.kyb_dossier?.reviewer_note ?? ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [entry.tenant_slug]: e.target.value }))}
                    placeholder={t('Compliance decision note for tenant...', 'ملاحظة الاعتماد أو التعديل للمؤسسة...')}
                    className="theme-input flex-1 rounded-xl px-3 py-2 text-xs"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busySlug === entry.tenant_slug}
                      onClick={() => handleReview(entry.tenant_slug, { decision: 'APPROVED' })}
                      className="px-3 py-2 rounded-xl bg-emerald-500 text-slate-950 font-extrabold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{t('Approve', 'اعتماد رسمي')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busySlug === entry.tenant_slug}
                      onClick={() => handleReview(entry.tenant_slug, { decision: 'CHANGES_REQUESTED' })}
                      className="px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400 font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>{t('Request Changes', 'طلب تعديل')}</span>
                    </button>
                    {isApproved ? (
                      <button
                        type="button"
                        disabled={busySlug === entry.tenant_slug}
                        onClick={() => handleReview(entry.tenant_slug, { decision: 'UNVERIFIED_DRAFT' })}
                        className="px-3 py-2 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{t('Revoke', 'سحب الاعتماد')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busySlug === entry.tenant_slug}
                        onClick={() => handleReview(entry.tenant_slug, { decision: 'REJECTED' })}
                        className="px-3 py-2 rounded-xl border border-rose-500/40 text-rose-600 dark:text-rose-400 font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 hidden" />
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{t('Reject', 'رفض')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

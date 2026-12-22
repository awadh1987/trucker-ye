'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  FileText,
  Send,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  getKybDocumentChecklist,
  resolveFieldPlaceholders,
  resolveWorkspaceActionCapabilities,
  type TenantKybDossier,
  type TenantKybStatus,
  type TenantPublicProfile,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { ObsidianSelect } from './ObsidianSelect';

interface TenantKybVerificationPanelProps {
  tenant: TenantPublicProfile;
  initialDossier?: TenantKybDossier | null;
  onDossierUpdated?: (dossier: TenantKybDossier) => void;
}

const STATUS_META: Record<
  TenantKybStatus,
  { en: string; ar: string; tone: string }
> = {
  UNVERIFIED_DRAFT: {
    en: 'Pending Verification (Draft)',
    ar: 'قيد التجهيز — غير معتمد بعد',
    tone: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  },
  SUBMITTED_UNDER_REVIEW: {
    en: 'Submitted — Under Platform Review',
    ar: 'تم الإرسال — قيد مراجعة إدارة المنصة',
    tone: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400',
  },
  CHANGES_REQUESTED: {
    en: 'Changes Requested by Reviewer',
    ar: 'مطلوب تعديل أو استكمال الوثائق',
    tone: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400',
  },
  APPROVED: {
    en: 'Approved (Officially Verified)',
    ar: 'معتمد رسمياً من المنصة',
    tone: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  },
  REJECTED: {
    en: 'Verification Rejected',
    ar: 'مرفوض — يرجى تصحيح الوثائق',
    tone: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400',
  },
};

export function TenantKybVerificationPanel({
  tenant,
  initialDossier,
  onDossierUpdated,
}: TenantKybVerificationPanelProps) {
  const { t, locale, authFetch, user } = useTrucker();
  const fieldPlaceholders = useMemo(
    () =>
      resolveFieldPlaceholders(
        tenant.tenant_type || user?.tenant_type,
        undefined,
        locale === 'ar',
        tenant.slug
      ),
    [tenant.tenant_type, user?.tenant_type, locale, tenant.slug]
  );
  const userAccess = useMemo(
    () =>
      resolveWorkspaceActionCapabilities(
        tenant.tenant_type || user?.tenant_type,
        user?.role,
        user?.active_role
      ),
    [tenant.tenant_type, user?.tenant_type, user?.role, user?.active_role]
  );
  const checklist = useMemo(
    () => getKybDocumentChecklist(tenant.tenant_type),
    [tenant.tenant_type]
  );

  const [dossier, setDossier] = useState<TenantKybDossier>(
    initialDossier ||
    tenant.kyb_dossier || {
      kyb_status: tenant.kyb_status || (tenant.kyc_verified ? 'APPROVED' : 'UNVERIFIED_DRAFT'),
      documents: [],
    }
  );

  const [docType, setDocType] = useState<string>(checklist[0]?.doc_type || 'COMMERCIAL_REGISTRATION');
  const [customDocTypeLabel, setCustomDocTypeLabel] = useState('');
  const [docNumber, setDocNumber] = useState('');
  const [issuingAuthority, setIssuingAuthority] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const primaryColor = tenant.branding?.primary_color || '#d97706';
  const statusInfo = STATUS_META[dossier.kyb_status] || STATUS_META.UNVERIFIED_DRAFT;
  const docByType = useMemo(() => {
    const map = new Map<string, (typeof dossier.documents)[number]>();
    for (const d of dossier.documents || []) {
      map.set(d.doc_type, d);
    }
    return map;
  }, [dossier.documents]);

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccess.canManageKyb) {
      setFeedback({
        kind: 'err',
        text: t('Read-only role cannot upload KYB documents.', 'الدور الحالي للقراءة فقط ولا يسمح برفع وثائق التوثيق.'),
      });
      return;
    }
    if (!docNumber.trim()) return;
    setUploading(true);
    setFeedback(null);
    try {
      const fd = new FormData();
      fd.append('tenant_slug', tenant.slug);
      fd.append('doc_type', docType === 'OTHER' && customDocTypeLabel.trim() ? `OTHER:${customDocTypeLabel.trim()}` : docType);
      fd.append('document_number', docNumber.trim());
      fd.append('issuing_authority', issuingAuthority.trim() || 'Official Authority');
      if (issueDate) fd.append('issue_date', issueDate);
      if (expiryDate) fd.append('expiry_date', expiryDate);
      if (selectedFile) fd.append('file', selectedFile);

      const res = await authFetch('/v2/tenant-portal/kyb/document', {
        method: 'POST',
        headers: { 'X-Tenant-Slug': tenant.slug },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: data?.detail || t('Could not upload legal document.', 'تعذر رفع الوثيقة القانونية.'),
        });
        return;
      }
      if (data.kyb_dossier) {
        setDossier(data.kyb_dossier);
        onDossierUpdated?.(data.kyb_dossier);
      }
      setDocNumber('');
      setIssuingAuthority('');
      setIssueDate('');
      setExpiryDate('');
      setSelectedFile(null);
      setFeedback({
        kind: 'ok',
        text: t(
          'Legal document saved to your tenant KYB dossier.',
          'تم حفظ الوثيقة القانونية في ملف التوثيق الخاص بمؤسستك.'
        ),
      });
    } catch {
      setFeedback({
        kind: 'err',
        text: t('Connection error uploading document.', 'خطأ في الاتصال أثناء رفع الوثيقة.'),
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitDossier = async () => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/tenant-portal/kyb/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Tenant-Slug': tenant.slug },
        body: JSON.stringify({ tenant_slug: tenant.slug }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({
          kind: 'err',
          text: data?.detail || t('Could not submit dossier.', 'تعذر إرسال ملف التوثيق.'),
        });
        return;
      }
      if (data.kyb_dossier) {
        setDossier(data.kyb_dossier);
        onDossierUpdated?.(data.kyb_dossier);
      }
      setFeedback({
        kind: 'ok',
        text: t(
          'KYB dossier submitted! Platform Admins have been notified for approval review.',
          'تم إرسال ملف التوثيق بنجاح! تم إشعار إدارة المنصة لمراجعته واعتماده.'
        ),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-6 min-w-0 overflow-x-hidden">
      {/* Status Banner */}
      <div className="lightable-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0 overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 min-w-0">
          <div className="space-y-1.5 min-w-0 flex-1">
            <h2 className="text-lg font-extrabold flex items-start sm:items-center gap-2 break-words">
              <FileCheck2 className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" style={{ color: primaryColor }} />
              <span className="min-w-0 break-words">{t('Legal & Official KYB Verification', 'التوثيق القانوني والتراخيص الرسمية (KYB)')}</span>
            </h2>
            <p className="text-xs theme-muted max-w-2xl break-words">
              {t(
                'Upload your official commercial registrations, licenses, and government certificates. Once approved by Platform Admin, your organization receives the public "Approved" (معتمد رسمياً) stamp across your subdomain and the marketplace.',
                'ارفع سجلك التجاري وتراخيصك وشهاداتك الحكومية الرسمية. فور مراجعتها واعتمادها من إدارة المنصة، ستحصل مؤسستك على ختم "معتمد رسمياً" على نطاقها الفرعي وفي السوق العام.'
              )}
            </p>
          </div>
          <span className={`px-3.5 py-2 rounded-xl text-xs font-extrabold border inline-flex items-center gap-1.5 shrink-0 self-start max-w-full ${statusInfo.tone}`}>
            {dossier.kyb_status === 'APPROVED' ? (
              <ShieldCheck className="w-4 h-4" />
            ) : dossier.kyb_status === 'CHANGES_REQUESTED' || dossier.kyb_status === 'REJECTED' ? (
              <ShieldAlert className="w-4 h-4" />
            ) : (
              <Clock className="w-4 h-4" />
            )}
            <span>{t(statusInfo.en, statusInfo.ar)}</span>
          </span>
        </div>

        {dossier.reviewer_note && (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-300 space-y-1">
            <div className="font-extrabold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{t('Platform Reviewer Feedback', 'ملاحظات مراجع التوثيق في المنصة')}</span>
            </div>
            <div>{dossier.reviewer_note}</div>
          </div>
        )}

        {feedback && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${feedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400'
              }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Role-Specific Document Checklist */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 pt-1">
          {checklist.map((item) => {
            const uploaded = docByType.get(item.doc_type);
            return (
              <div
                key={item.doc_type}
                className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-xs space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold">{t(item.label_en, item.label_ar)}</div>
                  {uploaded ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${uploaded.status === 'APPROVED'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                        : uploaded.status === 'CHANGES_REQUESTED' || uploaded.status === 'REJECTED'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                          : 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                        }`}
                    >
                      {uploaded.status}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400 shrink-0">
                      {item.required ? t('Required', 'مطلوب') : t('Optional', 'اختياري')}
                    </span>
                  )}
                </div>
                <p className="text-[11px] theme-muted">{t(item.hint_en, item.hint_ar)}</p>
                {uploaded && (
                  <div className="font-mono text-[11px] pt-1 text-emerald-700 dark:text-emerald-400" dir="ltr">
                    #{uploaded.document_number}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Upload Form & Submitted Documents */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <form onSubmit={handleUploadDoc} className="lg:col-span-5 min-w-0 lightable-card rounded-3xl p-5 sm:p-6 space-y-4 text-xs">
          <h3 className="text-base font-extrabold flex items-center gap-2">
            <Upload className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
            <span>{t('Upload Official Certificate / License', 'رفع شهادة أو ترخيص رسمي')}</span>
          </h3>

          <div className="space-y-3">
            <div>
              <label className="font-semibold block mb-1">{t('Document Type *', 'نوع الوثيقة *')}</label>
              <ObsidianSelect
                value={docType}
                onChange={(val) => setDocType(val)}
                locale={locale}
                allowOther
                customValue={customDocTypeLabel}
                onCustomValueChange={setCustomDocTypeLabel}
                otherLabelEn="Other (Custom Certificate / Permit)"
                otherLabelAr="أخرى (شهادة أو تصريح مخصص)"
                customPlaceholder={t(
                  'Enter custom legal document type...',
                  'أدخل نوع الوثيقة القانونية المخصصة...'
                )}
                options={checklist.map((item) => ({
                  value: item.doc_type,
                  label: t(item.label_en, item.label_ar),
                }))}
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">{t('License / Certificate Number *', 'رقم السجل / الترخيص *')}</label>
              <input
                required
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                placeholder={fieldPlaceholders.kybDocNumber}
                dir="ltr"
                className="theme-input w-full rounded-xl px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="font-semibold block mb-1">{t('Issuing Government Authority *', 'الجهة الحكومية المصدرة *')}</label>
              <input
                required
                value={issuingAuthority}
                onChange={(e) => setIssuingAuthority(e.target.value)}
                placeholder={fieldPlaceholders.kybAuthority}
                className="theme-input w-full rounded-xl px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">{t('Issue Date', 'تاريخ الإصدار')}</label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">{t('Expiry Date', 'تاريخ الانتهاء')}</label>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  dir="ltr"
                  className="theme-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="font-semibold block mb-1">{t('Scan File (PDF / PNG / JPG / WebP)', 'ملف الوثيقة (PDF أو صورة)')}</label>
              <input
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="theme-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={uploading || !userAccess.canManageKyb}
            className="w-full py-2.5 rounded-xl text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            {!userAccess.canManageKyb
              ? t('Read-Only Role — Upload Disabled', 'للقراءة فقط — الرفع معطل')
              : uploading
                ? t('Uploading...', 'جاري الرفع...')
                : t('Save Document to Dossier', 'حفظ الوثيقة في الملف')}
          </button>
        </form>

        {/* Uploaded Documents & Submit CTA */}
        <div className="lg:col-span-7 min-w-0 lightable-card rounded-3xl p-5 sm:p-6 space-y-4 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold flex items-center gap-2">
                <FileText className="w-4 h-4" style={{ color: primaryColor }} />
                <span>{t('Uploaded Legal Documents', 'الوثائق القانونية المرفوعة')}</span>
              </h3>
              <span className="font-mono text-xs theme-muted">{(dossier.documents || []).length}</span>
            </div>

            {(dossier.documents || []).length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] p-6 text-xs theme-muted">
                {t(
                  'No official documents uploaded yet. Upload your required certificates on the left, then submit your dossier for Platform Admin approval.',
                  'لم يتم رفع وثائق رسمية بعد. ارفع التراخيص المطلوبة ثم أرسل ملف التوثيق لموافقة إدارة المنصة.'
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {(dossier.documents || []).map((doc) => {
                  const meta = checklist.find((c) => c.doc_type === doc.doc_type);
                  return (
                    <div
                      key={doc.id}
                      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs min-w-0"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="font-bold break-words">
                          {meta ? t(meta.label_en, meta.label_ar) : doc.doc_type}
                        </div>
                        <div className="font-mono theme-muted break-all" dir="ltr">
                          #{doc.document_number} · {doc.issuing_authority}
                          {doc.expiry_date ? ` · Exp: ${doc.expiry_date}` : ''}
                        </div>
                        {doc.reviewer_note && (
                          <div className="text-rose-600 dark:text-rose-400 font-semibold break-words">
                            {t('Reviewer:', 'المراجع:')} {doc.reviewer_note}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${doc.status === 'APPROVED'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            : doc.status === 'CHANGES_REQUESTED' || doc.status === 'REJECTED'
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                              : 'bg-sky-500/15 text-sky-700 dark:text-sky-400'
                            }`}
                        >
                          {doc.status}
                        </span>
                        {doc.file_url && (
                          <a
                            href={doc.file_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] font-bold inline-flex items-center gap-1 hover:border-amber-500/60"
                          >
                            <span>{t('View', 'عرض')}</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs theme-muted">
              {dossier.kyb_status === 'APPROVED'
                ? t('Your dossier is officially approved.', 'ملفك القانوني معتمد رسمياً.')
                : t(
                  'Ready for Platform Admin compliance review?',
                  'هل الوثائق جاهزة لمراجعة إدارة المنصة والاعتماد؟'
                )}
            </span>
            <button
              type="button"
              disabled={submitting || !userAccess.canManageKyb || (dossier.documents || []).length === 0}
              onClick={handleSubmitDossier}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {!userAccess.canManageKyb
                  ? t('Read-Only Role', 'للقراءة فقط')
                  : submitting
                    ? t('Submitting...', 'جاري الإرسال...')
                    : t('Submit Dossier for Platform Approval', 'إرسال ملف التوثيق للاعتماد')}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

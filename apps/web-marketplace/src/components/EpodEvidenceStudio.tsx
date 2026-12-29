'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileCheck2,
  FileText,
  Image as ImageIcon,
  PenTool,
  Trash2,
  Upload,
  AlertCircle,
} from 'lucide-react';
import type { DocumentCategory, ShipmentDocumentRecord } from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';
import { DynamicCustomFieldsPanel } from './DynamicCustomFieldsPanel';
import { WeighbridgeScaleTicketCard } from './WeighbridgeScaleTicketCard';

interface EpodEvidenceStudioProps {
  shipmentId: string;
  documents: ShipmentDocumentRecord[];
  readOnly?: boolean;
  onUploaded?: (doc: ShipmentDocumentRecord) => void;
}

const DOC_CATEGORIES: { key: DocumentCategory; en: string; ar: string }[] = [
  { key: 'EBOL', en: 'eBOL (Bill of Lading)', ar: 'بوليصة شحن إلكترونية' },
  { key: 'EPOD', en: 'ePOD (Proof of Delivery)', ar: 'إثبات التسليم ePOD' },
  { key: 'SEAL_PHOTO', en: 'Container Seal', ar: 'صورة ختم الحاوية' },
  { key: 'LOADING_PHOTO', en: 'Loading Photo', ar: 'صورة التحميل' },
  { key: 'UNLOADING_PHOTO', en: 'Unloading Photo', ar: 'صورة التفريغ' },
  { key: 'DAMAGE_CLAIM', en: 'Damage / Exception', ar: 'توثيق تلف / ملاحظة' },
];

export function EpodEvidenceStudio({
  shipmentId,
  documents,
  readOnly = false,
  onUploaded,
}: EpodEvidenceStudioProps) {
  const { t, authFetch, user } = useTrucker();
  const [studioTab, setStudioTab] = useState<'EVIDENCE' | 'WEIGHBRIDGE' | 'CUSTOM_FIELDS'>('EVIDENCE');
  const [category, setCategory] = useState<DocumentCategory>('EPOD');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [signerName, setSignerName] = useState<string>(user?.full_name_en || '');
  const [notes, setNotes] = useState<string>('');
  const [hasSignature, setHasSignature] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [successMsg, setSuccessMsg] = useState<string>('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (user?.full_name_en && !signerName) {
      setSignerName(user.full_name_en);
    }
  }, [user?.full_name_en, signerName]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleFileChange = (file: File | null) => {
    setErrorMsg('');
    if (!file) {
      setSelectedFile(null);
      setPreviewUrl('');
      return;
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setErrorMsg(
        t(
          'Unsupported format. Please upload JPEG, PNG, WebP, or PDF (max 4 MB).',
          'صيغة الملف غير مدعومة. يرجى رفع JPEG أو PNG أو WebP أو PDF (بحد أقصى 4 ميجابايت).'
        )
      );
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setErrorMsg(t('File exceeds the 4 MB size limit.', 'حجم الملف يتجاوز الحد الأقصى (4 ميجابايت).'));
      return;
    }
    setSelectedFile(file);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (file.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(file));
    } else {
      setPreviewUrl('');
    }
  };

  // HTML5 Canvas Digital Signature Pad pointer helpers
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    drawingRef.current = true;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    setHasSignature(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if pointer already released
    }
  };

  const clearSignature = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasSignature(false);
  };

  const canvasToPngBlob = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const canvas = canvasRef.current;
      if (!canvas || !hasSignature) {
        resolve(null);
        return;
      }
      // Composite white background so transparent signature stays crisp across dark/light themes
      const exportCanvas = document.createElement('canvas');
      exportCanvas.width = canvas.width;
      exportCanvas.height = canvas.height;
      const ctx = exportCanvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);
      ctx.drawImage(canvas, 0, 0);
      exportCanvas.toBlob((blob) => resolve(blob), 'image/png');
    });

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (!selectedFile && !hasSignature) {
      setErrorMsg(
        t(
          'Attach a cargo photo/PDF or sign the digital ePOD pad before submitting.',
          'أرفق صورة شحنة/ملف PDF أو وقّع في لوحة التوقيع الرقمي قبل الإرسال.'
        )
      );
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('category', category);
      formData.append('signer_name', signerName.trim());
      formData.append('notes', notes.trim());

      const sigBlob = await canvasToPngBlob();
      if (selectedFile) {
        formData.append('file', selectedFile, selectedFile.name);
      } else if (sigBlob) {
        formData.append('file', sigBlob, `epod-signature-${Date.now()}.png`);
      }
      if (sigBlob && selectedFile) {
        formData.append('signature', sigBlob, `signature-${Date.now()}.png`);
      }

      const res = await authFetch(`/v2/shipments/${encodeURIComponent(shipmentId)}/documents`, {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.detail || t('Could not upload document.', 'تعذر رفع المستند.'));
        return;
      }

      setSuccessMsg(
        t(
          'Evidence uploaded and recorded in the shipment audit trail.',
          'تم رفع المستند وتوثيقه في سجل تدقيق الشحنة بنجاح.'
        )
      );
      setSelectedFile(null);
      setPreviewUrl('');
      setNotes('');
      clearSignature();
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (data?.document) {
        onUploaded?.(data.document as ShipmentDocumentRecord);
      }
    } catch {
      setErrorMsg(t('Network error uploading evidence.', 'خطأ في الاتصال أثناء رفع المستند.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="lightable-card rounded-2xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-amber-500 shrink-0" />
            <span>
              {t('eBOL, ePOD & Photo Evidence Studio', 'استوديو بوليصة الشحن وإثبات التسليم والصور')}
            </span>
          </h2>
          <p className="text-xs theme-muted mt-0.5">
            {t(
              'Verified loading/unloading photos, seal records, PDF bills of lading, and digital consignee signatures.',
              'صور التحميل والتفريغ الموثقة، أختام الحاويات، بوالص الشحن، وتوقيعات الاستلام الرقمية.'
            )}
          </p>
        </div>
        <span className="font-mono text-xs theme-muted tabular-nums">
          {documents.length} {t('files verified', 'ملفات موثقة')}
        </span>
      </div>

      {/* Wave 2 Sub-Navigation: Evidence | IoT Weighbridge 80T | Custom Fields */}
      <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
        {(
          [
            ['EVIDENCE', t('eBOL / ePOD Evidence', 'المستندات والتوقيع')],
            ['WEIGHBRIDGE', t('IoT Weighbridge & Scale Ticket Verification', 'قبان 80 طن وتذكرة الوزن')],
            ['CUSTOM_FIELDS', t('Dynamic Custom Fields', 'الحقول المخصصة')],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setStudioTab(id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              studioTab === id
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-300'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-amber-200 hover:border-amber-500/30'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {studioTab === 'WEIGHBRIDGE' && (
        <WeighbridgeScaleTicketCard shipmentId={shipmentId} />
      )}

      {studioTab === 'CUSTOM_FIELDS' && (
        <DynamicCustomFieldsPanel entityType="SHIPMENT" recordId={shipmentId} readOnly={readOnly} />
      )}

      {/* Upload + Digital Signature Composer */}
      {studioTab === 'EVIDENCE' && !readOnly && (
        <form
          onSubmit={handleUpload}
          className="pt-4 border-t border-[var(--border-subtle)] space-y-4"
        >
          <div className="flex flex-wrap gap-2">
            {DOC_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCategory(cat.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                  category === cat.key
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'border theme-surface theme-muted hover:text-[var(--text-primary)]'
                }`}
              >
                {t(cat.en, cat.ar)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Photo / PDF File Uploader */}
            <div className="space-y-2.5">
              <label className="text-xs font-semibold block">
                {t('Cargo Photo or PDF Document (Max 4 MB)', 'صورة الشحنة أو مستند PDF (بحد أقصى 4 ميجابايت)')}
              </label>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFileChange(e.dataTransfer.files?.[0] || null);
                }}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-dashed border-[var(--border-subtle)] theme-surface p-4 text-center cursor-pointer hover:border-amber-500/70 transition-colors space-y-2"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                />
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={t('Upload preview', 'معاينة الصورة')}
                    className="mx-auto max-h-36 rounded-lg object-cover border border-[var(--border-subtle)]"
                  />
                ) : selectedFile ? (
                  <div className="py-4 flex flex-col items-center gap-1.5 text-xs">
                    <FileText className="w-7 h-7 text-amber-500" />
                    <span className="font-mono font-bold">{selectedFile.name}</span>
                    <span className="theme-muted">
                      {(selectedFile.size / 1024).toFixed(1)} KB
                    </span>
                  </div>
                ) : (
                  <div className="py-5 flex flex-col items-center gap-1.5 text-xs theme-muted">
                    <Upload className="w-6 h-6 text-amber-500" />
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t('Click or drop photo / PDF here', 'انقر أو اسحب الصورة أو ملف PDF هنا')}
                    </span>
                    <span>JPEG · PNG · WebP · PDF</span>
                  </div>
                )}
              </div>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t(
                  'Seal number, pallet count, or checkpoint note...',
                  'رقم الختم، عدد الطبليات، أو ملاحظة التحميل...'
                )}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-xs"
              />
            </div>

            {/* Digital ePOD Signature Pad */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold flex items-center gap-1.5">
                  <PenTool className="w-3.5 h-3.5 text-amber-500" />
                  <span>
                    {t('Digital ePOD Signature Pad (Touch / Mouse)', 'لوحة التوقيع الرقمي لإثبات التسليم')}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={clearSignature}
                  className="text-xs theme-muted hover:text-rose-500 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('Clear', 'مسح')}</span>
                </button>
              </div>
              <div className="rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-slate-100/90 dark:bg-slate-200/90">
                <canvas
                  ref={canvasRef}
                  width={480}
                  height={150}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="w-full h-[140px] touch-none cursor-crosshair block"
                />
              </div>
              <input
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                placeholder={t('Consignee or Driver Signer Name', 'اسم الموقّع (المستلم أو السائق)')}
                className="theme-input w-full rounded-xl px-3.5 py-2.5 text-xs"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/15 text-emerald-500 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-extrabold text-xs whitespace-nowrap inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>
                {submitting
                  ? t('Uploading Evidence...', 'جاري رفع المستند...')
                  : t('Upload & Attach to Shipment', 'رفع وإرفاق بالشحنة')}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Uploaded Documents Gallery */}
      {studioTab === 'EVIDENCE' && (documents.length === 0 ? (
        <div className="py-6 text-center text-xs theme-muted border-t border-[var(--border-subtle)]">
          {t(
            'No eBOL, ePOD, or cargo inspection photos attached yet.',
            'لم يتم إرفاق بوالص شحن أو صور تحميل بعد.'
          )}
        </div>
      ) : (
        <div className="pt-4 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {documents.map((doc) => {
            const isPdf = doc.mimeType === 'application/pdf' || doc.fileUrl.endsWith('.pdf');
            return (
              <article
                key={doc.id}
                className="rounded-xl border border-[var(--border-subtle)] theme-surface overflow-hidden flex flex-col"
              >
                <div className="h-36 bg-slate-950/30 relative flex items-center justify-center overflow-hidden">
                  {isPdf ? (
                    <a
                      href={doc.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex flex-col items-center gap-2 text-xs text-amber-500 font-bold"
                    >
                      <FileText className="w-9 h-9" />
                      <span>{t('Open PDF Document', 'فتح مستند PDF')}</span>
                    </a>
                  ) : (
                    <img
                      src={doc.fileUrl}
                      alt={doc.fileName}
                      className="w-full h-full object-cover"
                    />
                  )}
                  <span className="absolute top-2 start-2 px-2 py-0.5 rounded bg-slate-950/85 text-amber-400 font-mono text-[10px] font-bold">
                    {doc.category}
                  </span>
                </div>

                <div className="p-3.5 space-y-1.5 text-xs flex-1 flex flex-col justify-between">
                  <div className="space-y-1">
                    <div className="font-bold truncate flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="truncate">{doc.fileName}</span>
                    </div>
                    {doc.notes && <p className="theme-muted leading-relaxed">{doc.notes}</p>}
                  </div>

                  {doc.signatureUrl && (
                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1">
                      <div className="text-[11px] font-semibold text-emerald-500">
                        {t('Signed ePOD:', 'توقيع الاستلام:')} {doc.signerName || doc.uploadedByName}
                      </div>
                      <img
                        src={doc.signatureUrl}
                        alt={t('Digital ePOD signature', 'توقيع إثبات التسليم')}
                        className="h-12 w-full object-contain rounded border border-[var(--border-subtle)] bg-slate-100/90 dark:bg-slate-200/90"
                      />
                    </div>
                  )}

                  <div className="pt-2 text-[11px] theme-muted flex items-center justify-between gap-2">
                    <span className="truncate">
                      {doc.uploadedByName} · {doc.uploadedByRole}
                    </span>
                    <span className="font-mono shrink-0 tabular-nums" dir="ltr">
                      {new Date(doc.uploadedAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ))}
    </section>
  );
}

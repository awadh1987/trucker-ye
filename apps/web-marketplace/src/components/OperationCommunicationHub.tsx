'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Lock,
  LogIn,
  Mail,
  MessageCircle,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import {
  buildWhatsAppDeepLink,
  type ChatAttachmentCategory,
  type OperationAttachmentRecord,
  type OperationChatMessage,
  type OperationType,
} from '@trucker-os/shared-contracts';
import { useTrucker } from '../context/TruckerContext';

interface OperationCommunicationHubProps {
  operationId: string;
  operationType?: OperationType;
  operationRef: string;
  routeLabel?: string;
  partnerPhone?: string;
  partnerEmail?: string;
  trackingToken?: string;
  compact?: boolean;
}

const ATTACHMENT_CATEGORIES: { key: ChatAttachmentCategory; en: string; ar: string }[] = [
  { key: 'CARGO_PHOTO', en: 'Cargo / Seal Photo', ar: 'صورة البضاعة / الختم' },
  { key: 'CAMERA_CAPTURE', en: 'Live Camera Photo', ar: 'التقاط كاميرا مباشر' },
  { key: 'EBOL', en: 'eBOL (Bill of Lading)', ar: 'بوليصة شحن eBOL' },
  { key: 'EPOD', en: 'ePOD (Proof of Delivery)', ar: 'إثبات تسليم ePOD' },
  { key: 'RATE_CONFIRMATION', en: 'Rate Confirmation PDF', ar: 'تأكيد السعر PDF' },
  { key: 'INVOICE', en: 'Invoice / Settlement PDF', ar: 'فاتورة / تسوية PDF' },
  { key: 'CUSTOMS_PERMIT', en: 'Customs / Border Permit', ar: 'تصريح جمركي / حدودي' },
  { key: 'LUMPER_RECEIPT', en: 'Lumper / Scale Receipt', ar: 'إيصال ميزان / تفريغ' },
  { key: 'GENERAL_PDF', en: 'General Document PDF', ar: 'مستند عام PDF' },
];

const STRUCTURED_CHIPS: {
  kind: NonNullable<OperationChatMessage['structuredChip']>['kind'];
  labelEn: string;
  labelAr: string;
  value: string;
  messageEn: string;
  messageAr: string;
}[] = [
  {
    kind: 'STATUS_UPDATE',
    labelEn: 'Arrived at Pickup',
    labelAr: 'الوصول لنقطة التحميل',
    value: 'AT_PICKUP',
    messageEn: 'Arrived inside the 0.5-mile pickup geofence and queued at loading dock.',
    messageAr: 'تم الوصول داخل نطاق نقطة التحميل 0.5 ميل والوقوف على رصيف الشحن.',
  },
  {
    kind: 'ETA_UPDATE',
    labelEn: 'ETA +2h On-Time',
    labelAr: 'الوصول خلال ساعتين',
    value: 'ETA 2h',
    messageEn: 'Corridor highway clear — updated ETA is approximately 2 hours to destination.',
    messageAr: 'الطريق سالك — الوقت المتوقع للوصول حوالي ساعتين إلى الوجهة.',
  },
  {
    kind: 'DETENTION_ALERT',
    labelEn: 'Customs / Dock Hold +1h',
    labelAr: 'تأخير جمركي / رصيف +1 ساعة',
    value: 'HOLD +60m',
    messageEn: 'Detention alert: experiencing ~60 minute inspection queue at checkpoint/dock.',
    messageAr: 'تنبيه تأخير: انتظار قرابة 60 دقيقة في طابور التفتيش / الرصيف.',
  },
  {
    kind: 'FUEL_ADVANCE',
    labelEn: '40% Fuel Advance Ready',
    labelAr: 'طلب سلفة وقود 40%',
    value: 'FUEL 40%',
    messageEn: 'eBOL & loading photos attached — ready to draw the 40%-capped fuel advance.',
    messageAr: 'تم إرفاق البوليصة وصور التحميل — جاهز لصرف سلفة الوقود ضمن حد 40%.',
  },
  {
    kind: 'EPOD_READY',
    labelEn: 'ePOD Signed & Ready',
    labelAr: 'توقيع ePOD مكتمل',
    value: 'EPOD OK',
    messageEn: 'Cargo unloaded safely and signed ePOD uploaded to the operation vault.',
    messageAr: 'تم تفريغ الشحنة بسلام ورفع إيصال التسليم الموقع ePOD في خزنة المستندات.',
  },
];

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatClock(iso: string, locale: 'ar' | 'en'): string {
  try {
    return new Date(iso).toLocaleTimeString(locale === 'ar' ? 'ar-YE' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function OperationCommunicationHub({
  operationId,
  operationType = 'SHIPMENT',
  operationRef,
  routeLabel,
  partnerPhone = '+967771234567',
  partnerEmail = 'dispatch@al-saeed-overland.ye',
  trackingToken,
  compact = false,
}: OperationCommunicationHubProps) {
  const { locale, t, authFetch, user, authLoading } = useTrucker();
  const pathname = usePathname();
  const isAuthenticated = Boolean(user && !authLoading);
  const loginHref = pathname ? `/login?next=${encodeURIComponent(pathname)}` : '/login';

  const [activeTab, setActiveTab] = useState<'CHAT' | 'VAULT'>('CHAT');
  const [messages, setMessages] = useState<OperationChatMessage[]>([]);
  const [attachments, setAttachments] = useState<OperationAttachmentRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [sseConnected, setSseConnected] = useState<boolean>(false);
  const [sourceHighlighted, setSourceHighlighted] = useState<boolean>(false);
  const sectionRootRef = useRef<HTMLElement | null>(null);

  // Composer state
  const [draftText, setDraftText] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<ChatAttachmentCategory>('CARGO_PHOTO');
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [stagedPreview, setStagedPreview] = useState<string>('');
  const [stagedSource, setStagedSource] =
    useState<OperationAttachmentRecord['captureSource']>('FILE_UPLOAD');
  const [sending, setSending] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  // Vault filter
  const [vaultCategory, setVaultCategory] = useState<string>('ALL');

  // Omnichannel quick-send bar state
  const [showOmniPanel, setShowOmniPanel] = useState<boolean>(false);
  const [omniPhone, setOmniPhone] = useState<string>(partnerPhone);
  const [omniEmail, setOmniEmail] = useState<string>(partnerEmail);
  const [omniBusy, setOmniBusy] = useState<'WA' | 'EMAIL' | null>(null);

  // Live Camera Viewfinder Modal state
  const [cameraOpen, setCameraOpen] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [capturedDataUrl, setCapturedDataUrl] = useState<string>('');
  const [cameraStreamActive, setCameraStreamActive] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOmniPhone(partnerPhone);
  }, [partnerPhone]);

  useEffect(() => {
    setOmniEmail(partnerEmail);
  }, [partnerEmail]);

  useEffect(() => {
    return () => {
      if (stagedPreview) URL.revokeObjectURL(stagedPreview);
    };
  }, [stagedPreview]);

  const stopCameraStream = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    setCameraStreamActive(false);
  }, []);

  useEffect(() => {
    return () => stopCameraStream();
  }, [stopCameraStream]);

  // Fetch thread + attachments vault (strictly gated on authenticated session)
  const loadThread = useCallback(async () => {
    if (!operationId || !isAuthenticated) {
      setMessages([]);
      setAttachments([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await authFetch(
        `/v2/communications/threads/${encodeURIComponent(operationId)}`
      );
      if (res.status === 401 || res.status === 403) {
        setMessages([]);
        setAttachments([]);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as {
          messages: OperationChatMessage[];
          attachments: OperationAttachmentRecord[];
        };
        setMessages(data.messages || []);
        setAttachments(data.attachments || []);
      }
    } catch {
      // Non-blocking fallback
    } finally {
      setLoading(false);
    }
  }, [authFetch, isAuthenticated, operationId]);

  useEffect(() => {
    void loadThread();
  }, [loadThread]);

  // Real-Time Server-Sent Events subscription with idempotent ID deduplication
  useEffect(() => {
    if (
      !operationId ||
      !isAuthenticated ||
      typeof window === 'undefined' ||
      typeof EventSource === 'undefined'
    ) {
      setSseConnected(false);
      return;
    }
    const url = `/api/v2/communications/stream?operation_id=${encodeURIComponent(operationId)}`;
    const es = new EventSource(url);
    let consecutiveErrors = 0;

    es.addEventListener('connected', () => {
      consecutiveErrors = 0;
      setSseConnected(true);
    });

    es.addEventListener('chat:message', (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent).data) as {
          message?: OperationChatMessage;
        };
        const incoming = parsed.message;
        if (!incoming) return;
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
        if (incoming.attachments && incoming.attachments.length > 0) {
          setAttachments((prev) => {
            const existingIds = new Set(prev.map((a) => a.id));
            const fresh = incoming.attachments.filter((a) => !existingIds.has(a.id));
            return fresh.length > 0 ? [...fresh, ...prev] : prev;
          });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    es.addEventListener('chat:read', () => {
      setMessages((prev) =>
        prev.map((m) => ({
          ...m,
          deliveryState: 'READ',
        }))
      );
    });

    es.onerror = () => {
      consecutiveErrors += 1;
      setSseConnected(false);
      if (consecutiveErrors >= 3) {
        es.close();
      }
    };

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [isAuthenticated, operationId]);

  // Mark thread read when opened with messages
  useEffect(() => {
    if (isAuthenticated && activeTab === 'CHAT' && messages.length > 0) {
      void authFetch(
        `/v2/communications/threads/${encodeURIComponent(operationId)}/read`,
        { method: 'POST', body: JSON.stringify({}) }
      );
    }
  }, [isAuthenticated, activeTab, messages.length, operationId, authFetch]);

  // Smooth scroll when new messages arrive
  useEffect(() => {
    if (activeTab === 'CHAT' && threadEndRef.current) {
      threadEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages.length, activeTab]);

  // Deep-link source focus: jump straight to Chat or Media Vault when opened from a notification
  useEffect(() => {
    if (typeof window === 'undefined' || !operationId) return;
    let highlightTimer: ReturnType<typeof setTimeout> | null = null;

    const focusThread = (targetSection?: string | null) => {
      if (targetSection === 'vault') {
        setActiveTab('VAULT');
      } else {
        setActiveTab('CHAT');
      }
      setSourceHighlighted(true);
      if (highlightTimer) clearTimeout(highlightTimer);
      highlightTimer = setTimeout(() => setSourceHighlighted(false), 2600);
      requestAnimationFrame(() => {
        sectionRootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    };

    try {
      const sp = new URLSearchParams(window.location.search);
      const sec = (sp.get('section') || '').toLowerCase();
      const threadId = sp.get('threadId') || sp.get('operationId');
      if (
        window.location.hash === '#operation-comms-hub' ||
        sec === 'chat' ||
        sec === 'vault' ||
        (threadId && threadId === operationId)
      ) {
        focusThread(sec);
      }
    } catch {
      // Non-blocking
    }

    const onSourceEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        section?: string;
        threadId?: string;
        operationId?: string;
      }>).detail;
      if (!detail) return;
      const matchesOp =
        !detail.operationId ||
        detail.operationId === operationId ||
        detail.threadId === operationId;
      if (matchesOp && (detail.section === 'chat' || detail.section === 'vault' || detail.threadId)) {
        focusThread(detail.section);
      }
    };

    window.addEventListener('trucker:open-notification-source', onSourceEvent);
    return () => {
      window.removeEventListener('trucker:open-notification-source', onSourceEvent);
      if (highlightTimer) clearTimeout(highlightTimer);
    };
  }, [operationId]);

  // Stage file from standard picker or mobile native camera input
  const stageFileSelection = (
    file: File | null,
    source: OperationAttachmentRecord['captureSource']
  ) => {
    setFeedback(null);
    if (stagedPreview) URL.revokeObjectURL(stagedPreview);
    if (!file) {
      setStagedFile(null);
      setStagedPreview('');
      return;
    }
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    if (file.type && !allowed.includes(file.type)) {
      setFeedback({
        kind: 'error',
        text: t(
          'Unsupported file type. Attach a PDF, JPEG, PNG, or WebP file (max 8 MB).',
          'صيغة الملف غير مدعومة. يرجى إرفاق PDF أو صورة JPEG/PNG/WebP (بحد أقصى 8 ميجابايت).'
        ),
      });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setFeedback({
        kind: 'error',
        text: t('File exceeds the 8 MB limit.', 'يتجاوز الملف الحد الأقصى 8 ميجابايت.'),
      });
      return;
    }
    setStagedFile(file);
    setStagedSource(source);
    if (file.type === 'application/pdf') {
      setStagedPreview('');
      if (selectedCategory === 'CARGO_PHOTO' || selectedCategory === 'CAMERA_CAPTURE') {
        setSelectedCategory('GENERAL_PDF');
      }
    } else {
      setStagedPreview(URL.createObjectURL(file));
      if (source !== 'FILE_UPLOAD') {
        setSelectedCategory('CAMERA_CAPTURE');
      }
    }
  };

  // Start Live Camera Viewfinder modal
  const openLiveCamera = async () => {
    setCameraOpen(true);
    setCameraError('');
    setCapturedDataUrl('');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        t(
          'Live browser camera is unavailable on this device. Use "Mobile Camera" or "Attach File" below instead.',
          'الكاميرا المباشرة غير متاحة في هذا المتصفح. يمكنك استخدام "كاميرا الجوال" أو "إرفاق ملف" أدناه.'
        )
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      mediaStreamRef.current = stream;
      setCameraStreamActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch {
      setCameraError(
        t(
          'Camera permission was denied or no camera was detected. You can still capture using your device camera button or upload a photo.',
          'لم يتم منح إذن الكاميرا أو لا توجد كاميرا متصلة. يمكنك استخدام زر كاميرا الجوال أو رفع صورة محفوظة.'
        )
      );
    }
  };

  const snapLivePhoto = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    canvas.width = video.videoWidth || 960;
    canvas.height = video.videoHeight || 540;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    setCapturedDataUrl(dataUrl);
    stopCameraStream();
  };

  const confirmCapturedPhoto = async () => {
    if (!capturedDataUrl) return;
    const blob = await (await fetch(capturedDataUrl)).blob();
    const file = new File([blob], `camera_${operationRef.toLowerCase()}_${Date.now()}.jpg`, {
      type: 'image/jpeg',
    });
    stageFileSelection(file, 'LIVE_VIEWFINDER');
    setCameraOpen(false);
    setCapturedDataUrl('');
  };

  const closeCameraModal = () => {
    stopCameraStream();
    setCameraOpen(false);
    setCapturedDataUrl('');
    setCameraError('');
  };

  // Send message (multipart if attachment staged, JSON otherwise)
  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isAuthenticated) return;
    const trimmed = draftText.trim();
    if (!trimmed && !stagedFile) return;

    setSending(true);
    setFeedback(null);
    try {
      let res: Response;
      if (stagedFile) {
        const fd = new FormData();
        fd.append('body', trimmed);
        fd.append('operation_type', operationType);
        fd.append('operation_ref', operationRef);
        fd.append('category', selectedCategory);
        fd.append('capture_source', stagedSource);
        fd.append('file', stagedFile, stagedFile.name);
        res = await authFetch(
          `/v2/communications/threads/${encodeURIComponent(operationId)}/messages`,
          { method: 'POST', body: fd }
        );
      } else {
        res = await authFetch(
          `/v2/communications/threads/${encodeURIComponent(operationId)}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({
              body: trimmed,
              operation_type: operationType,
              operation_ref: operationRef,
            }),
          }
        );
      }

      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'error', text: data.detail || t('Send failed.', 'فشل الإرسال.') });
        return;
      }

      if (data.message) {
        setMessages((prev) =>
          prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
        );
      }
      if (Array.isArray(data.attachments)) {
        setAttachments(data.attachments);
      }
      setDraftText('');
      stageFileSelection(null, 'FILE_UPLOAD');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (mobileCameraInputRef.current) mobileCameraInputRef.current.value = '';
    } catch {
      setFeedback({
        kind: 'error',
        text: t('Network error while sending message.', 'خطأ في الاتصال أثناء الإرسال.'),
      });
    } finally {
      setSending(false);
    }
  };

  const handleSendStructuredChip = async (chip: (typeof STRUCTURED_CHIPS)[number]) => {
    if (!isAuthenticated) return;
    setSending(true);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/v2/communications/threads/${encodeURIComponent(operationId)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            body: locale === 'ar' ? chip.messageAr : chip.messageEn,
            operation_type: operationType,
            operation_ref: operationRef,
            structured_chip: {
              kind: chip.kind,
              labelEn: chip.labelEn,
              labelAr: chip.labelAr,
            },
          }),
        }
      );
      const data = await res.json();
      if (res.ok && data.message) {
        setMessages((prev) =>
          prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
        );
      }
    } finally {
      setSending(false);
    }
  };

  // Outbound WhatsApp API dispatch
  const handleSendWhatsAppAlert = async () => {
    if (!isAuthenticated) return;
    if (!omniPhone.trim()) return;
    setOmniBusy('WA');
    setFeedback(null);
    const trackingUrl = trackingToken
      ? `https://trucker-ye.online/track/${trackingToken}`
      : `https://trucker-ye.online/shipments/${operationId}`;
    try {
      const res = await authFetch('/v2/communications/whatsapp/send', {
        method: 'POST',
        body: JSON.stringify({
          phone: omniPhone.trim(),
          operation_id: operationId,
          operation_type: operationType,
          operation_ref: operationRef,
          locale,
          body_en:
            draftText.trim() ||
            `Trucker OS Update for ${operationRef}${routeLabel ? ` (${routeLabel})` : ''}. Live status & ePOD: ${trackingUrl}`,
          body_ar:
            draftText.trim() ||
            `تحديث تراكر أُو إس للعملية ${operationRef}${routeLabel ? ` (${routeLabel})` : ''}. التتبع الحي والمستندات: ${trackingUrl}`,
          mirror_to_thread: true,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t(
            `WhatsApp update queued via ${data.dispatch?.provider || 'gateway'} to ${omniPhone}.`,
            `تم إرسال تنبيه واتساب عبر ${data.dispatch?.provider || 'البوابة'} إلى ${omniPhone}.`
          ),
        });
      } else {
        setFeedback({ kind: 'error', text: data.detail || 'WhatsApp dispatch failed.' });
      }
    } finally {
      setOmniBusy(null);
    }
  };

  // Outbound Bilingual Email dispatch
  const handleSendEmailAlert = async () => {
    if (!isAuthenticated) return;
    if (!omniEmail.trim().includes('@')) return;
    setOmniBusy('EMAIL');
    setFeedback(null);
    try {
      const res = await authFetch('/v2/communications/email/send', {
        method: 'POST',
        body: JSON.stringify({
          to: omniEmail.trim(),
          operation_id: operationId,
          template_type: 'MILESTONE_GEOFENCE_EPOD',
          subject_en: `Operation Update — ${operationRef}`,
          subject_ar: `تحديث العملية اللوجستية — ${operationRef}`,
          body_en:
            draftText.trim() ||
            `Latest operational milestone and attachments for ${operationRef}${routeLabel ? ` (${routeLabel})` : ''} are available in your Trucker OS portal.`,
          body_ar:
            draftText.trim() ||
            `آخر تحديثات ومستندات العملية ${operationRef}${routeLabel ? ` (${routeLabel})` : ''} متاحة الآن في بوابتك على تراكر أُو إس.`,
          action_url: trackingToken ? `/track/${trackingToken}` : `/shipments/${operationId}`,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          kind: 'ok',
          text: t(
            `Bilingual AR/EN email sent (${data.dispatch?.provider || 'outbox'}) to ${omniEmail}.`,
            `تم إرسال بريد ثنائي اللغة (${data.dispatch?.provider || 'الصادر'}) إلى ${omniEmail}.`
          ),
        });
      } else {
        setFeedback({ kind: 'error', text: data.detail || 'Email send failed.' });
      }
    } finally {
      setOmniBusy(null);
    }
  };

  // One-click wa.me deep link
  const whatsappDeepLink = useMemo(() => {
    const trackingUrl = trackingToken
      ? `https://trucker-ye.online/track/${trackingToken}`
      : `https://trucker-ye.online/shipments/${operationId}`;
    return buildWhatsAppDeepLink({
      phone: omniPhone || partnerPhone,
      locale,
      operationRef,
      routeLabel,
      trackingUrl,
    });
  }, [locale, operationId, operationRef, routeLabel, trackingToken, omniPhone, partnerPhone]);

  const filteredVault = useMemo(() => {
    if (vaultCategory === 'ALL') return attachments;
    if (vaultCategory === 'PDF') return attachments.filter((a) => a.mimeType === 'application/pdf');
    if (vaultCategory === 'IMAGE') return attachments.filter((a) => a.mimeType.startsWith('image/'));
    return attachments.filter((a) => a.category === vaultCategory);
  }, [attachments, vaultCategory]);

  if (!isAuthenticated) {
    return (
      <section className="rounded-2xl border theme-surface overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-amber-500 shrink-0" />
              <h3 className="font-extrabold text-sm sm:text-base truncate">
                {t('Operation Communication & Media Vault', 'محادثة العملية وخزنة المستندات')}
              </h3>
            </div>
            <p className="text-xs theme-muted mt-0.5 font-mono tabular-nums truncate">
              {operationRef}
              {routeLabel ? ` · ${routeLabel}` : ''}
            </p>
          </div>
        </div>
        <div className="px-5 py-8 flex flex-col items-center justify-center text-center gap-3">
          {authLoading ? (
            <p className="text-xs theme-muted">
              {t('Checking session…', 'جارٍ التحقق من الجلسة…')}
            </p>
          ) : (
            <>
              <div className="w-10 h-10 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-500">
                <Lock className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md">
                <p className="text-sm font-bold">
                  {t(
                    'Sign in to open live chat and tracking',
                    'سجل الدخول لفتح المحادثة والتتبع المباشر'
                  )}
                </p>
                <p className="text-xs theme-muted leading-relaxed">
                  {t(
                    'Live operation threads, real-time stream updates, and eBOL/ePOD document uploads are protected for signed-in participants.',
                    'المحادثات المباشرة وتحديثات البث الفوري ورفع مستندات eBOL و ePOD متاحة حصرياً للأعضاء المسجلين.'
                  )}
                </p>
              </div>
              <Link
                href={loginHref}
                className="mt-1 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs whitespace-nowrap transition-colors"
              >
                <LogIn className="w-4 h-4 shrink-0" />
                <span>{t('Sign In', 'تسجيل الدخول')}</span>
              </Link>
            </>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      ref={sectionRootRef}
      id="operation-comms-hub"
      data-operation-id={operationId}
      className={`rounded-2xl border theme-surface overflow-hidden transition-shadow duration-300 ${
        sourceHighlighted ? 'ring-2 ring-amber-500/80 border-amber-500/70' : ''
      }`}
    >
      {/* Header Bar */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-amber-500 shrink-0" />
            <h3 className="font-extrabold text-sm sm:text-base truncate">
              {t('Operation Communication & Media Vault', 'محادثة العملية وخزنة المستندات')}
            </h3>
          </div>
          <p className="text-xs theme-muted mt-0.5 font-mono tabular-nums truncate">
            {operationRef}
            {routeLabel ? ` · ${routeLabel}` : ''}
            {' · '}
            {sseConnected
              ? t('Live Stream Connected', 'بث مباشر متصل')
              : t('Synced', 'متزامن')}
          </p>
        </div>

        {/* Right Controls: Tabs + Omnichannel Shortcuts */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            className="flex items-center rounded-xl border border-[var(--border-subtle)] p-0.5 text-xs font-bold"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'CHAT'}
              onClick={() => setActiveTab('CHAT')}
              className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'CHAT' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
              }`}
            >
              {t('Chat', 'المحادثة')}{' '}
              <span className="font-mono tabular-nums">({messages.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'VAULT'}
              onClick={() => setActiveTab('VAULT')}
              className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeTab === 'VAULT' ? 'bg-amber-500 text-slate-950' : 'theme-muted'
              }`}
            >
              {t('Media Vault', 'خزنة الملفات')}{' '}
              <span className="font-mono tabular-nums">({attachments.length})</span>
            </button>
          </div>

          <a
            href={whatsappDeepLink}
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{t('Open in WhatsApp', 'فتح في واتساب')}</span>
          </a>

          <button
            type="button"
            onClick={() => setShowOmniPanel((v) => !v)}
            className="px-3 py-1.5 rounded-xl border border-[var(--border-subtle)] hover:border-amber-500/60 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Mail className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>{t('WhatsApp / Email Push', 'إرسال واتساب / بريد')}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Outbound WhatsApp & Email Dispatch Strip */}
      {showOmniPanel && (
        <div className="px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] bg-amber-500/5 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="flex items-center gap-2">
            <input
              type="tel"
              value={omniPhone}
              onChange={(e) => setOmniPhone(e.target.value)}
              placeholder="+967771234567"
              dir="ltr"
              className="theme-input rounded-lg px-3 py-1.5 text-xs font-mono flex-1 min-w-0"
            />
            <button
              type="button"
              disabled={omniBusy !== null}
              onClick={() => void handleSendWhatsAppAlert()}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {omniBusy === 'WA'
                ? t('Sending...', 'جاري الإرسال...')
                : t('Send WhatsApp Alert', 'إرسال تنبيه واتساب')}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="email"
              value={omniEmail}
              onChange={(e) => setOmniEmail(e.target.value)}
              placeholder="dispatch@partner.ye"
              dir="ltr"
              className="theme-input rounded-lg px-3 py-1.5 text-xs font-mono flex-1 min-w-0"
            />
            <button
              type="button"
              disabled={omniBusy !== null}
              onClick={() => void handleSendEmailAlert()}
              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {omniBusy === 'EMAIL'
                ? t('Sending...', 'جاري الإرسال...')
                : t('Send Bilingual Email', 'إرسال بريد ثنائي')}
            </button>
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-2.5 text-xs font-semibold flex items-center justify-between gap-2 border-b ${
            feedback.kind === 'error'
              ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
              : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: LIVE CHAT THREAD */}
      {activeTab === 'CHAT' ? (
        <div className="flex flex-col">
          {/* Messages List */}
          <div
            className={`soft-scroll px-4 sm:px-5 py-4 space-y-3 overflow-y-auto ${
              compact ? 'max-h-[340px]' : 'max-h-[440px]'
            }`}
          >
            {loading ? (
              <div className="py-10 text-center text-xs theme-muted">
                {t('Loading live operation thread...', 'جاري تحميل محادثة العملية...')}
              </div>
            ) : messages.length === 0 ? (
              <div className="py-10 text-center space-y-1">
                <div className="text-sm font-bold">
                  {t('No messages on this operation yet', 'لا توجد رسائل على هذه العملية بعد')}
                </div>
                <p className="text-xs theme-muted">
                  {t(
                    'Send a quick status chip, attach a PDF (eBOL/ePOD/invoice), or snap a live camera photo below.',
                    'أرسل تحديثاً سريعاً أو أرفق ملف PDF (بوليصة/فاتورة) أو التقط صورة مباشرة بالكاميرا أدناه.'
                  )}
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isOwn = Boolean(user && msg.senderUserId === user.id);
                const isWhatsAppInbound = msg.channelOrigin === 'WHATSAPP_INBOUND';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[90%] sm:max-w-[80%] rounded-xl px-3.5 py-2.5 text-sm border ${
                        isOwn
                          ? 'bg-amber-500/12 border-amber-500/35'
                          : isWhatsAppInbound
                            ? 'bg-emerald-500/10 border-emerald-500/30'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-subtle,rgba(148,163,184,0.06))]'
                      }`}
                    >
                      {/* Sender Meta Row (zero static pill bloat, dot-separated) */}
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] theme-muted mb-1">
                        <span className="font-bold text-[var(--text-primary)]">
                          {msg.senderName}
                        </span>
                        <span>·</span>
                        <span className="font-mono uppercase">{msg.senderRole}</span>
                        {isWhatsAppInbound && (
                          <>
                            <span>·</span>
                            <span className="text-emerald-500 font-semibold">
                              {t('Via WhatsApp', 'عبر واتساب')}
                            </span>
                          </>
                        )}
                        <span>·</span>
                        <span className="font-mono tabular-nums">
                          {formatClock(msg.createdAt, locale)}
                        </span>
                        {msg.deliveryState === 'READ' ? (
                          <CheckCheck className="w-3.5 h-3.5 text-emerald-500 inline shrink-0" />
                        ) : (
                          <Check className="w-3.5 h-3.5 theme-muted inline shrink-0" />
                        )}
                      </div>

                      {/* Optional Structured Operational Tag */}
                      {msg.structuredChip && (
                        <div className="text-xs font-extrabold text-amber-500 mb-1">
                          [{locale === 'ar' ? msg.structuredChip.labelAr : msg.structuredChip.labelEn}]
                        </div>
                      )}

                      {/* Message Body */}
                      <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
                        {msg.body}
                      </p>

                      {/* Inline Attachments inside Chat Message */}
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mt-2.5 space-y-2">
                          {msg.attachments.map((att) => {
                            const isPdf = att.mimeType === 'application/pdf';
                            return (
                              <div
                                key={att.id}
                                className="rounded-lg border border-[var(--border-subtle)] p-2 flex flex-col gap-2"
                              >
                                {!isPdf && (
                                  <a
                                    href={att.fileUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="block overflow-hidden rounded-md max-h-56 bg-slate-950/30"
                                  >
                                    <img
                                      src={att.fileUrl}
                                      alt={att.originalFileName}
                                      referrerPolicy="no-referrer"
                                      className="w-full max-h-56 object-cover"
                                    />
                                  </a>
                                )}
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {isPdf ? (
                                      <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                                    ) : (
                                      <ImageIcon className="w-4 h-4 text-amber-500 shrink-0" />
                                    )}
                                    <div className="min-w-0">
                                      <div className="font-bold truncate">
                                        {att.originalFileName}
                                      </div>
                                      <div className="text-[11px] theme-muted font-mono tabular-nums">
                                        {att.category} · {formatBytes(att.sizeBytes)} ·{' '}
                                        {att.captureSource === 'LIVE_VIEWFINDER'
                                          ? t('Live Camera', 'كاميرا مباشرة')
                                          : att.captureSource === 'MOBILE_CAMERA'
                                            ? t('Mobile Camera', 'كاميرا الجوال')
                                            : t('Uploaded File', 'ملف مرفوع')}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <a
                                      href={att.fileUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="p-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 transition-colors"
                                      title={t('Open', 'فتح')}
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </a>
                                    <a
                                      href={`${att.fileUrl}?download=1`}
                                      download={att.originalFileName}
                                      className="p-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 transition-colors"
                                      title={t('Download', 'تنزيل')}
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                    </a>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={threadEndRef} />
          </div>

          {/* Quick Structured Status / ETA / Detention Action Chips */}
          <div className="px-4 sm:px-5 py-2 border-t border-[var(--border-subtle)] flex items-center gap-2 overflow-x-auto">
            <span className="text-[11px] font-bold theme-muted whitespace-nowrap shrink-0">
              {t('Quick Updates:', 'تحديثات سريعة:')}
            </span>
            {STRUCTURED_CHIPS.map((chip) => (
              <button
                key={chip.value}
                type="button"
                disabled={sending}
                onClick={() => void handleSendStructuredChip(chip)}
                className="px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                {locale === 'ar' ? chip.labelAr : chip.labelEn}
              </button>
            ))}
          </div>

          {/* Staged Attachment Preview Strip */}
          {stagedFile && (
            <div className="px-4 sm:px-5 py-2.5 border-t border-[var(--border-subtle)] bg-amber-500/5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {stagedPreview ? (
                  <img
                    src={stagedPreview}
                    alt={stagedFile.name}
                    className="w-12 h-12 rounded-lg object-cover border border-amber-500/40 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-lg bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                    <FileText className="w-5 h-5 text-rose-400" />
                  </div>
                )}
                <div className="min-w-0 text-xs">
                  <div className="font-bold truncate">{stagedFile.name}</div>
                  <div className="theme-muted font-mono tabular-nums">
                    {formatBytes(stagedFile.size)} · {stagedSource}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label={t('Document Category', 'تصنيف المستند')}
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value as ChatAttachmentCategory)}
                  className="theme-input rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                >
                  {ATTACHMENT_CATEGORIES.map((c) => (
                    <option key={c.key} value={c.key}>
                      {locale === 'ar' ? c.ar : c.en}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => stageFileSelection(null, 'FILE_UPLOAD')}
                  className="p-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-rose-500 text-rose-400 cursor-pointer"
                  aria-label={t('Remove attachment', 'إزالة المرفق')}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Composer + PDF/Photo Picker + Mobile Camera + Live Camera Viewfinder */}
          <form
            onSubmit={handleSendMessage}
            className="px-4 sm:px-5 py-3 border-t border-[var(--border-subtle)] space-y-2.5"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* Standard PDF / Image Upload */}
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => stageFileSelection(e.target.files?.[0] || null, 'FILE_UPLOAD')}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Paperclip className="w-3.5 h-3.5 text-amber-500" />
                <span>{t('Attach PDF / Photo', 'إرفاق PDF / صورة')}</span>
              </button>

              {/* Native Mobile Camera Capture */}
              <input
                ref={mobileCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={(e) => stageFileSelection(e.target.files?.[0] || null, 'MOBILE_CAMERA')}
              />
              <button
                type="button"
                onClick={() => mobileCameraInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Smartphone className="w-3.5 h-3.5 text-emerald-500" />
                <span>{t('Mobile Camera', 'كاميرا الجوال')}</span>
              </button>

              {/* Live Browser Camera Viewfinder Modal */}
              <button
                type="button"
                onClick={() => void openLiveCamera()}
                className="px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                <span>{t('Live Camera Viewfinder', 'فتح الكاميرا المباشرة')}</span>
              </button>

              <span className="theme-muted text-[11px] ms-auto hidden sm:inline">
                {t('PDF, JPG, PNG, WebP · Max 8 MB', 'PDF و JPG و PNG و WebP · حتى 8 ميجابايت')}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                placeholder={t(
                  'Write an operational update, customs note, or caption for your PDF/photo...',
                  'اكتب تحديثاً للعملية أو ملاحظة جمركية أو وصفاً للمرفق...'
                )}
                className="theme-input rounded-xl px-3.5 py-2.5 text-sm flex-1 min-w-0"
              />
              <button
                type="submit"
                disabled={sending || (!draftText.trim() && !stagedFile)}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5 shrink-0" />
                <span>{sending ? t('Sending...', 'جاري الإرسال...') : t('Send', 'إرسال')}</span>
              </button>
            </div>
          </form>
        </div>
      ) : (
        /* TAB 2: UNIFIED OPERATION ATTACHMENTS & MEDIA VAULT */
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { key: 'ALL', en: 'All Files', ar: 'الكل' },
                { key: 'PDF', en: 'PDF Docs', ar: 'ملفات PDF' },
                { key: 'IMAGE', en: 'Photos & Camera', ar: 'الصور والكاميرا' },
                { key: 'EBOL', en: 'eBOL', ar: 'البوليصة' },
                { key: 'EPOD', en: 'ePOD', ar: 'إثبات التسليم' },
                { key: 'CUSTOMS_PERMIT', en: 'Customs', ar: 'الجمارك' },
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setVaultCategory(f.key)}
                  className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors ${
                    vaultCategory === f.key
                      ? 'bg-amber-500 text-slate-950'
                      : 'border border-[var(--border-subtle)] theme-muted hover:text-[var(--text-primary)]'
                  }`}
                >
                  {locale === 'ar' ? f.ar : f.en}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('CHAT')}
              className="px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-500 font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t('Upload / Capture New', 'رفع أو التقاط جديد')}</span>
            </button>
          </div>

          {filteredVault.length === 0 ? (
            <div className="py-10 text-center space-y-1 border border-dashed border-[var(--border-subtle)] rounded-xl">
              <FolderOpen className="w-7 h-7 mx-auto text-amber-500 opacity-70" />
              <div className="text-sm font-bold">
                {t('No matching attachments in vault', 'لا توجد مرفقات مطابقة في الخزنة')}
              </div>
              <p className="text-xs theme-muted">
                {t(
                  'Upload PDF rate confirmations, eBOL/ePOD scans, or snap live photos from the Chat tab.',
                  'ارفع ملفات PDF لتأكيد الأسعار أو بوالص الشحن أو التقط صوراً مباشرة من تبويب المحادثة.'
                )}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredVault.map((att) => {
                const isPdf = att.mimeType === 'application/pdf';
                return (
                  <div
                    key={att.id}
                    className="rounded-xl border border-[var(--border-subtle)] overflow-hidden flex flex-col"
                  >
                    <div className="h-36 bg-slate-950/30 flex items-center justify-center overflow-hidden border-b border-[var(--border-subtle)]">
                      {isPdf ? (
                        <div className="text-center space-y-1 p-3">
                          <FileText className="w-9 h-9 text-rose-400 mx-auto" />
                          <div className="text-[11px] font-mono font-bold text-rose-400">
                            PDF · {att.category}
                          </div>
                        </div>
                      ) : (
                        <img
                          src={att.fileUrl}
                          alt={att.originalFileName}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                    <div className="p-3 space-y-1.5 text-xs flex-1 flex flex-col justify-between">
                      <div>
                        <div className="font-bold truncate" title={att.originalFileName}>
                          {att.originalFileName}
                        </div>
                        <div className="theme-muted font-mono tabular-nums text-[11px] mt-0.5">
                          {att.category} · {formatBytes(att.sizeBytes)}
                        </div>
                        <div className="theme-muted text-[11px] mt-0.5 truncate">
                          {att.uploadedByName} · {formatClock(att.uploadedAt, locale)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-2">
                        <a
                          href={att.fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 text-center py-1.5 rounded-lg border border-[var(--border-subtle)] hover:border-amber-500 font-semibold transition-colors"
                        >
                          {t('Preview', 'معاينة')}
                        </a>
                        <a
                          href={`${att.fileUrl}?download=1`}
                          download={att.originalFileName}
                          className="flex-1 text-center py-1.5 rounded-lg bg-amber-500/15 text-amber-500 hover:bg-amber-500/25 font-bold transition-colors"
                        >
                          {t('Download', 'تنزيل')}
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* LIVE CAMERA VIEWFINDER MODAL */}
      {cameraOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl border theme-surface overflow-hidden">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <Camera className="w-4 h-4 text-amber-500" />
                <span>{t('Live Camera Capture', 'التقاط صورة بالكاميرا المباشرة')}</span>
              </div>
              <button
                type="button"
                onClick={closeCameraModal}
                className="p-1.5 rounded-lg hover:bg-amber-500/15 cursor-pointer"
                aria-label={t('Close camera', 'إغلاق الكاميرا')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {cameraError ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs space-y-3">
                  <p className="font-semibold leading-relaxed">{cameraError}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        closeCameraModal();
                        mobileCameraInputRef.current?.click();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold cursor-pointer"
                    >
                      {t('Use Device Camera Input', 'استخدام كاميرا الجهاز')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        closeCameraModal();
                        fileInputRef.current?.click();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] font-semibold cursor-pointer"
                    >
                      {t('Choose Existing Photo', 'اختيار صورة محفوظة')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="relative rounded-xl overflow-hidden bg-black aspect-video flex items-center justify-center">
                    {capturedDataUrl ? (
                      <img
                        src={capturedDataUrl}
                        alt="Captured evidence"
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <video
                        ref={videoRef}
                        autoPlay
                        playsInline
                        muted
                        className="w-full h-full object-cover"
                      />
                    )}
                    <canvas ref={canvasRef} className="hidden" />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {capturedDataUrl ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void openLiveCamera()}
                          className="px-4 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>{t('Retake', 'إعادة الالتقاط')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void confirmCapturedPhoto()}
                          className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold cursor-pointer"
                        >
                          {t('Use Photo in Chat', 'إرفاق الصورة في المحادثة')}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={closeCameraModal}
                          className="px-4 py-2 rounded-xl border border-[var(--border-subtle)] text-xs font-semibold cursor-pointer"
                        >
                          {t('Cancel', 'إلغاء')}
                        </button>
                        <button
                          type="button"
                          disabled={!cameraStreamActive}
                          onClick={snapLivePhoto}
                          className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Camera className="w-4 h-4" />
                          <span>{t('Snap Photo', 'التقاط الصورة')}</span>
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

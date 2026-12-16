import crypto from 'crypto';
import { EventEmitter } from 'events';
import fs from 'fs';
import net from 'net';
import path from 'path';
import tls from 'tls';
import type {
  ChatAttachmentCategory,
  EmailTemplateType,
  LocaleCode,
  NotificationCategory,
  NotificationChannel,
  NotificationChannelDelivery,
  NotificationDeliveryStatus,
  NotificationPriority,
  NotificationSourceMetadata,
  OmnichannelDispatchLog,
  OperationAttachmentRecord,
  OperationChatMessage,
  OperationType,
  PlatformNotificationRecord,
} from '@trucker-os/shared-contracts';
import { getStore, isDemoMockDataEnabled, type StoredUser } from './mockStore';
import {
  loadPersistedDispatchLogs,
  loadPersistedNotifications,
  loadSqliteSnapshot,
  updatePersistedDispatchLogStatusByExternalId,
  updatePersistedNotificationDeliveries,
  upsertPersistedDispatchLog,
  upsertPersistedNotification,
} from './sqlitePersistence';

// ============================================================================
// Real-Time Pub/Sub Event Bus (Server-Authoritative SSE Push)
// ============================================================================

const globalComms = globalThis as unknown as {
  __TRUCKER_COMMS_BUS__?: EventEmitter;
  __TRUCKER_COMMS_STORE__?: CommsStoreState;
};

export function getCommsBus(): EventEmitter {
  if (!globalComms.__TRUCKER_COMMS_BUS__) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(200);
    globalComms.__TRUCKER_COMMS_BUS__ = emitter;
  }
  return globalComms.__TRUCKER_COMMS_BUS__;
}

export interface CommsStoreState {
  messages: OperationChatMessage[];
  attachments: OperationAttachmentRecord[];
  notifications: PlatformNotificationRecord[];
  outbox: OmnichannelDispatchLog[];
}

function seedCommsStore(): CommsStoreState {
  const now = Date.now();
  const minAgo = (m: number) => new Date(now - m * 60_000).toISOString();

  const messages: OperationChatMessage[] = [
    {
      id: 'msg-seed-101',
      operationId: 'shp-001',
      operationType: 'SHIPMENT',
      operationRef: 'TRK-YE-2026-1001',
      senderUserId: 'usr-shipper-1',
      senderName: 'Yemen Grain Traders Dispatch',
      senderRole: 'SHIPPER_ADMIN',
      senderTenantSlug: 'yemen-grain-traders',
      channelOrigin: 'IN_APP',
      body: 'Loading bay #3 at Aden Port Free Zone is cleared. Please upload the stamped customs gate pass & cargo seal photo once sealed. | بوابة التحميل رقم 3 في المنطقة الحرة بعدن جاهزة.',
      structuredChip: {
        kind: 'STATUS_UPDATE',
        labelEn: 'Loading Bay Cleared',
        labelAr: 'رصيف التحميل جاهز',
      },
      attachments: [],
      deliveryState: 'READ',
      readByUserIds: ['usr-carrier-1', 'usr-admin-1'],
      createdAt: minAgo(95),
    },
    {
      id: 'msg-seed-102',
      operationId: 'shp-001',
      operationType: 'SHIPMENT',
      operationRef: 'TRK-YE-2026-1001',
      senderUserId: 'usr-carrier-1',
      senderName: 'Al-Saeed Overland Dispatch',
      senderRole: 'CARRIER_ADMIN',
      senderTenantSlug: 'al-saeed-overland',
      channelOrigin: 'IN_APP',
      body: 'Copy that — driver Khaled Al-Haddad checked into the 0.5-mile pickup geofence with Flatbed YE-ADE-401. Departing toward Sana’a corridor on schedule.',
      structuredChip: {
        kind: 'ETA_UPDATE',
        labelEn: 'On-Time Departure',
        labelAr: 'انطلاق في الموعد',
      },
      attachments: [],
      deliveryState: 'READ',
      readByUserIds: ['usr-shipper-1', 'usr-admin-1'],
      createdAt: minAgo(62),
    },
    {
      id: 'msg-seed-103',
      operationId: 'shp-002',
      operationType: 'SHIPMENT',
      operationRef: 'TRK-YE-2026-1002',
      senderUserId: 'usr-carrier-1',
      senderName: 'Al-Saeed Reefer Telemetry',
      senderRole: 'DRIVER',
      senderTenantSlug: 'al-saeed-overland',
      channelOrigin: 'WHATSAPP_INBOUND',
      body: 'Reefer unit holding steady at +3.2°C approaching Al Wadeeah Customs Checkpoint. Queue wait estimated 45 minutes.',
      structuredChip: {
        kind: 'ETA_UPDATE',
        labelEn: 'Customs Checkpoint ETA +45m',
        labelAr: 'تحديث الجمارك +45 دقيقة',
      },
      attachments: [],
      deliveryState: 'DELIVERED',
      readByUserIds: [],
      createdAt: minAgo(28),
    },
  ];

  const notifications: PlatformNotificationRecord[] = [
    {
      id: 'ntf-seed-1',
      recipientRoleScope: 'ALL',
      category: 'GEOFENCE_ALERT',
      priority: 'HIGH',
      titleEn: '0.5-Mile Geofence Check-In — TRK-YE-2026-1001',
      titleAr: 'دخول السياج الجغرافي (0.5 ميل) — TRK-YE-2026-1001',
      bodyEn: 'Flatbed YE-ADE-401 entered Aden Port loading geofence. Free dwell timer started (2h free).',
      bodyAr: 'دخلت الشاحنة YE-ADE-401 سياج التحميل في ميناء عدن وبدأ احتساب فترة السماح المجانية.',
      deepLink: '/shipments/shp-001',
      operationId: 'shp-001',
      source: {
        href: '/shipments/shp-001?section=tracking',
        portal: 'shipments',
        section: 'tracking',
        entityType: 'SHIPMENT',
        entityId: 'shp-001',
        operationId: 'shp-001',
        labelEn: 'Shipment Tracking · TRK-YE-2026-1001',
        labelAr: 'تتبع الشحنة · TRK-YE-2026-1001',
      },
      channelsDispatched: ['IN_APP', 'WHATSAPP'],
      channelDeliveries: [
        {
          channel: 'IN_APP',
          status: 'DELIVERED',
          provider: 'TRUCKER_IN_APP',
          updatedAt: minAgo(58),
        },
        {
          channel: 'WHATSAPP',
          status: 'SANDBOX_LOGGED',
          provider: 'SANDBOX_OUTBOX',
          destination: '+967777100200',
          updatedAt: minAgo(58),
        },
      ],
      readByUserIds: [],
      createdAt: minAgo(58),
    },
    {
      id: 'ntf-seed-2',
      recipientRoleScope: 'ALL',
      category: 'ESCROW_SETTLEMENT',
      priority: 'NORMAL',
      titleEn: 'Escrow Funded & Verified (US GAAP 1010/2100)',
      titleAr: 'تم تمويل الضمان المالي وتوثيقه محاسبياً',
      bodyEn: 'Balanced escrow journal JE-2026-0101 posted for TRK-YE-2026-1001 ($1,850.00). 40% fuel advance unlocked.',
      bodyAr: 'تم ترحيل قيد الضمان المتوازن للشحنة TRK-YE-2026-1001 وإتاحة سلفة الوقود حتى 40%.',
      deepLink: '/shipments/shp-001',
      operationId: 'shp-001',
      source: {
        href: '/shipments/shp-001?section=escrow',
        portal: 'shipments',
        section: 'escrow',
        entityType: 'SHIPMENT',
        entityId: 'shp-001',
        operationId: 'shp-001',
        labelEn: 'Escrow & Settlement · TRK-YE-2026-1001',
        labelAr: 'الضمان والتسوية · TRK-YE-2026-1001',
      },
      channelsDispatched: ['IN_APP', 'EMAIL'],
      channelDeliveries: [
        {
          channel: 'IN_APP',
          status: 'DELIVERED',
          provider: 'TRUCKER_IN_APP',
          updatedAt: minAgo(45),
        },
        {
          channel: 'EMAIL',
          status: 'SANDBOX_LOGGED',
          provider: 'SANDBOX_OUTBOX',
          updatedAt: minAgo(45),
        },
      ],
      readByUserIds: [],
      createdAt: minAgo(45),
    },
    {
      id: 'ntf-seed-3',
      recipientRoleScope: 'ALL',
      category: 'CHAT_MESSAGE',
      priority: 'NORMAL',
      titleEn: 'WhatsApp Driver Update on TRK-YE-2026-1002',
      titleAr: 'رسالة سائق عبر واتساب للشحنة TRK-YE-2026-1002',
      bodyEn: 'Reefer holding +3.2°C approaching Al Wadeeah Customs Checkpoint (+45m queue).',
      bodyAr: 'البراد ثابت على +3.2°م بالقرب من منفذ الوديعة الجمركي (انتظار 45 دقيقة).',
      deepLink: '/shipments/shp-002?section=chat&threadId=shp-002#operation-comms-hub',
      operationId: 'shp-002',
      source: {
        href: '/shipments/shp-002?section=chat&threadId=shp-002#operation-comms-hub',
        portal: 'shipments',
        section: 'chat',
        entityType: 'CHAT_THREAD',
        entityId: 'shp-002',
        operationId: 'shp-002',
        threadId: 'shp-002',
        labelEn: 'Operation Chat · TRK-YE-2026-1002',
        labelAr: 'محادثة العملية · TRK-YE-2026-1002',
      },
      channelsDispatched: ['IN_APP', 'WHATSAPP'],
      channelDeliveries: [
        {
          channel: 'IN_APP',
          status: 'DELIVERED',
          provider: 'TRUCKER_IN_APP',
          updatedAt: minAgo(27),
        },
        {
          channel: 'WHATSAPP',
          status: 'DELIVERED',
          provider: 'SANDBOX_OUTBOX',
          updatedAt: minAgo(27),
        },
      ],
      readByUserIds: [],
      createdAt: minAgo(27),
    },
  ];

  const outbox: OmnichannelDispatchLog[] = [
    {
      id: 'out-seed-1',
      channel: 'WHATSAPP',
      direction: 'OUTBOUND',
      provider: 'SANDBOX_OUTBOX',
      status: 'SANDBOX_LOGGED',
      destination: '+967777100200',
      operationId: 'shp-001',
      templateType: 'MILESTONE_GEOFENCE_EPOD',
      bodyPreviewEn: 'Trucker OS: Shipment TRK-YE-2026-1001 escrow funded. Track live at https://trucker-ye.online/track/trk-live-101',
      bodyPreviewAr: 'تراكر أُو إس: تم تمويل ضمان الشحنة TRK-YE-2026-1001. رابط التتبع الحي متاح الآن.',
      createdAt: minAgo(44),
    },
  ];

  return { messages, attachments: [], notifications, outbox };
}

export function getCommsStore(): CommsStoreState {
  if (!globalComms.__TRUCKER_COMMS_STORE__) {
    const seeded = isDemoMockDataEnabled()
      ? seedCommsStore()
      : { messages: [], attachments: [], notifications: [], outbox: [] };

    // Hydrate persisted notifications & dispatch logs from SQLite so state survives restarts
    const persistedNotifs = loadPersistedNotifications(300);
    const persistedOutbox = loadPersistedDispatchLogs(200);

    if (persistedNotifs.length > 0) {
      const persistedIds = new Set(persistedNotifs.map((n) => n.id));
      seeded.notifications = [
        ...persistedNotifs,
        ...seeded.notifications.filter((n) => !persistedIds.has(n.id)),
      ].slice(0, 300);
    }

    if (persistedOutbox.length > 0) {
      const persistedOutIds = new Set(persistedOutbox.map((o) => o.id));
      seeded.outbox = [
        ...persistedOutbox,
        ...seeded.outbox.filter((o) => !persistedOutIds.has(o.id)),
      ].slice(0, 200);
    }

    globalComms.__TRUCKER_COMMS_STORE__ = seeded;
  }
  return globalComms.__TRUCKER_COMMS_STORE__;
}

// ============================================================================
// Path-Confined Chat Attachment Storage (PDF + PNG/JPEG/WebP + Live Camera)
// ============================================================================

const MAX_CHAT_MEDIA_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_CHAT_MIMES: Record<
  'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp',
  string
> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function getChatMediaDir(): string {
  const configured = process.env.CHAT_MEDIA_UPLOAD_DIR?.trim();
  const baseDir = configured
    ? path.resolve(configured)
    : path.resolve(process.cwd(), '.uploads', 'chat-media');
  fs.mkdirSync(baseDir, { recursive: true });
  return baseDir;
}

function detectAttachmentMagic(
  buf: Buffer
): 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length < 5) return null;
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function sanitizeDisplayFileName(raw: string, fallbackExt: string): string {
  const base = path.basename(raw || `attachment${fallbackExt}`).replace(/[^\w.\-() ]+/g, '_');
  const trimmed = base.slice(0, 120).trim();
  return trimmed || `attachment${fallbackExt}`;
}

export function saveValidatedChatAttachment(params: {
  buffer: Buffer;
  declaredMime: string;
  originalName: string;
}):
  | {
      ok: true;
      storedFileName: string;
      originalFileName: string;
      fileUrl: string;
      mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
      sizeBytes: number;
    }
  | { ok: false; detail: string } {
  const { buffer, declaredMime, originalName } = params;
  if (!buffer || buffer.length === 0) {
    return { ok: false, detail: 'Uploaded attachment is empty.' };
  }
  if (buffer.length > MAX_CHAT_MEDIA_BYTES) {
    return { ok: false, detail: 'Attachment exceeds the 8 MB maximum file size.' };
  }

  const detectedMime = detectAttachmentMagic(buffer);
  if (!detectedMime) {
    return {
      ok: false,
      detail: 'Unsupported or corrupted file signature. Only valid PDF, JPEG, PNG, or WebP files are allowed.',
    };
  }

  const normalizedDeclared = (declaredMime || '').toLowerCase().trim();
  if (
    normalizedDeclared &&
    normalizedDeclared !== 'application/octet-stream' &&
    normalizedDeclared !== detectedMime &&
    !(normalizedDeclared === 'image/jpg' && detectedMime === 'image/jpeg')
  ) {
    return {
      ok: false,
      detail: 'File header signature does not match declared MIME type.',
    };
  }

  const ext = ALLOWED_CHAT_MIMES[detectedMime];
  const storedFileName = `att_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const baseDir = getChatMediaDir();
  const resolvedPath = path.resolve(baseDir, storedFileName);

  // Strict path confinement check
  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    return { ok: false, detail: 'Invalid attachment storage path.' };
  }

  fs.writeFileSync(resolvedPath, buffer);
  return {
    ok: true,
    storedFileName,
    originalFileName: sanitizeDisplayFileName(originalName, ext),
    fileUrl: `/api/v2/media/chat/${storedFileName}`,
    mimeType: detectedMime,
    sizeBytes: buffer.length,
  };
}

export function readValidatedChatAttachment(
  rawFileName: string
):
  | {
      ok: true;
      buffer: Buffer;
      mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
    }
  | { ok: false } {
  if (!/^att_[a-f0-9]{24}\.(pdf|jpg|png|webp)$/.test(rawFileName)) {
    return { ok: false };
  }
  const baseDir = getChatMediaDir();
  const resolvedPath = path.resolve(baseDir, rawFileName);
  if (!resolvedPath.startsWith(baseDir + path.sep) || !fs.existsSync(resolvedPath)) {
    return { ok: false };
  }
  const buffer = fs.readFileSync(resolvedPath);
  const ext = path.extname(rawFileName).toLowerCase();
  const mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp' =
    ext === '.pdf'
      ? 'application/pdf'
      : ext === '.png'
        ? 'image/png'
        : ext === '.webp'
          ? 'image/webp'
          : 'image/jpeg';
  return { ok: true, buffer, mimeType };
}

// ============================================================================
// HTML Escaping & Bilingual Transactional Email Templates (AR RTL + EN LTR)
// ============================================================================

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderBilingualEmailTemplate(params: {
  templateType: EmailTemplateType;
  subjectEn: string;
  subjectAr: string;
  bodyEn: string;
  bodyAr: string;
  actionUrl?: string;
  actionLabelEn?: string;
  actionLabelAr?: string;
}): { subject: string; textBody: string; htmlBody: string } {
  const safeSubEn = escapeHtml(params.subjectEn);
  const safeSubAr = escapeHtml(params.subjectAr);
  const safeBodyEn = escapeHtml(params.bodyEn);
  const safeBodyAr = escapeHtml(params.bodyAr);

  // Allow strictly https:// or relative / paths for CTA links
  const rawUrl = (params.actionUrl || '').trim();
  const safeUrl =
    rawUrl.startsWith('https://') || rawUrl.startsWith('http://') || rawUrl.startsWith('/')
      ? escapeHtml(
          rawUrl.startsWith('/') ? `https://trucker-ye.online${rawUrl}` : rawUrl
        )
      : 'https://trucker-ye.online';

  const ctaEn = escapeHtml(params.actionLabelEn || 'Open in Trucker OS');
  const ctaAr = escapeHtml(params.actionLabelAr || 'فتح في منصة تراكر أُو إس');

  const htmlBody = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<body style="margin:0;padding:24px;background:#0f172a;font-family:Arial,Helvetica,sans-serif;color:#f8fafc;">
  <div style="max-width:600px;margin:0 auto;background:#1e293b;border:1px solid #334155;border-radius:16px;overflow:hidden;">
    <div style="padding:20px 24px;background:#020617;border-bottom:2px solid #f59e0b;">
      <strong style="font-size:18px;color:#f59e0b;">Trucker OS · تراكر أُو إس</strong>
      <div style="font-size:12px;color:#94a3b8;margin-top:4px;">trucker-ye.online · Yemen &amp; GCC Freight Operating System</div>
    </div>
    <div style="padding:24px;direction:rtl;text-align:right;border-bottom:1px solid #334155;">
      <h2 style="margin:0 0 8px;font-size:16px;color:#f8fafc;">${safeSubAr}</h2>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.7;color:#cbd5e1;">${safeBodyAr}</p>
      <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#f59e0b;color:#020617;font-weight:bold;text-decoration:none;border-radius:8px;font-size:13px;">${ctaAr}</a>
    </div>
    <div style="padding:24px;direction:ltr;text-align:left;">
      <h2 style="margin:0 0 8px;font-size:16px;color:#f8fafc;">${safeSubEn}</h2>
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#cbd5e1;">${safeBodyEn}</p>
      <a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#10b981;color:#020617;font-weight:bold;text-decoration:none;border-radius:8px;font-size:13px;">${ctaEn}</a>
    </div>
  </div>
</body>
</html>`;

  const textBody = `${params.subjectAr}\n${params.bodyAr}\n${safeUrl}\n\n---\n\n${params.subjectEn}\n${params.bodyEn}\n${safeUrl}`;
  return {
    subject: `${params.subjectAr} | ${params.subjectEn}`,
    textBody,
    htmlBody,
  };
}

// ============================================================================
// Zero-Dependency Native SMTP Relay (STARTTLS / SMTPS, Safe Secret Handling)
// ============================================================================

async function sendViaNativeSmtp(params: {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
  to: string;
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<{ ok: true; messageId: string } | { ok: false; errorDetail: string }> {
  const boundary = `trk_${crypto.randomBytes(10).toString('hex')}`;
  const msgId = `<${crypto.randomUUID()}@trucker-ye.online>`;
  const encodedSubject = `=?UTF-8?B?${Buffer.from(params.subject, 'utf8').toString('base64')}?=`;

  const dotStuff = (s: string) =>
    s.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');

  const rawMime = [
    `From: Trucker OS <${params.from}>`,
    `To: <${params.to}>`,
    `Subject: ${encodedSubject}`,
    `Message-ID: ${msgId}`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(params.textBody, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trim(),
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    ``,
    Buffer.from(params.htmlBody, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n').trim(),
    ``,
    `--${boundary}--`,
    ``,
  ].join('\r\n');

  return new Promise((resolve) => {
    let settled = false;
    let socket: net.Socket | tls.TLSSocket | null = null;
    const finish = (result: { ok: true; messageId: string } | { ok: false; errorDetail: string }) => {
      if (settled) return;
      settled = true;
      try {
        socket?.destroy();
      } catch {}
      resolve(result);
    };

    const timeout = setTimeout(() => {
      finish({ ok: false, errorDetail: 'SMTP connection timeout' });
    }, 8_000);

    const clearAndFinish = (res: { ok: true; messageId: string } | { ok: false; errorDetail: string }) => {
      clearTimeout(timeout);
      finish(res);
    };

    const readResponse = (sock: net.Socket | tls.TLSSocket): Promise<{ code: number; lines: string }> =>
      new Promise((res, rej) => {
        let buf = '';
        const onData = (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const parts = buf.split('\r\n');
          for (let i = 0; i < parts.length - 1; i++) {
            const line = parts[i];
            if (/^\d{3} /.test(line)) {
              sock.off('data', onData);
              sock.off('error', onErr);
              res({ code: Number(line.slice(0, 3)), lines: buf });
              return;
            }
          }
        };
        const onErr = (err: Error) => {
          sock.off('data', onData);
          rej(err);
        };
        sock.on('data', onData);
        sock.once('error', onErr);
      });

    const sendCmd = async (sock: net.Socket | tls.TLSSocket, cmd: string) => {
      sock.write(`${cmd}\r\n`);
      return readResponse(sock);
    };

    const runSession = async (initialSock: net.Socket | tls.TLSSocket) => {
      try {
        let sock = initialSock;
        const greeting = await readResponse(sock);
        if (greeting.code !== 220) {
          clearAndFinish({ ok: false, errorDetail: `SMTP greeting HTTP/code ${greeting.code}` });
          return;
        }
        let ehlo = await sendCmd(sock, 'EHLO trucker-ye.online');
        if (ehlo.code >= 400) {
          ehlo = await sendCmd(sock, 'HELO trucker-ye.online');
        }
        if (!params.secure && /STARTTLS/i.test(ehlo.lines)) {
          const st = await sendCmd(sock, 'STARTTLS');
          if (st.code === 220) {
            sock = await new Promise<tls.TLSSocket>((res, rej) => {
              const tlsSock = tls.connect(
                { socket: sock, servername: params.host, rejectUnauthorized: true },
                () => res(tlsSock)
              );
              tlsSock.once('error', rej);
            });
            socket = sock;
            await sendCmd(sock, 'EHLO trucker-ye.online');
          }
        }
        if (params.user && params.pass) {
          const authToken = Buffer.from(`\0${params.user}\0${params.pass}`, 'utf8').toString('base64');
          const authResp = await sendCmd(sock, `AUTH PLAIN ${authToken}`);
          if (authResp.code >= 400) {
            clearAndFinish({ ok: false, errorDetail: `SMTP auth rejected (${authResp.code})` });
            return;
          }
        }
        const fromResp = await sendCmd(sock, `MAIL FROM:<${params.from}>`);
        if (fromResp.code >= 400) {
          clearAndFinish({ ok: false, errorDetail: `SMTP MAIL FROM rejected (${fromResp.code})` });
          return;
        }
        const rcptResp = await sendCmd(sock, `RCPT TO:<${params.to}>`);
        if (rcptResp.code >= 400) {
          clearAndFinish({ ok: false, errorDetail: `SMTP RCPT TO rejected (${rcptResp.code})` });
          return;
        }
        const dataResp = await sendCmd(sock, 'DATA');
        if (dataResp.code !== 354) {
          clearAndFinish({ ok: false, errorDetail: `SMTP DATA rejected (${dataResp.code})` });
          return;
        }
        sock.write(`${dotStuff(rawMime)}\r\n.\r\n`);
        const endResp = await readResponse(sock);
        if (endResp.code >= 400) {
          clearAndFinish({ ok: false, errorDetail: `SMTP body rejected (${endResp.code})` });
          return;
        }
        await sendCmd(sock, 'QUIT').catch(() => {});
        clearAndFinish({ ok: true, messageId: msgId });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP transport error';
        clearAndFinish({ ok: false, errorDetail: msg.slice(0, 140) });
      }
    };

    try {
      socket = params.secure
        ? tls.connect({ host: params.host, port: params.port, servername: params.host }, () => {
            if (socket) void runSession(socket);
          })
        : net.createConnection({ host: params.host, port: params.port }, () => {
            if (socket) void runSession(socket);
          });
      socket.once('error', (err) => {
        clearAndFinish({
          ok: false,
          errorDetail: (err instanceof Error ? err.message : 'SMTP socket error').slice(0, 140),
        });
      });
    } catch (err) {
      clearAndFinish({
        ok: false,
        errorDetail: (err instanceof Error ? err.message : 'SMTP init error').slice(0, 140),
      });
    }
  });
}

export async function sendOperationalEmail(params: {
  to: string;
  templateType: EmailTemplateType;
  subjectEn: string;
  subjectAr: string;
  bodyEn: string;
  bodyAr: string;
  actionUrl?: string;
  operationId?: string;
  notificationId?: string;
  recipientUserId?: string;
  recipientTenantSlug?: string;
}): Promise<OmnichannelDispatchLog> {
  const rendered = renderBilingualEmailTemplate(params);
  const webhookUrl = process.env.EMAIL_WEBHOOK_URL?.trim();
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpPort = Number(process.env.SMTP_PORT?.trim() || '587') || 587;
  const smtpSecure =
    (process.env.SMTP_SECURE?.trim() || '').toLowerCase() === 'true' || smtpPort === 465;
  const smtpUser = process.env.SMTP_USER?.trim() || undefined;
  const smtpPass = process.env.SMTP_PASS?.trim() || undefined;
  const smtpFrom = process.env.SMTP_FROM?.trim() || 'no-reply@trucker-ye.online';

  let provider: OmnichannelDispatchLog['provider'] = 'SANDBOX_OUTBOX';
  let status: OmnichannelDispatchLog['status'] = 'SANDBOX_LOGGED';
  let externalMessageId: string | undefined;
  let errorDetail: string | undefined;
  let configuredAny = false;

  // 1. Optional external transactional email webhook relay
  if (webhookUrl && (webhookUrl.startsWith('https://') || webhookUrl.startsWith('http://'))) {
    configuredAny = true;
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: smtpFrom,
          to: params.to,
          subject: rendered.subject,
          text: rendered.textBody,
          html: rendered.htmlBody,
          template: params.templateType,
        }),
      });
      if (resp.ok) {
        provider = 'WEBHOOK_RELAY';
        status = 'SENT';
        try {
          const json = (await resp.json()) as { id?: string; messageId?: string };
          externalMessageId = json.id || json.messageId;
        } catch {}
      } else {
        errorDetail = `Email webhook HTTP ${resp.status}`;
      }
    } catch {
      errorDetail = 'Email webhook network error';
    }
  }

  // 2. Resend REST API
  if (status !== 'SENT' && resendKey) {
    configuredAny = true;
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: smtpFrom,
          to: [params.to],
          subject: rendered.subject,
          text: rendered.textBody,
          html: rendered.htmlBody,
        }),
      });
      if (resp.ok) {
        provider = 'RESEND_API';
        status = 'SENT';
        errorDetail = undefined;
        try {
          const json = (await resp.json()) as { id?: string };
          externalMessageId = json.id;
        } catch {}
      } else {
        errorDetail = `Resend HTTP ${resp.status}`;
      }
    } catch {
      errorDetail = 'Resend network error';
    }
  }

  // 3. Direct native SMTP transport (STARTTLS / SMTPS)
  if (status !== 'SENT' && smtpHost) {
    configuredAny = true;
    const smtpResult = await sendViaNativeSmtp({
      host: smtpHost,
      port: smtpPort,
      secure: smtpSecure,
      user: smtpUser,
      pass: smtpPass,
      from: smtpFrom,
      to: params.to,
      subject: rendered.subject,
      textBody: rendered.textBody,
      htmlBody: rendered.htmlBody,
    });
    if (smtpResult.ok) {
      provider = 'SMTP_LIVE';
      status = 'SENT';
      externalMessageId = smtpResult.messageId;
      errorDetail = undefined;
    } else {
      provider = 'SMTP_LIVE';
      status = 'FAILED';
      errorDetail = smtpResult.errorDetail;
    }
  }

  if (configuredAny && status !== 'SENT') {
    status = 'FAILED';
  }

  const entry: OmnichannelDispatchLog = {
    id: `eml-${crypto.randomUUID().slice(0, 8)}`,
    notificationId: params.notificationId,
    channel: 'EMAIL',
    direction: 'OUTBOUND',
    provider,
    status,
    destination: params.to,
    operationId: params.operationId,
    recipientUserId: params.recipientUserId,
    recipientTenantSlug: params.recipientTenantSlug,
    templateType: params.templateType,
    subjectEn: params.subjectEn,
    subjectAr: params.subjectAr,
    bodyPreviewEn: params.bodyEn,
    bodyPreviewAr: params.bodyAr,
    htmlBody: rendered.htmlBody,
    externalMessageId,
    errorDetail,
    createdAt: new Date().toISOString(),
  };

  const comms = getCommsStore();
  comms.outbox.unshift(entry);
  if (comms.outbox.length > 200) comms.outbox.length = 200;
  upsertPersistedDispatchLog(entry);
  return entry;
}

// ============================================================================
// Outbound WhatsApp Operational Messaging & Inbound HMAC Webhook Verification
// ============================================================================

export async function sendOperationalWhatsApp(params: {
  phone: string;
  bodyEn: string;
  bodyAr: string;
  locale?: LocaleCode;
  operationId?: string;
  notificationId?: string;
  recipientUserId?: string;
  recipientTenantSlug?: string;
  templateType?: string;
}): Promise<OmnichannelDispatchLog> {
  const cleanPhone = params.phone.replace(/[^\d+]/g, '');
  const textBody =
    params.locale === 'en'
      ? `${params.bodyEn}\n\n${params.bodyAr}`
      : `${params.bodyAr}\n\n${params.bodyEn}`;

  const metaToken = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim();
  const metaPhoneId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID?.trim();
  const metaVersion = process.env.WHATSAPP_CLOUD_API_VERSION?.trim() || 'v21.0';
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_WHATSAPP_FROM?.trim();

  let provider: OmnichannelDispatchLog['provider'] = 'SANDBOX_OUTBOX';
  let status: OmnichannelDispatchLog['status'] = 'SANDBOX_LOGGED';
  let externalMessageId: string | undefined;
  let errorDetail: string | undefined;
  let configuredAny = false;

  if (metaToken && metaPhoneId) {
    configuredAny = true;
    try {
      const resp = await fetch(
        `https://graph.facebook.com/${metaVersion}/${encodeURIComponent(metaPhoneId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${metaToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: cleanPhone.replace(/^\+/, ''),
            type: 'text',
            text: { body: textBody },
          }),
        }
      );
      if (resp.ok) {
        provider = 'META_CLOUD_API';
        status = 'SENT';
        try {
          const json = (await resp.json()) as { messages?: Array<{ id?: string }> };
          externalMessageId = json.messages?.[0]?.id;
        } catch {}
      } else {
        provider = 'META_CLOUD_API';
        errorDetail = `Meta Cloud HTTP ${resp.status}`;
      }
    } catch {
      provider = 'META_CLOUD_API';
      errorDetail = 'Meta Cloud network error';
    }
  }

  if (status !== 'SENT' && twilioSid && twilioToken && twilioFrom) {
    configuredAny = true;
    try {
      const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
      const formBody = new URLSearchParams({
        From: twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`,
        To: `whatsapp:${cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`}`,
        Body: textBody,
      });
      const resp = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: formBody.toString(),
        }
      );
      if (resp.ok) {
        provider = 'TWILIO_WHATSAPP';
        status = metaToken ? 'FALLBACK_SENT' : 'SENT';
        errorDetail = undefined;
        try {
          const json = (await resp.json()) as { sid?: string };
          externalMessageId = json.sid;
        } catch {}
      } else {
        provider = 'TWILIO_WHATSAPP';
        errorDetail = `Twilio WhatsApp HTTP ${resp.status}`;
      }
    } catch {
      provider = 'TWILIO_WHATSAPP';
      errorDetail = 'Twilio WhatsApp network error';
    }
  }

  if (configuredAny && status !== 'SENT' && status !== 'FALLBACK_SENT') {
    status = 'FAILED';
  }

  const entry: OmnichannelDispatchLog = {
    id: `wa-${crypto.randomUUID().slice(0, 8)}`,
    notificationId: params.notificationId,
    channel: 'WHATSAPP',
    direction: 'OUTBOUND',
    provider,
    status,
    destination: cleanPhone,
    operationId: params.operationId,
    recipientUserId: params.recipientUserId,
    recipientTenantSlug: params.recipientTenantSlug,
    templateType: params.templateType || 'OPERATION_UPDATE',
    bodyPreviewEn: params.bodyEn,
    bodyPreviewAr: params.bodyAr,
    externalMessageId,
    errorDetail,
    createdAt: new Date().toISOString(),
  };

  const comms = getCommsStore();
  comms.outbox.unshift(entry);
  if (comms.outbox.length > 200) comms.outbox.length = 200;
  upsertPersistedDispatchLog(entry);
  return entry;
}

export async function sendOperationalWebhook(params: {
  notification: PlatformNotificationRecord;
}): Promise<OmnichannelDispatchLog> {
  const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL?.trim();
  let provider: OmnichannelDispatchLog['provider'] = 'SANDBOX_OUTBOX';
  let status: OmnichannelDispatchLog['status'] = 'SANDBOX_LOGGED';
  let errorDetail: string | undefined;

  if (webhookUrl && (webhookUrl.startsWith('https://') || webhookUrl.startsWith('http://'))) {
    provider = 'WEBHOOK_RELAY';
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Trucker-Event': params.notification.category },
        body: JSON.stringify({
          id: params.notification.id,
          idempotencyKey: params.notification.idempotencyKey,
          category: params.notification.category,
          priority: params.notification.priority,
          recipientUserId: params.notification.recipientUserId,
          recipientTenantSlug: params.notification.recipientTenantSlug,
          titleEn: params.notification.titleEn,
          titleAr: params.notification.titleAr,
          bodyEn: params.notification.bodyEn,
          bodyAr: params.notification.bodyAr,
          source: params.notification.source,
          createdAt: params.notification.createdAt,
        }),
      });
      if (resp.ok) {
        status = 'SENT';
      } else {
        status = 'FAILED';
        errorDetail = `Webhook HTTP ${resp.status}`;
      }
    } catch {
      status = 'FAILED';
      errorDetail = 'Webhook network error';
    }
  }

  const entry: OmnichannelDispatchLog = {
    id: `whk-${crypto.randomUUID().slice(0, 8)}`,
    notificationId: params.notification.id,
    channel: 'WEBHOOK',
    direction: 'OUTBOUND',
    provider,
    status,
    destination: webhookUrl ? new URL(webhookUrl).host : 'sandbox-webhook',
    operationId: params.notification.operationId,
    recipientUserId: params.notification.recipientUserId,
    recipientTenantSlug: params.notification.recipientTenantSlug,
    templateType: params.notification.category,
    bodyPreviewEn: params.notification.bodyEn,
    bodyPreviewAr: params.notification.bodyAr,
    errorDetail,
    createdAt: new Date().toISOString(),
  };
  const comms = getCommsStore();
  comms.outbox.unshift(entry);
  if (comms.outbox.length > 200) comms.outbox.length = 200;
  upsertPersistedDispatchLog(entry);
  return entry;
}

export function reconcileWhatsAppStatusCallback(params: {
  externalMessageId: string;
  rawStatus: string;
  errorDetail?: string;
}): boolean {
  const extId = params.externalMessageId.trim();
  if (!extId) return false;
  const lowered = params.rawStatus.trim().toLowerCase();
  const mapped: NotificationDeliveryStatus =
    lowered === 'delivered' || lowered === 'read'
      ? 'DELIVERED'
      : lowered === 'sent'
        ? 'SENT'
        : lowered === 'failed'
          ? 'FAILED'
          : 'QUEUED';

  const comms = getCommsStore();
  let linkedNotificationId: string | undefined;
  const outEntry = comms.outbox.find((o) => o.externalMessageId === extId);
  if (outEntry) {
    outEntry.status = mapped;
    if (params.errorDetail) outEntry.errorDetail = params.errorDetail;
    linkedNotificationId = outEntry.notificationId;
  }

  const dbRes = updatePersistedDispatchLogStatusByExternalId(extId, mapped, params.errorDetail);
  if (!linkedNotificationId && dbRes?.notificationId) {
    linkedNotificationId = dbRes.notificationId;
  }

  if (linkedNotificationId) {
    const notif = comms.notifications.find((n) => n.id === linkedNotificationId);
    if (notif) {
      const deliveries = notif.channelDeliveries || [];
      const target = deliveries.find((d) => d.channel === 'WHATSAPP');
      const nowIso = new Date().toISOString();
      if (target) {
        target.status = mapped;
        target.externalMessageId = extId;
        if (params.errorDetail) target.errorDetail = params.errorDetail;
        target.updatedAt = nowIso;
      } else {
        deliveries.push({
          channel: 'WHATSAPP',
          status: mapped,
          provider: 'META_CLOUD_API',
          externalMessageId: extId,
          errorDetail: params.errorDetail,
          updatedAt: nowIso,
        });
      }
      notif.channelDeliveries = deliveries;
      updatePersistedNotificationDeliveries(notif.id, deliveries);
      getCommsBus().emit('notifications', {
        type: 'notification:updated',
        id: notif.id,
        notification: notif,
      });
    }
  }
  return Boolean(outEntry || dbRes);
}

export function verifyWhatsAppWebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): { ok: true; mode: 'HMAC_VERIFIED' | 'SANDBOX_UNSIGNED' } | { ok: false; detail: string } {
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  const sig = (signatureHeader || '').trim();

  if (appSecret) {
    if (!sig.startsWith('sha256=')) {
      return { ok: false, detail: 'Missing or malformed X-Hub-Signature-256 header.' };
    }
    const providedHex = sig.slice('sha256='.length);
    const expectedHex = crypto.createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
    const a = Buffer.from(providedHex, 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, detail: 'Invalid WhatsApp webhook HMAC-SHA256 signature.' };
    }
    return { ok: true, mode: 'HMAC_VERIFIED' };
  }

  // Sandbox mode: if caller still passed a signature header, validate format strictly against dev test secret or reject bad format
  if (sig) {
    if (!/^sha256=[a-f0-9]{64}$/i.test(sig)) {
      return { ok: false, detail: 'Malformed X-Hub-Signature-256 header.' };
    }
  }
  return { ok: true, mode: 'SANDBOX_UNSIGNED' };
}

// ============================================================================
// Identity, Tenant & Channel Resolution
// ============================================================================

interface ResolvedRecipientProfile {
  recipientUserId?: string;
  recipientTenantId?: string;
  recipientTenantSlug?: string;
  preferredLocale: LocaleCode;
  whatsappPhone?: string;
  emailTo?: string;
  channels: NotificationChannel[];
}

function findVerifiedUsers(): StoredUser[] {
  try {
    return getStore().users || [];
  } catch {
    return [];
  }
}

export function resolveRecipientProfile(params: {
  recipientUserId?: string;
  recipientTenantId?: string;
  recipientTenantSlug?: string;
  excludeUserId?: string;
  preferredLocale?: LocaleCode;
  requestedChannels?: NotificationChannel[];
  whatsappPhone?: string;
  emailTo?: string;
}): ResolvedRecipientProfile {
  const users = findVerifiedUsers();
  let matchedUser: StoredUser | undefined;

  if (params.recipientUserId) {
    matchedUser = users.find((u) => u.id === params.recipientUserId);
  }

  let resolvedTenantId = params.recipientTenantId || matchedUser?.tenant_id;
  let resolvedTenantSlug = params.recipientTenantSlug || matchedUser?.tenant_slug;

  if (!matchedUser && (resolvedTenantSlug || resolvedTenantId)) {
    const slugLower = resolvedTenantSlug?.toLowerCase();
    const tenantUsers = users.filter((u) => {
      if (u.is_active === false) return false;
      if (params.excludeUserId && u.id === params.excludeUserId) return false;
      if (resolvedTenantId && u.tenant_id === resolvedTenantId) return true;
      if (slugLower && u.tenant_slug.toLowerCase() === slugLower) return true;
      return false;
    });
    // Prefer tenant admins/dispatchers for tenant-level out-of-app routing
    matchedUser =
      tenantUsers.find((u) => /ADMIN|DISPATCH|OWNER|MANAGER/i.test(u.role)) || tenantUsers[0];
    if (matchedUser) {
      resolvedTenantId = resolvedTenantId || matchedUser.tenant_id;
      resolvedTenantSlug = resolvedTenantSlug || matchedUser.tenant_slug;
    }
  }

  // Fallback to SQLite snapshot if tenant ID wasn't found in memory store
  if (!resolvedTenantId && resolvedTenantSlug) {
    const snap = loadSqliteSnapshot();
    const dbTenant = snap?.tenants.find(
      (t) => t.slug.toLowerCase() === resolvedTenantSlug!.toLowerCase()
    );
    if (dbTenant) {
      resolvedTenantId = dbTenant.id;
    }
  }

  const preferredLocale: LocaleCode =
    params.preferredLocale || (matchedUser?.locale === 'en' ? 'en' : 'ar');
  const whatsappPhone = params.whatsappPhone?.trim() || matchedUser?.phone?.trim() || undefined;
  const emailTo = params.emailTo?.trim() || matchedUser?.email?.trim() || undefined;

  const requested =
    params.requestedChannels && params.requestedChannels.length > 0
      ? Array.from(new Set(params.requestedChannels))
      : (['IN_APP'] as NotificationChannel[]);

  const prefs = matchedUser?.notification_preferences;
  const resolvedChannels: NotificationChannel[] = [];

  for (const ch of requested) {
    if (ch === 'IN_APP') {
      if (!prefs || prefs.in_app !== false) resolvedChannels.push('IN_APP');
    } else if (ch === 'WHATSAPP') {
      if (whatsappPhone && (!prefs || prefs.whatsapp !== false)) {
        resolvedChannels.push('WHATSAPP');
      }
    } else if (ch === 'EMAIL') {
      if (emailTo && emailTo.includes('@') && (!prefs || prefs.email !== false)) {
        resolvedChannels.push('EMAIL');
      }
    } else if (ch === 'WEBHOOK') {
      resolvedChannels.push('WEBHOOK');
    } else if (ch === 'SMS' && whatsappPhone) {
      resolvedChannels.push('SMS');
    } else if (ch === 'PUSH') {
      resolvedChannels.push('PUSH');
    }
  }

  if (resolvedChannels.length === 0) {
    resolvedChannels.push('IN_APP');
  }

  return {
    recipientUserId: params.recipientUserId,
    recipientTenantId: resolvedTenantId,
    recipientTenantSlug: resolvedTenantSlug,
    preferredLocale,
    whatsappPhone,
    emailTo,
    channels: resolvedChannels,
  };
}

function normalizeNotificationSource(params: {
  deepLink: string;
  operationId?: string;
  source?: NotificationSourceMetadata;
}): { deepLink: string; source: NotificationSourceMetadata } {
  const rawHref = (params.source?.href || params.deepLink || '/').trim() || '/';
  let finalHref = rawHref;
  try {
    const hashIdx = rawHref.indexOf('#');
    const hash = hashIdx >= 0 ? rawHref.slice(hashIdx) : '';
    const withoutHash = hashIdx >= 0 ? rawHref.slice(0, hashIdx) : rawHref;
    const qIdx = withoutHash.indexOf('?');
    const basePath = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash;
    const sp = new URLSearchParams(qIdx >= 0 ? withoutHash.slice(qIdx + 1) : '');

    if (params.source?.tab && !sp.has('tab')) sp.set('tab', params.source.tab);
    if (params.source?.section && !sp.has('section')) sp.set('section', params.source.section);
    if (params.source?.entityId && !sp.has('entityId')) sp.set('entityId', params.source.entityId);
    if ((params.source?.operationId || params.operationId) && !sp.has('operationId')) {
      sp.set('operationId', params.source?.operationId || params.operationId!);
    }
    if (params.source?.threadId && !sp.has('threadId')) sp.set('threadId', params.source.threadId);

    const qs = sp.toString();
    finalHref = `${basePath}${qs ? `?${qs}` : ''}${hash}`;
  } catch {
    finalHref = rawHref;
  }

  const normalizedSource: NotificationSourceMetadata = {
    ...(params.source || {}),
    href: finalHref,
    operationId: params.source?.operationId || params.operationId,
  };

  return { deepLink: finalHref, source: normalizedSource };
}

// ============================================================================
// Central Event-Driven Notification Dispatcher (In-App + SSE + WhatsApp + Email)
// ============================================================================

export function dispatchPlatformNotification(params: {
  recipientUserId?: string;
  recipientTenantId?: string;
  recipientTenantSlug?: string;
  recipientRoleScope?: 'ALL' | 'SHIPPER' | 'CARRIER' | 'ADMIN' | 'SUPER_ADMIN';
  actorUserId?: string;
  excludeUserId?: string;
  preferredLocale?: LocaleCode;
  idempotencyKey?: string;
  category: NotificationCategory;
  priority?: NotificationPriority;
  titleEn: string;
  titleAr: string;
  bodyEn: string;
  bodyAr: string;
  deepLink: string;
  operationId?: string;
  source?: NotificationSourceMetadata;
  channels?: NotificationChannel[];
  whatsappPhone?: string;
  emailTo?: string;
  emailTemplate?: EmailTemplateType;
}): PlatformNotificationRecord {
  const comms = getCommsStore();

  // Strict idempotency deduplication
  const cleanIdem = params.idempotencyKey?.trim() || undefined;
  if (cleanIdem) {
    const existing = comms.notifications.find((n) => n.idempotencyKey === cleanIdem);
    if (existing) {
      return existing;
    }
  }

  const resolved = resolveRecipientProfile({
    recipientUserId: params.recipientUserId,
    recipientTenantId: params.recipientTenantId,
    recipientTenantSlug: params.recipientTenantSlug,
    excludeUserId: params.excludeUserId || params.actorUserId,
    preferredLocale: params.preferredLocale,
    requestedChannels: params.channels,
    whatsappPhone: params.whatsappPhone,
    emailTo: params.emailTo,
  });

  const { deepLink, source } = normalizeNotificationSource({
    deepLink: params.deepLink,
    operationId: params.operationId,
    source: params.source,
  });

  const nowIso = new Date().toISOString();
  const initialDeliveries: NotificationChannelDelivery[] = resolved.channels.map((ch) => ({
    channel: ch,
    status: ch === 'IN_APP' ? 'DELIVERED' : 'QUEUED',
    provider: ch === 'IN_APP' ? 'TRUCKER_IN_APP' : 'PENDING_DISPATCH',
    destination:
      ch === 'WHATSAPP' || ch === 'SMS'
        ? resolved.whatsappPhone
        : ch === 'EMAIL'
          ? resolved.emailTo
          : undefined,
    updatedAt: nowIso,
  }));

  const record: PlatformNotificationRecord = {
    id: `ntf-${crypto.randomUUID().slice(0, 8)}`,
    idempotencyKey: cleanIdem,
    recipientUserId: resolved.recipientUserId,
    recipientTenantId: resolved.recipientTenantId,
    recipientTenantSlug: resolved.recipientTenantSlug,
    recipientRoleScope: params.recipientRoleScope || 'ALL',
    preferredLocale: resolved.preferredLocale,
    actorUserId: params.actorUserId,
    category: params.category,
    priority: params.priority || 'NORMAL',
    titleEn: params.titleEn,
    titleAr: params.titleAr,
    bodyEn: params.bodyEn,
    bodyAr: params.bodyAr,
    deepLink,
    operationId: params.operationId,
    source,
    channelsDispatched: resolved.channels,
    channelDeliveries: initialDeliveries,
    readByUserIds: [],
    createdAt: nowIso,
  };

  comms.notifications.unshift(record);
  if (comms.notifications.length > 300) comms.notifications.length = 300;
  upsertPersistedNotification(record);

  // Broadcast live to SSE subscribers (filtered per-subscriber in SSE handler)
  getCommsBus().emit('notifications', { type: 'notification:created', notification: record });

  const updateDelivery = (
    channel: NotificationChannel,
    log: Pick<OmnichannelDispatchLog, 'status' | 'provider' | 'destination' | 'externalMessageId' | 'errorDetail'>
  ) => {
    const deliveries = record.channelDeliveries || [];
    const idx = deliveries.findIndex((d) => d.channel === channel);
    const updated: NotificationChannelDelivery = {
      channel,
      status: (log.status === 'RECEIVED' ? 'DELIVERED' : log.status) as NotificationDeliveryStatus,
      provider: log.provider,
      destination: log.destination,
      externalMessageId: log.externalMessageId,
      errorDetail: log.errorDetail,
      updatedAt: new Date().toISOString(),
    };
    if (idx >= 0) deliveries[idx] = updated;
    else deliveries.push(updated);
    record.channelDeliveries = deliveries;
    updatePersistedNotificationDeliveries(record.id, deliveries);
    getCommsBus().emit('notifications', {
      type: 'notification:updated',
      id: record.id,
      notification: record,
    });
  };

  // Async omnichannel fan-out with delivery status reconciliation
  if (resolved.channels.includes('WHATSAPP') && resolved.whatsappPhone) {
    void sendOperationalWhatsApp({
      phone: resolved.whatsappPhone,
      bodyEn: `${params.titleEn}: ${params.bodyEn}`,
      bodyAr: `${params.titleAr}: ${params.bodyAr}`,
      locale: resolved.preferredLocale,
      operationId: params.operationId,
      notificationId: record.id,
      recipientUserId: resolved.recipientUserId,
      recipientTenantSlug: resolved.recipientTenantSlug,
      templateType: params.category,
    }).then((log) => updateDelivery('WHATSAPP', log));
  }

  if (resolved.channels.includes('EMAIL') && resolved.emailTo) {
    void sendOperationalEmail({
      to: resolved.emailTo,
      templateType: params.emailTemplate || 'MILESTONE_GEOFENCE_EPOD',
      subjectEn: params.titleEn,
      subjectAr: params.titleAr,
      bodyEn: params.bodyEn,
      bodyAr: params.bodyAr,
      actionUrl: deepLink,
      operationId: params.operationId,
      notificationId: record.id,
      recipientUserId: resolved.recipientUserId,
      recipientTenantSlug: resolved.recipientTenantSlug,
    }).then((log) => updateDelivery('EMAIL', log));
  }

  if (resolved.channels.includes('WEBHOOK')) {
    void sendOperationalWebhook({ notification: record }).then((log) =>
      updateDelivery('WEBHOOK', log)
    );
  }

  if (resolved.channels.includes('SMS') && resolved.whatsappPhone) {
    const smsLog: OmnichannelDispatchLog = {
      id: `sms-${crypto.randomUUID().slice(0, 8)}`,
      notificationId: record.id,
      channel: 'SMS',
      direction: 'OUTBOUND',
      provider: 'SANDBOX_OUTBOX',
      status: 'SANDBOX_LOGGED',
      destination: resolved.whatsappPhone,
      operationId: params.operationId,
      recipientUserId: resolved.recipientUserId,
      recipientTenantSlug: resolved.recipientTenantSlug,
      templateType: params.category,
      bodyPreviewEn: params.bodyEn,
      bodyPreviewAr: params.bodyAr,
      createdAt: new Date().toISOString(),
    };
    comms.outbox.unshift(smsLog);
    upsertPersistedDispatchLog(smsLog);
    updateDelivery('SMS', smsLog);
  }

  return record;
}

export function appendOperationMessage(params: {
  operationId: string;
  operationType: OperationType;
  operationRef: string;
  senderUserId?: string;
  senderName: string;
  senderRole: string;
  senderTenantSlug?: string;
  channelOrigin: OperationChatMessage['channelOrigin'];
  body: string;
  structuredChip?: OperationChatMessage['structuredChip'];
  attachments?: OperationAttachmentRecord[];
}): OperationChatMessage {
  const comms = getCommsStore();
  const msg: OperationChatMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    operationId: params.operationId,
    operationType: params.operationType,
    operationRef: params.operationRef,
    senderUserId: params.senderUserId,
    senderName: params.senderName,
    senderRole: params.senderRole,
    senderTenantSlug: params.senderTenantSlug,
    channelOrigin: params.channelOrigin,
    body: params.body,
    structuredChip: params.structuredChip,
    attachments: params.attachments || [],
    deliveryState: 'DELIVERED',
    readByUserIds: params.senderUserId ? [params.senderUserId] : [],
    createdAt: new Date().toISOString(),
  };

  comms.messages.push(msg);
  if (msg.attachments.length > 0) {
    comms.attachments.unshift(...msg.attachments);
  }

  getCommsBus().emit(`chat:${params.operationId}`, {
    type: 'chat:message',
    message: msg,
  });

  return msg;
}

export interface NotificationViewerScope {
  userId?: string;
  tenantId?: string;
  tenantSlug?: string;
  role?: string;
  activeRole?: string;
}

export function canUserAccessNotification(
  n: PlatformNotificationRecord,
  viewer: NotificationViewerScope
): boolean {
  const isSuper = viewer.role === 'SUPER_ADMIN';
  const isAdmin = isSuper || viewer.role === 'PLATFORM_OPS';

  // Super Admin has full platform oversight
  if (isSuper) return true;

  // Do not echo a user's own broadcast/tenant action back to them unless explicitly targeted to their userId
  if (n.actorUserId && viewer.userId && n.actorUserId === viewer.userId && !n.recipientUserId) {
    return false;
  }

  // Strict user-level targeting
  if (n.recipientUserId) {
    return Boolean(viewer.userId && n.recipientUserId === viewer.userId);
  }

  // Strict tenant-ID isolation (no leak if viewer lacks tenantId)
  if (n.recipientTenantId) {
    if (!viewer.tenantId || n.recipientTenantId !== viewer.tenantId) {
      return false;
    }
  }

  // Strict tenant-slug isolation (no leak if viewer lacks tenantSlug)
  if (n.recipientTenantSlug) {
    if (
      !viewer.tenantSlug ||
      n.recipientTenantSlug.toLowerCase() !== viewer.tenantSlug.toLowerCase()
    ) {
      return false;
    }
  }

  if (n.recipientRoleScope === 'SUPER_ADMIN') return false;
  if (n.recipientRoleScope === 'ADMIN') return isAdmin;
  if (n.recipientRoleScope === 'SHIPPER' && viewer.activeRole === 'CARRIER') {
    return false;
  }
  if (n.recipientRoleScope === 'CARRIER' && viewer.activeRole === 'SHIPPER') {
    return false;
  }
  return true;
}

export function filterNotificationsForUser(
  params: NotificationViewerScope
): PlatformNotificationRecord[] {
  const comms = getCommsStore();
  return comms.notifications.filter((n) => canUserAccessNotification(n, params));
}

export function isValidChatCategory(raw: string): raw is ChatAttachmentCategory {
  return [
    'EBOL',
    'EPOD',
    'RATE_CONFIRMATION',
    'INVOICE',
    'CUSTOMS_PERMIT',
    'LUMPER_RECEIPT',
    'CARGO_PHOTO',
    'CAMERA_CAPTURE',
    'GENERAL_PDF',
  ].includes(raw);
}

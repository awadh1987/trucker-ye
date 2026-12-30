import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import type {
  ChatAttachmentCategory,
  EmailTemplateType,
  LocaleCode,
  NotificationCategory,
  NotificationChannel,
  NotificationPriority,
  NotificationSourceMetadata,
  OperationAttachmentRecord,
  OperationChatMessage,
  OperationType,
  PlatformNotificationRecord,
} from '@trucker-os/shared-contracts';
import { getRequestUser } from './adminRbac';
import { getStore } from './mockStore';
import { findShipmentByAnyIdentifier } from './operationsEngine';
import {
  appendOperationMessage,
  canUserAccessNotification,
  dispatchPlatformNotification,
  filterNotificationsForUser,
  getCommsBus,
  getCommsStore,
  isValidChatCategory,
  readValidatedChatAttachment,
  reconcileWhatsAppStatusCallback,
  saveValidatedChatAttachment,
  sendOperationalEmail,
  sendOperationalWhatsApp,
  verifyWhatsAppWebhookSignature,
} from './commsEngine';
import {
  updatePersistedNotificationReadBy,
  upsertPersistedDispatchLog,
} from './sqlitePersistence';

const SSE_SHUTDOWN_EVENT = '__sse_shutdown__';

const globalSseHooks = globalThis as unknown as {
  __TRUCKER_SSE_SHUTDOWN_HOOK__?: boolean;
};

function ensureSseShutdownHook(): void {
  if (globalSseHooks.__TRUCKER_SSE_SHUTDOWN_HOOK__) return;
  globalSseHooks.__TRUCKER_SSE_SHUTDOWN_HOOK__ = true;
  const emitShutdown = () => {
    getCommsBus().emit(SSE_SHUTDOWN_EVENT);
  };
  process.once('SIGTERM', emitShutdown);
  process.once('SIGINT', emitShutdown);
}

function createSseStreamResponse(
  req: NextRequest,
  registerListeners: (
    sendEvent: (eventName: string, payload: unknown) => void
  ) => () => void
): NextResponse {
  ensureSseShutdownHook();
  const bus = getCommsBus();
  const encoder = new TextEncoder();

  let closed = false;
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  let unregisterBus: (() => void) | null = null;
  let onShutdown: (() => void) | null = null;
  let onAbort: (() => void) | null = null;

  const closeStream = (controller?: ReadableStreamDefaultController<Uint8Array>) => {
    if (closed) return;
    closed = true;
    if (keepAlive) {
      clearInterval(keepAlive);
      keepAlive = null;
    }
    if (unregisterBus) {
      try {
        unregisterBus();
      } catch { }
      unregisterBus = null;
    }
    if (onShutdown) {
      bus.off(SSE_SHUTDOWN_EVENT, onShutdown);
      onShutdown = null;
    }
    if (onAbort) {
      req.signal.removeEventListener('abort', onAbort);
      onAbort = null;
    }
    if (controller) {
      try {
        controller.close();
      } catch { }
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enqueueRaw = (chunk: string): boolean => {
        if (closed) return false;
        try {
          controller.enqueue(encoder.encode(chunk));
          return true;
        } catch {
          closeStream(controller);
          return false;
        }
      };

      const sendEvent = (eventName: string, payload: unknown) => {
        enqueueRaw(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      enqueueRaw('retry: 5000\n\n');
      unregisterBus = registerListeners(sendEvent);

      keepAlive = setInterval(() => {
        enqueueRaw(`: keepalive ${Date.now()}\n\n`);
      }, 15_000);

      onShutdown = () => {
        sendEvent('reconnect', { reason: 'server_restart' });
        closeStream(controller);
      };
      bus.on(SSE_SHUTDOWN_EVENT, onShutdown);

      onAbort = () => {
        closeStream(controller);
      };
      if (req.signal.aborted) {
        closeStream(controller);
        return;
      }
      req.signal.addEventListener('abort', onAbort, { once: true });
    },
    cancel() {
      closeStream();
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform, must-revalidate',
      'X-Accel-Buffering': 'no',
      'Content-Encoding': 'none',
    },
  });
}

const VALID_OP_TYPES: OperationType[] = [
  'SHIPMENT',
  'RENTAL',
  'WAREHOUSE_DISPATCH',
  'MARKETPLACE_NEGOTIATION',
  'TENANT_SUPPORT',
];

function parseOperationType(raw: string): OperationType {
  const upper = raw.toUpperCase() as OperationType;
  return VALID_OP_TYPES.includes(upper) ? upper : 'SHIPMENT';
}

function buildAttachmentsVaultForOperation(operationId: string): OperationAttachmentRecord[] {
  const comms = getCommsStore();
  const chatAttachments = comms.attachments.filter((a) => a.operationId === operationId);

  // Merge Phase 4 eBOL/ePOD shipment documents seamlessly into the unified Operation Vault
  const store = getStore();
  const shipment = findShipmentByAnyIdentifier(operationId);
  const shipmentDocs: OperationAttachmentRecord[] = shipment
    ? store.documents
      .filter((d) => d.shipmentId === shipment.id)
      .map((d) => ({
        id: `vault-${d.id}`,
        operationId,
        operationType: 'SHIPMENT',
        category: (d.category === 'EBOL' || d.category === 'EPOD' ? d.category : 'CARGO_PHOTO') as ChatAttachmentCategory,
        originalFileName: d.fileName,
        storedFileName: d.fileName,
        fileUrl: d.fileUrl,
        mimeType: (d.mimeType === 'application/pdf' ||
          d.mimeType === 'image/jpeg' ||
          d.mimeType === 'image/webp'
          ? d.mimeType
          : 'image/png') as OperationAttachmentRecord['mimeType'],
        sizeBytes: 0,
        captureSource: 'FILE_UPLOAD',
        uploadedByName: d.uploadedByName,
        uploadedByRole: d.uploadedByRole,
        uploadedAt: d.uploadedAt,
        notes: d.notes || (d.signerName ? `Signed by ${d.signerName}` : undefined),
      }))
    : [];

  return [...chatAttachments, ...shipmentDocs];
}

// ============================================================================
// GET Handlers: Media Serving, Chat Threads, Live SSE Streams, Notifications, Outbox
// ============================================================================

function canUserAccessOperation(
  authUser: NonNullable<ReturnType<typeof getRequestUser>>,
  operationId: string
): boolean {
  if (authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS') {
    return true;
  }
  const userSlug = (authUser.tenant_slug || '').toLowerCase();
  const shp = findShipmentByAnyIdentifier(operationId);
  if (shp) {
    if (
      userSlug &&
      (shp.shipperSlug?.toLowerCase() === userSlug ||
        shp.assignedCarrierSlug?.toLowerCase() === userSlug)
    ) {
      return true;
    }
    return false;
  }
  const comms = getCommsStore();
  const threadMsgs = comms.messages.filter((m) => m.operationId === operationId);
  const threadAtts = comms.attachments.filter((a) => a.operationId === operationId);
  if (threadMsgs.length === 0 && threadAtts.length === 0) {
    return false;
  }
  if (
    threadMsgs.some(
      (m) =>
        m.senderUserId === authUser.id ||
        m.senderName === authUser.full_name_en ||
        m.senderName === authUser.full_name_ar
    )
  ) {
    return true;
  }
  if (
    threadAtts.some(
      (a) =>
        a.uploadedByName === authUser.full_name_en ||
        a.uploadedByName === authUser.full_name_ar
    )
  ) {
    return true;
  }
  return false;
}

export async function handleCommsGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  // 1. Meta WhatsApp Cloud API Webhook Verification Challenge (GET — public webhook endpoint)
  if (path[0] === 'communications' && path[1] === 'whatsapp' && path[2] === 'webhook') {
    const mode = req.nextUrl.searchParams.get('hub.mode');
    const token = req.nextUrl.searchParams.get('hub.verify_token') || '';
    const challenge = req.nextUrl.searchParams.get('hub.challenge') || '';
    const envToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
    const isProd =
      process.env.NODE_ENV === 'production' || process.env.TRUCKER_ENV === 'production';
    if (!envToken && isProd) {
      return NextResponse.json(
        { detail: 'WHATSAPP_WEBHOOK_VERIFY_TOKEN is required in production.' },
        { status: 503 }
      );
    }
    const expectedToken = envToken || 'trucker-ye-webhook-verify';
    const tokenMatches =
      token.length > 0 &&
      token.length === expectedToken.length &&
      crypto.timingSafeEqual(Buffer.from(token), Buffer.from(expectedToken));
    if (mode === 'subscribe' && tokenMatches) {
      return new NextResponse(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    return NextResponse.json({ detail: 'Webhook verification token mismatch.' }, { status: 403 });
  }

  // All other communications, chat attachments, and notification endpoints require authentication
  const authUser = getRequestUser(req);
  if (!authUser) {
    return NextResponse.json(
      { detail: 'Authentication required for communications and notifications.' },
      { status: 401 }
    );
  }

  // 2. Safe path-confined chat attachment download/preview (PDF / JPEG / PNG / WebP, tenant-scoped)
  if (path[0] === 'media' && path[1] === 'chat' && path[2]) {
    const storedName = decodeURIComponent(path[2]);
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    if (!isAdmin) {
      const comms = getCommsStore();
      const att = comms.attachments.find(
        (a) => a.storedFileName === storedName || a.fileUrl.endsWith(`/${storedName}`)
      );
      if (!att || !canUserAccessOperation(authUser, att.operationId)) {
        return NextResponse.json(
          { detail: 'Forbidden: Attachment not accessible to this account.' },
          { status: 403 }
        );
      }
    }
    const file = readValidatedChatAttachment(path[2]);
    if (!file.ok) {
      return NextResponse.json({ detail: 'Attachment not found.' }, { status: 404 });
    }
    const downloadFlag = req.nextUrl.searchParams.get('download') === '1';
    const safeName = path[2].replace(/[^a-zA-Z0-9._-]/g, '_');
    return new NextResponse(new Uint8Array(file.buffer), {
      status: 200,
      headers: {
        'Content-Type': file.mimeType,
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `${downloadFlag ? 'attachment' : 'inline'}; filename="${safeName}"`,
        'Cache-Control': 'private, max-age=3600',
      },
    });
  }

  // 3. Per-Operation Chat Thread + Unified Attachments Vault (tenant-scoped)
  if (path[0] === 'communications' && path[1] === 'threads' && path[2]) {
    const operationId = decodeURIComponent(path[2]);
    if (!canUserAccessOperation(authUser, operationId)) {
      return NextResponse.json(
        { detail: 'Forbidden: Cross-tenant operation thread access blocked.' },
        { status: 403 }
      );
    }
    const comms = getCommsStore();
    const messages = comms.messages.filter((m) => m.operationId === operationId);
    const attachments = buildAttachmentsVaultForOperation(operationId);
    return NextResponse.json({
      operationId,
      messages,
      attachments,
      totalMessages: messages.length,
      totalAttachments: attachments.length,
    });
  }

  // 4. Real-Time SSE Stream for a Per-Operation Chat Thread (tenant-scoped)
  if (path[0] === 'communications' && path[1] === 'stream') {
    const operationId = req.nextUrl.searchParams.get('operation_id') || '';
    if (!operationId) {
      return NextResponse.json({ detail: 'operation_id query param is required.' }, { status: 400 });
    }
    if (!canUserAccessOperation(authUser, operationId)) {
      return NextResponse.json(
        { detail: 'Forbidden: Cross-tenant operation stream access blocked.' },
        { status: 403 }
      );
    }
    const bus = getCommsBus();
    const eventKey = `chat:${operationId}`;

    return createSseStreamResponse(req, (sendEvent) => {
      sendEvent('connected', { operationId, timestamp: new Date().toISOString() });
      const onChatEvent = (payload: { type: string;[k: string]: unknown }) => {
        sendEvent(payload.type, payload);
      };
      bus.on(eventKey, onChatEvent);
      return () => {
        bus.off(eventKey, onChatEvent);
      };
    });
  }

  // 5. WhatsApp & Email Outbox Log (strictly scoped by tenant/user unless platform admin)
  if (path[0] === 'communications' && path[1] === 'outbox') {
    const operationId = req.nextUrl.searchParams.get('operation_id') || '';
    const comms = getCommsStore();
    const isAdmin = authUser.role === 'SUPER_ADMIN' || authUser.role === 'PLATFORM_OPS';
    const baseItems = operationId
      ? comms.outbox.filter((o) => o.operationId === operationId)
      : comms.outbox;
    const scopedItems = isAdmin
      ? baseItems
      : baseItems.filter((o) => {
        if (o.recipientUserId && o.recipientUserId === authUser.id) return true;
        if (
          o.recipientTenantSlug &&
          authUser.tenant_slug &&
          o.recipientTenantSlug.toLowerCase() === authUser.tenant_slug.toLowerCase()
        ) {
          return true;
        }
        if (o.operationId) {
          const shp = findShipmentByAnyIdentifier(o.operationId);
          if (
            shp &&
            authUser.tenant_slug &&
            (shp.shipperSlug?.toLowerCase() === authUser.tenant_slug.toLowerCase() ||
              shp.assignedCarrierSlug?.toLowerCase() === authUser.tenant_slug.toLowerCase())
          ) {
            return true;
          }
        }
        return false;
      });
    const items = scopedItems.slice(0, 50);
    return NextResponse.json({ outbox: items, total: items.length });
  }

  // 6. Notification Engine — List Notifications, Unread Count & Channel Delivery Summary
  if (path[0] === 'notifications' && !path[1]) {
    const readerKey = authUser.id;
    const items = filterNotificationsForUser({
      userId: authUser.id,
      tenantId: authUser.tenant_id,
      tenantSlug: authUser.tenant_slug,
      role: authUser.role,
      activeRole: authUser.active_role,
    });
    const unreadCount = items.filter((n) => !n.readByUserIds.includes(readerKey)).length;
    const highPriorityUnreadCount = items.filter(
      (n) =>
        !n.readByUserIds.includes(readerKey) &&
        (n.priority === 'HIGH' || n.priority === 'CRITICAL')
    ).length;

    const channelSummary: Record<string, number> = {
      DELIVERED: 0,
      SENT: 0,
      SANDBOX_LOGGED: 0,
      QUEUED: 0,
      FAILED: 0,
    };
    for (const item of items.slice(0, 60)) {
      for (const del of item.channelDeliveries || []) {
        channelSummary[del.status] = (channelSummary[del.status] || 0) + 1;
      }
    }

    return NextResponse.json({
      notifications: items.slice(0, 60),
      unreadCount,
      highPriorityUnreadCount,
      readerKey,
      viewerScope: {
        userId: authUser.id,
        tenantId: authUser.tenant_id,
        tenantSlug: authUser.tenant_slug,
        role: authUser.role,
        activeRole: authUser.active_role,
        preferredLocale: authUser.locale,
      },
      channelSummary,
    });
  }

  // 7. Real-Time SSE Stream for Notification Bell & Inbox Drawer (strictly scoped per viewer!)
  if (path[0] === 'notifications' && path[1] === 'stream') {
    const bus = getCommsBus();
    const viewerScope = {
      userId: authUser.id,
      tenantId: authUser.tenant_id,
      tenantSlug: authUser.tenant_slug,
      role: authUser.role,
      activeRole: authUser.active_role,
    };

    return createSseStreamResponse(req, (sendEvent) => {
      sendEvent('connected', {
        timestamp: new Date().toISOString(),
        readerKey: authUser.id,
        tenantSlug: authUser.tenant_slug,
      });
      const onNotification = (payload: {
        type: string;
        notification?: PlatformNotificationRecord;
        readerKey?: string;
        [k: string]: unknown;
      }) => {
        if (payload.type === 'notification:read-all') {
          if (payload.readerKey === authUser.id) {
            sendEvent(payload.type, payload);
          }
          return;
        }
        if (payload.notification) {
          if (!canUserAccessNotification(payload.notification, viewerScope)) {
            return;
          }
        }
        sendEvent(payload.type, payload);
      };
      bus.on('notifications', onNotification);
      return () => {
        bus.off('notifications', onNotification);
      };
    });
  }

  return NextResponse.json({ detail: 'Communications endpoint not found.' }, { status: 404 });
}

// ============================================================================
// POST Multipart / Raw-Body Handlers (Before Generic JSON Parse in route.ts)
// ============================================================================

export async function handleCommsSpecialPost(
  req: NextRequest,
  path: string[]
): Promise<NextResponse | null> {
  // 1. WhatsApp Inbound Webhook (requires raw body for exact HMAC-SHA256 verification!)
  if (path[0] === 'communications' && path[1] === 'whatsapp' && path[2] === 'webhook') {
    const rawBody = await req.text();
    const sigCheck = verifyWhatsAppWebhookSignature(
      rawBody,
      req.headers.get('x-hub-signature-256')
    );
    if (!sigCheck.ok) {
      return NextResponse.json({ detail: sigCheck.detail }, { status: 401 });
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      return NextResponse.json({ detail: 'Invalid webhook JSON payload.' }, { status: 400 });
    }

    // Parse Meta Cloud API entry format OR direct/Twilio-style webhook payload
    let fromPhone = String(payload.from || payload.From || '+967777000000').replace(/^whatsapp:/, '');
    let senderName = String(payload.sender_name || payload.ProfileName || 'WhatsApp Partner');
    let textBody = String(payload.body || payload.Body || payload.text || '').trim();
    let explicitOpId = String(payload.operation_id || '').trim();

    if (Array.isArray(payload.entry)) {
      const firstEntry = payload.entry[0] as Record<string, unknown> | undefined;
      const changes = Array.isArray(firstEntry?.changes)
        ? (firstEntry.changes[0] as Record<string, unknown> | undefined)
        : undefined;
      const value = changes?.value as Record<string, unknown> | undefined;

      // Reconcile Meta Cloud API delivery status callbacks (sent / delivered / read / failed)
      const statuses = Array.isArray(value?.statuses)
        ? (value.statuses as Array<Record<string, unknown>>)
        : [];
      if (statuses.length > 0 && !Array.isArray(value?.messages)) {
        let reconciled = 0;
        for (const st of statuses) {
          const extId = String(st.id || '').trim();
          const stName = String(st.status || '').trim();
          const errors = Array.isArray(st.errors)
            ? (st.errors as Array<Record<string, unknown>>)
            : [];
          const errTitle = errors[0]?.title ? String(errors[0].title) : undefined;
          if (
            extId &&
            reconcileWhatsAppStatusCallback({
              externalMessageId: extId,
              rawStatus: stName,
              errorDetail: errTitle,
            })
          ) {
            reconciled += 1;
          }
        }
        return NextResponse.json({
          ok: true,
          verification_mode: sigCheck.mode,
          statuses_reconciled: reconciled,
        });
      }

      const contacts = Array.isArray(value?.contacts)
        ? (value.contacts[0] as Record<string, unknown> | undefined)
        : undefined;
      const messages = Array.isArray(value?.messages)
        ? (value.messages[0] as Record<string, unknown> | undefined)
        : undefined;
      if (messages) {
        fromPhone = String(messages.from || fromPhone);
        const textObj = messages.text as Record<string, unknown> | undefined;
        textBody = String(textObj?.body || textBody).trim();
      }
      if (contacts) {
        const prof = contacts.profile as Record<string, unknown> | undefined;
        senderName = String(prof?.name || senderName);
      }
    }

    if (!textBody) {
      return NextResponse.json({ ok: true, ignored: true, verification_mode: sigCheck.mode });
    }

    // Resolve target operation from explicit ID or shipment ref pattern (e.g. TRK-2026-101)
    const refMatch = textBody.match(/TRK-\d{4}-\d+/i);
    const matchedShipment =
      (explicitOpId ? findShipmentByAnyIdentifier(explicitOpId) : undefined) ||
      (refMatch ? findShipmentByAnyIdentifier(refMatch[0]) : undefined) ||
      getStore().shipments[0];

    const targetOpId = explicitOpId || matchedShipment?.id || 'shp-101';
    const targetRef = matchedShipment?.ref || targetOpId.toUpperCase();

    const comms = getCommsStore();
    const inboundEntry = {
      id: `wain-${crypto.randomUUID().slice(0, 8)}`,
      channel: 'WHATSAPP' as const,
      direction: 'INBOUND' as const,
      provider: (sigCheck.mode === 'HMAC_VERIFIED' ? 'META_CLOUD_API' : 'SANDBOX_OUTBOX') as
        | 'META_CLOUD_API'
        | 'SANDBOX_OUTBOX',
      status: 'RECEIVED' as const,
      destination: fromPhone,
      operationId: targetOpId,
      recipientTenantSlug: matchedShipment?.shipperSlug || matchedShipment?.assignedCarrierSlug,
      bodyPreviewEn: textBody,
      bodyPreviewAr: textBody,
      createdAt: new Date().toISOString(),
    };
    comms.outbox.unshift(inboundEntry);
    upsertPersistedDispatchLog(inboundEntry);

    const ingested = appendOperationMessage({
      operationId: targetOpId,
      operationType: 'SHIPMENT',
      operationRef: targetRef,
      senderName: `${senderName} (${fromPhone})`,
      senderRole: 'WHATSAPP_PARTNER',
      channelOrigin: 'WHATSAPP_INBOUND',
      body: textBody,
    });

    const chatHref = matchedShipment
      ? `/shipments/${matchedShipment.id}?section=chat&threadId=${encodeURIComponent(targetOpId)}#operation-comms-hub`
      : `/shipper-portal?tab=SHIPMENTS&operationId=${encodeURIComponent(targetOpId)}&section=chat`;

    dispatchPlatformNotification({
      recipientTenantSlug: matchedShipment?.shipperSlug || undefined,
      recipientRoleScope: matchedShipment?.shipperSlug ? 'ALL' : 'ADMIN',
      idempotencyKey: `wa-in:${ingested.id}`,
      category: 'CHAT_MESSAGE',
      priority: 'HIGH',
      titleEn: `Inbound WhatsApp Message on ${targetRef}`,
      titleAr: `رسالة واتساب واردة على العملية ${targetRef}`,
      bodyEn: `${senderName}: ${textBody.slice(0, 140)}`,
      bodyAr: `${senderName}: ${textBody.slice(0, 140)}`,
      deepLink: chatHref,
      operationId: targetOpId,
      source: {
        href: chatHref,
        portal: matchedShipment ? 'shipments' : 'shipper-portal',
        section: 'chat',
        entityType: 'CHAT_THREAD',
        entityId: targetOpId,
        operationId: targetOpId,
        threadId: targetOpId,
        labelEn: `WhatsApp Thread · ${targetRef}`,
        labelAr: `محادثة واتساب · ${targetRef}`,
      },
      channels: ['IN_APP', 'EMAIL'],
    });

    return NextResponse.json(
      {
        ok: true,
        verification_mode: sigCheck.mode,
        operation_id: targetOpId,
        message: ingested,
      },
      { status: 201 }
    );
  }

  // 2. Multipart Chat Message + PDF / Photo / Live Camera Capture Upload
  if (
    path[0] === 'communications' &&
    path[1] === 'threads' &&
    path[2] &&
    path[3] === 'messages' &&
    (req.headers.get('content-type') || '').includes('multipart/form-data')
  ) {
    const operationId = decodeURIComponent(path[2]);
    const user = getRequestUser(req);
    if (!user) {
      return NextResponse.json(
        { detail: 'Authentication required to upload chat attachments.' },
        { status: 401 }
      );
    }
    try {
      const formData = await req.formData();
      const bodyText = String(formData.get('body') || '').trim();
      const operationType = parseOperationType(String(formData.get('operation_type') || 'SHIPMENT'));
      const operationRef = String(formData.get('operation_ref') || operationId.toUpperCase()).trim();
      const rawCategory = String(formData.get('category') || 'CARGO_PHOTO').toUpperCase();
      const category: ChatAttachmentCategory = isValidChatCategory(rawCategory)
        ? rawCategory
        : 'CARGO_PHOTO';
      const rawSource = String(formData.get('capture_source') || 'FILE_UPLOAD').toUpperCase();
      const captureSource: OperationAttachmentRecord['captureSource'] =
        rawSource === 'MOBILE_CAMERA' || rawSource === 'LIVE_VIEWFINDER'
          ? rawSource
          : 'FILE_UPLOAD';
      const notes = String(formData.get('notes') || '').trim() || undefined;

      const fileEntries = formData.getAll('file').filter((f) => typeof f !== 'string') as File[];
      if (!bodyText && fileEntries.length === 0) {
        return NextResponse.json(
          { detail: 'Please enter a message or attach a PDF/photo/camera capture.' },
          { status: 400 }
        );
      }

      const senderName = user ? user.full_name_en : String(formData.get('sender_name') || 'Operations Guest');
      const senderRole = user ? user.role : 'GUEST';

      const savedAttachments: OperationAttachmentRecord[] = [];
      for (const file of fileEntries.slice(0, 4)) {
        const buf = Buffer.from(await file.arrayBuffer());
        const saved = saveValidatedChatAttachment({
          buffer: buf,
          declaredMime: file.type || '',
          originalName: file.name || 'capture.jpg',
        });
        if (!saved.ok) {
          return NextResponse.json({ detail: saved.detail }, { status: 400 });
        }
        savedAttachments.push({
          id: `att-${crypto.randomUUID().slice(0, 8)}`,
          operationId,
          operationType,
          category: saved.mimeType === 'application/pdf' && category === 'CARGO_PHOTO' ? 'GENERAL_PDF' : category,
          originalFileName: saved.originalFileName,
          storedFileName: saved.storedFileName,
          fileUrl: saved.fileUrl,
          mimeType: saved.mimeType,
          sizeBytes: saved.sizeBytes,
          captureSource,
          uploadedByName: senderName,
          uploadedByRole: senderRole,
          uploadedAt: new Date().toISOString(),
          notes,
        });
      }

      const msg = appendOperationMessage({
        operationId,
        operationType,
        operationRef,
        senderUserId: user?.id,
        senderName,
        senderRole,
        senderTenantSlug: user?.tenant_slug,
        channelOrigin: 'IN_APP',
        body:
          bodyText ||
          (savedAttachments[0]?.mimeType === 'application/pdf'
            ? `Uploaded PDF document (${savedAttachments[0].originalFileName})`
            : `Captured & uploaded operation photo (${savedAttachments[0]?.originalFileName})`),
        attachments: savedAttachments,
      });

      const shipment = findShipmentByAnyIdentifier(operationId);
      const counterpartyTenantSlug = shipment
        ? shipment.shipperSlug?.toLowerCase() === user.tenant_slug?.toLowerCase()
          ? shipment.assignedCarrierSlug || undefined
          : shipment.shipperSlug || undefined
        : user.tenant_slug || undefined;
      const chatHref = shipment
        ? `/shipments/${shipment.id}?section=${savedAttachments.length > 0 ? 'vault' : 'chat'}&threadId=${encodeURIComponent(operationId)}#operation-comms-hub`
        : `/shipper-portal?tab=SHIPMENTS&operationId=${encodeURIComponent(operationId)}&section=chat`;

      dispatchPlatformNotification({
        recipientTenantSlug: counterpartyTenantSlug,
        recipientRoleScope: 'ALL',
        actorUserId: user.id,
        excludeUserId: user.id,
        idempotencyKey: `chat:${msg.id}`,
        category: savedAttachments.length > 0 ? 'CHAT_ATTACHMENT' : 'CHAT_MESSAGE',
        priority: savedAttachments.length > 0 ? 'HIGH' : 'NORMAL',
        titleEn:
          savedAttachments.length > 0
            ? `New ${savedAttachments[0].category.replace('_', ' ')} Uploaded — ${operationRef}`
            : `New Operation Message — ${operationRef}`,
        titleAr:
          savedAttachments.length > 0
            ? `تم رفع مستند/صورة جديدة — ${operationRef}`
            : `رسالة جديدة على العملية — ${operationRef}`,
        bodyEn: `${senderName}: ${msg.body.slice(0, 140)}`,
        bodyAr: `${senderName}: ${msg.body.slice(0, 140)}`,
        deepLink: chatHref,
        operationId,
        source: {
          href: chatHref,
          portal: shipment ? 'shipments' : 'shipper-portal',
          section: savedAttachments.length > 0 ? 'vault' : 'chat',
          entityType: savedAttachments.length > 0 ? 'CHAT_ATTACHMENT' : 'CHAT_THREAD',
          entityId: operationId,
          operationId,
          threadId: operationId,
          labelEn:
            savedAttachments.length > 0
              ? `Media Vault · ${operationRef}`
              : `Operation Chat · ${operationRef}`,
          labelAr:
            savedAttachments.length > 0
              ? `خزنة المستندات · ${operationRef}`
              : `محادثة العملية · ${operationRef}`,
        },
        channels: savedAttachments.length > 0 ? ['IN_APP', 'WHATSAPP', 'EMAIL'] : ['IN_APP', 'WHATSAPP'],
      });

      return NextResponse.json(
        {
          message: msg,
          attachments: buildAttachmentsVaultForOperation(operationId),
        },
        { status: 201 }
      );
    } catch {
      return NextResponse.json(
        { detail: 'Failed to process attachment upload.' },
        { status: 400 }
      );
    }
  }

  return null;
}

// ============================================================================
// POST JSON Handlers: Chat Messages, Read Receipts, WhatsApp, Email, Notifications
// ============================================================================

export async function handleCommsJsonPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for communications and notification actions.' },
      { status: 401 }
    );
  }

  // 1. JSON Text / Structured-Chip Chat Message
  if (path[0] === 'communications' && path[1] === 'threads' && path[2] && path[3] === 'messages') {
    const operationId = decodeURIComponent(path[2]);
    const textBody = String(body.body || '').trim();
    if (!textBody) {
      return NextResponse.json({ detail: 'Message body is required.' }, { status: 400 });
    }
    const operationType = parseOperationType(String(body.operation_type || 'SHIPMENT'));
    const operationRef = String(body.operation_ref || operationId.toUpperCase()).trim();
    const senderName = user ? user.full_name_en : String(body.sender_name || 'Operations Guest');
    const senderRole = user ? user.role : 'GUEST';

    const chipRaw = body.structured_chip as OperationChatMessage['structuredChip'] | undefined;
    const msg = appendOperationMessage({
      operationId,
      operationType,
      operationRef,
      senderUserId: user?.id,
      senderName,
      senderRole,
      senderTenantSlug: user?.tenant_slug,
      channelOrigin: 'IN_APP',
      body: textBody,
      structuredChip: chipRaw,
    });

    const shipment = findShipmentByAnyIdentifier(operationId);
    const counterpartyTenantSlug = shipment
      ? shipment.shipperSlug?.toLowerCase() === user.tenant_slug?.toLowerCase()
        ? shipment.assignedCarrierSlug || undefined
        : shipment.shipperSlug || undefined
      : user.tenant_slug || undefined;
    const isUrgentChip =
      chipRaw?.kind === 'DETENTION_ALERT' || chipRaw?.kind === 'EPOD_READY';
    const chatHref = shipment
      ? `/shipments/${shipment.id}?section=chat&threadId=${encodeURIComponent(operationId)}#operation-comms-hub`
      : `/shipper-portal?tab=SHIPMENTS&operationId=${encodeURIComponent(operationId)}&section=chat`;

    const chatNotification = dispatchPlatformNotification({
      recipientTenantSlug: counterpartyTenantSlug,
      recipientRoleScope: 'ALL',
      actorUserId: user.id,
      excludeUserId: user.id,
      idempotencyKey: `chat:${msg.id}`,
      category: 'CHAT_MESSAGE',
      priority: isUrgentChip ? 'HIGH' : 'NORMAL',
      titleEn: `New Message on ${operationRef}`,
      titleAr: `رسالة جديدة على العملية ${operationRef}`,
      bodyEn: `${senderName}: ${textBody.slice(0, 140)}`,
      bodyAr: `${senderName}: ${textBody.slice(0, 140)}`,
      deepLink: chatHref,
      operationId,
      source: {
        href: chatHref,
        portal: shipment ? 'shipments' : 'shipper-portal',
        section: 'chat',
        entityType: 'CHAT_THREAD',
        entityId: operationId,
        operationId,
        threadId: operationId,
        labelEn: `Operation Chat · ${operationRef}`,
        labelAr: `محادثة العملية · ${operationRef}`,
      },
      channels: isUrgentChip ? ['IN_APP', 'WHATSAPP', 'EMAIL'] : ['IN_APP', 'WHATSAPP'],
    });

    return NextResponse.json({ message: msg, notification: chatNotification }, { status: 201 });
  }

  // 2. Mark Thread Messages Read
  if (path[0] === 'communications' && path[1] === 'threads' && path[2] && path[3] === 'read') {
    const operationId = decodeURIComponent(path[2]);
    const readerKey = user?.id || 'guest';
    const comms = getCommsStore();
    let updated = 0;
    for (const m of comms.messages) {
      if (m.operationId === operationId && !m.readByUserIds.includes(readerKey)) {
        m.readByUserIds.push(readerKey);
        m.deliveryState = 'READ';
        updated += 1;
      }
    }
    if (updated > 0) {
      getCommsBus().emit(`chat:${operationId}`, {
        type: 'chat:read',
        operationId,
        readerKey,
        updatedCount: updated,
      });
    }
    return NextResponse.json({ ok: true, updatedCount: updated });
  }

  // 3. Outbound WhatsApp Operational Dispatch
  if (path[0] === 'communications' && path[1] === 'whatsapp' && path[2] === 'send') {
    const phone = String(body.phone || '').trim();
    const bodyEn = String(body.body_en || body.message || '').trim();
    const bodyAr = String(body.body_ar || bodyEn).trim();
    if (!phone || !bodyEn) {
      return NextResponse.json({ detail: 'Recipient WhatsApp phone and message are required.' }, { status: 400 });
    }
    const operationId = body.operation_id ? String(body.operation_id) : undefined;
    const locale: LocaleCode = body.locale === 'en' ? 'en' : 'ar';

    const dispatch = await sendOperationalWhatsApp({
      phone,
      bodyEn,
      bodyAr,
      locale,
      operationId,
      templateType: String(body.template_type || 'OPERATION_UPDATE'),
    });

    if (operationId && body.mirror_to_thread !== false) {
      appendOperationMessage({
        operationId,
        operationType: parseOperationType(String(body.operation_type || 'SHIPMENT')),
        operationRef: String(body.operation_ref || operationId.toUpperCase()),
        senderUserId: user?.id,
        senderName: user ? user.full_name_en : 'WhatsApp Dispatcher',
        senderRole: user ? user.role : 'DISPATCHER',
        channelOrigin: 'SYSTEM',
        body: `WhatsApp dispatched to ${phone} (${dispatch.provider}): ${bodyEn}`,
      });
    }

    return NextResponse.json({ dispatch }, { status: 201 });
  }

  // 4. Transactional & Operational Bilingual Email Dispatch
  if (path[0] === 'communications' && path[1] === 'email' && path[2] === 'send') {
    const to = String(body.to || '').trim();
    const subjectEn = String(body.subject_en || '').trim();
    const bodyEn = String(body.body_en || '').trim();
    if (!to.includes('@') || !subjectEn || !bodyEn) {
      return NextResponse.json({ detail: 'Valid recipient email, subject, and body are required.' }, { status: 400 });
    }
    const templateType = (String(body.template_type || 'MILESTONE_GEOFENCE_EPOD').toUpperCase() as EmailTemplateType);
    const dispatch = await sendOperationalEmail({
      to,
      templateType,
      subjectEn,
      subjectAr: String(body.subject_ar || subjectEn).trim(),
      bodyEn,
      bodyAr: String(body.body_ar || bodyEn).trim(),
      actionUrl: body.action_url ? String(body.action_url) : undefined,
      operationId: body.operation_id ? String(body.operation_id) : undefined,
    });
    return NextResponse.json({ dispatch }, { status: 201 });
  }

  // 5. Notification Engine — Dispatch (tenant-scoped for non-admins, supports idempotency & structured source)
  if (path[0] === 'notifications' && path[1] === 'dispatch') {
    const titleEn = String(body.title_en || '').trim();
    const bodyEn = String(body.body_en || '').trim();
    if (!titleEn || !bodyEn) {
      return NextResponse.json({ detail: 'title_en and body_en are required.' }, { status: 400 });
    }
    const isAdmin = user.role === 'SUPER_ADMIN' || user.role === 'PLATFORM_OPS';
    const requestedTenantSlug = body.recipient_tenant_slug
      ? String(body.recipient_tenant_slug).trim()
      : undefined;
    if (
      !isAdmin &&
      requestedTenantSlug &&
      user.tenant_slug &&
      requestedTenantSlug.toLowerCase() !== user.tenant_slug.toLowerCase()
    ) {
      return NextResponse.json(
        { detail: 'Forbidden: cannot dispatch notifications to another tenant.' },
        { status: 403 }
      );
    }

    const channels = Array.isArray(body.channels)
      ? (body.channels as NotificationChannel[])
      : (['IN_APP'] as NotificationChannel[]);

    const rawSource =
      body.source && typeof body.source === 'object'
        ? (body.source as Record<string, unknown>)
        : undefined;
    const source: NotificationSourceMetadata | undefined = rawSource
      ? {
        href: String(rawSource.href || body.deep_link || '/'),
        portal: rawSource.portal ? String(rawSource.portal) : undefined,
        section: rawSource.section ? String(rawSource.section) : undefined,
        tab: rawSource.tab ? String(rawSource.tab) : undefined,
        entityType: rawSource.entity_type
          ? String(rawSource.entity_type)
          : rawSource.entityType
            ? String(rawSource.entityType)
            : undefined,
        entityId: rawSource.entity_id
          ? String(rawSource.entity_id)
          : rawSource.entityId
            ? String(rawSource.entityId)
            : undefined,
        operationId: rawSource.operation_id
          ? String(rawSource.operation_id)
          : rawSource.operationId
            ? String(rawSource.operationId)
            : body.operation_id
              ? String(body.operation_id)
              : undefined,
        threadId: rawSource.thread_id
          ? String(rawSource.thread_id)
          : rawSource.threadId
            ? String(rawSource.threadId)
            : undefined,
        labelEn: rawSource.label_en
          ? String(rawSource.label_en)
          : rawSource.labelEn
            ? String(rawSource.labelEn)
            : undefined,
        labelAr: rawSource.label_ar
          ? String(rawSource.label_ar)
          : rawSource.labelAr
            ? String(rawSource.labelAr)
            : undefined,
      }
      : undefined;

    const notification = dispatchPlatformNotification({
      recipientUserId: body.recipient_user_id ? String(body.recipient_user_id) : undefined,
      recipientTenantId: body.recipient_tenant_id ? String(body.recipient_tenant_id) : undefined,
      recipientTenantSlug: requestedTenantSlug || (!isAdmin ? user.tenant_slug : undefined),
      recipientRoleScope:
        (body.recipient_role_scope as 'ALL' | 'SHIPPER' | 'CARRIER' | 'ADMIN' | 'SUPER_ADMIN') ||
        'ALL',
      idempotencyKey: body.idempotency_key ? String(body.idempotency_key) : undefined,
      category: String(body.category || 'SHIPMENT_MILESTONE').toUpperCase() as NotificationCategory,
      priority: String(body.priority || 'NORMAL').toUpperCase() as NotificationPriority,
      titleEn,
      titleAr: String(body.title_ar || titleEn),
      bodyEn,
      bodyAr: String(body.body_ar || bodyEn),
      deepLink: String(body.deep_link || source?.href || '/'),
      operationId: body.operation_id ? String(body.operation_id) : undefined,
      source,
      channels,
      whatsappPhone: body.whatsapp_phone ? String(body.whatsapp_phone) : undefined,
      emailTo: body.email_to ? String(body.email_to) : undefined,
    });

    return NextResponse.json({ notification }, { status: 201 });
  }

  // 6. Notification Engine — Mark One Read (strict identity/tenant access check + SQLite persist)
  if (path[0] === 'notifications' && path[1] === 'read') {
    const id = String(body.notification_id || body.id || '').trim();
    const readerKey = user.id;
    const comms = getCommsStore();
    const target = comms.notifications.find((n) => n.id === id);
    if (!target) {
      return NextResponse.json({ detail: 'Notification not found.' }, { status: 404 });
    }
    const allowed = canUserAccessNotification(target, {
      userId: user.id,
      tenantId: user.tenant_id,
      tenantSlug: user.tenant_slug,
      role: user.role,
      activeRole: user.active_role,
    });
    if (!allowed) {
      return NextResponse.json(
        { detail: 'Forbidden: notification does not belong to your identity or tenant.' },
        { status: 403 }
      );
    }
    if (!target.readByUserIds.includes(readerKey)) {
      target.readByUserIds.push(readerKey);
      updatePersistedNotificationReadBy(target.id, target.readByUserIds);
    }
    getCommsBus().emit('notifications', {
      type: 'notification:updated',
      id: target.id,
      readerKey,
      notification: target,
    });
    return NextResponse.json({ ok: true, notification: target });
  }

  // 7. Notification Engine — Mark All Read (strict scope + SQLite persist)
  if (path[0] === 'notifications' && path[1] === 'read-all') {
    const readerKey = user.id;
    const visible = filterNotificationsForUser({
      userId: user.id,
      tenantId: user.tenant_id,
      tenantSlug: user.tenant_slug,
      role: user.role,
      activeRole: user.active_role,
    });
    let marked = 0;
    for (const n of visible) {
      if (!n.readByUserIds.includes(readerKey)) {
        n.readByUserIds.push(readerKey);
        updatePersistedNotificationReadBy(n.id, n.readByUserIds);
        marked += 1;
      }
    }
    getCommsBus().emit('notifications', { type: 'notification:read-all', readerKey, marked });
    return NextResponse.json({ ok: true, markedCount: marked });
  }

  return NextResponse.json({ detail: 'Communications endpoint not found.' }, { status: 404 });
}

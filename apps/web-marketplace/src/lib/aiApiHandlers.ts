/**
 * Trucker OS (trucker-ye.online) — API v2 Handlers for Humanized AI Assistant,
 * Bilingual Voice Customer Service, Permission-Checked Execution & Domain Hierarchy Context.
 */

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  CURRENCY_CODES,
  RESERVED_APP_SLUGS,
  RESERVED_SYSTEM_SUBDOMAINS,
  SUBDOMAIN_ROUTE_MAP,
  buildWhatsAppDeepLink,
  formatCurrencyFromUsdCents,
  resolveHostContext,
  type CurrencyCode,
  type LocaleCode,
} from '@trucker-os/shared-contracts';
import {
  AI_AGENT_PERSONAS,
  getContextualQuickPrompts,
  isGeminiConfigured,
  runPlatformAiAssistant,
  type AiAgentId,
  type AiConversationTurnInput,
  type AiExecutableActionType,
} from './aiAssistantEngine';
import { extractClientIp, getRequestUser } from './adminRbac';
import { appendAdminAuditLog, getAdminStore } from './adminStore';
import { dispatchPlatformNotification } from './commsEngine';
import { getStore } from './mockStore';
import {
  buildShipmentOperationDetail,
  findShipmentByAnyIdentifier,
  recordAuditEvent,
} from './operationsEngine';

const SUPPORT_PHONE = process.env.SUPPORT_PHONE?.trim() || '+967736735733';
const SUPPORT_EMAIL = 'support@trucker-ye.online';
const MIN_BROKER_MARGIN_BPS = 1000;
const SENTINEL_AUDIT_TYPES = [
  'BOLT_SEAL',
  'LOADED_SECUREMENT',
  'LUMPER_RECEIPT',
  'EBOL',
  'EPOD',
  'OSD_DAMAGE',
] as const;

function parseCurrency(raw: unknown): CurrencyCode {
  const upper = String(raw || 'USD').toUpperCase();
  return (CURRENCY_CODES as readonly string[]).includes(upper) ? (upper as CurrencyCode) : 'USD';
}

function parseLocale(raw: unknown): LocaleCode {
  return String(raw || 'ar').toLowerCase() === 'en' ? 'en' : 'ar';
}

export async function handleAiGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const user = getRequestUser(req);

  // GET /api/v2/ai/personas or /api/v2/ai-agents/personas
  if (sub === 'personas' || sub === '') {
    const pagePath = req.nextUrl.searchParams.get('pagePath') || '/';
    return NextResponse.json({
      personas: Object.values(AI_AGENT_PERSONAS),
      quick_prompts: getContextualQuickPrompts({
        pagePath,
        role: user?.role,
        activeRole: user?.active_role,
        tenantSlug: user?.tenant_slug,
      }),
      support: {
        phone: SUPPORT_PHONE,
        email: SUPPORT_EMAIL,
        hours: '24/7 Yemen & GCC Dispatch',
      },
      gemini_configured: isGeminiConfigured(),
    });
  }

  // GET /api/v2/ai/domain-context — inspect live host/subdomain resolution & reserved routes
  if (sub === 'domain-context') {
    const hostHeader = req.headers.get('x-forwarded-host') || req.headers.get('host');
    const previewSub = req.nextUrl.searchParams.get('subdomain');
    const resolved = resolveHostContext(hostHeader, previewSub);
    return NextResponse.json({
      resolved,
      subdomain_map: SUBDOMAIN_ROUTE_MAP,
      reserved_subdomains: [...RESERVED_SYSTEM_SUBDOMAINS],
      reserved_slug_count: RESERVED_APP_SLUGS.size,
    });
  }

  // GET /api/v2/ai/workflows or /api/v2/ai-agents/workflows
  if (sub === 'workflows') {
    const store = getStore();
    const adminStore = getAdminStore();
    const shipments = store.shipments.map((sh) => ({
      id: sh.id,
      ref: sh.ref,
      trackingToken: sh.trackingToken || sh.ref,
      titleEn: sh.titleEn,
      titleAr: sh.titleAr,
      route: sh.route,
      routeAr: sh.routeAr || sh.route,
      status: sh.status,
      telemetryHealth: sh.telemetryHealth || 'ON_TIME',
      quotedRateDisplay: formatCurrencyFromUsdCents(sh.rate, 'USD', 'en', store.fxRates),
    }));
    const recentEvents = store.auditEvents
      .filter((e) => e.actorName.includes('Atlas') || e.actorName.includes('Sentinel') || e.eventType === 'CHECKPOINT')
      .slice(0, 15);
    return NextResponse.json({
      personas: Object.values(AI_AGENT_PERSONAS),
      sentinelAuditTypes: SENTINEL_AUDIT_TYPES,
      shipments,
      recentEvents,
      openDisputesCount: adminStore.disputes.filter((d) => d.status === 'OPEN').length,
      minBrokerMarginPct: 10.0,
    });
  }

  return NextResponse.json({ detail: `Unknown AI GET route: /api/v2/${path.join('/')}` }, { status: 404 });
}

export async function handleAiPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const user = getRequestUser(req);
  const clientIp = extractClientIp(req);

  // POST /api/v2/ai/assistant — Searcher, 4-Currency Analyzer, Thinking Trace & Action Preview
  if (sub === 'assistant' || sub === 'chat' || sub === '') {
    const message = String(body.message || '').trim();
    if (!message) {
      return NextResponse.json(
        { detail: 'Please enter or speak a message for the Trucker OS AI Assistant.' },
        { status: 400 }
      );
    }

    const locale = parseLocale(body.locale);
    const currency = parseCurrency(body.currency);
    const preferredAgentRaw = String(body.preferredAgent || body.agent || 'AUTO').toUpperCase();
    const preferredAgent: AiAgentId =
      preferredAgentRaw === 'ATLAS' ||
      preferredAgentRaw === 'NOVA' ||
      preferredAgentRaw === 'MERCURY' ||
      preferredAgentRaw === 'SENTINEL'
        ? preferredAgentRaw
        : 'AUTO';

    const pagePath = typeof body.pagePath === 'string' ? body.pagePath.slice(0, 120) : '/';
    const voiceMode = Boolean(body.voiceMode);
    const rawHistory = Array.isArray(body.history) ? body.history : [];
    const history: AiConversationTurnInput[] = rawHistory
      .slice(-6)
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => ({
        role: item.role === 'assistant' ? 'assistant' : 'user',
        text: String(item.text || '').slice(0, 400),
      }));

    const tenantSlugHeader = (
      req.headers.get('x-tenant-slug') ||
      req.headers.get('x-trucker-tenant-subdomain') ||
      (typeof body.tenantSlug === 'string' ? body.tenantSlug : '') ||
      user?.tenant_slug ||
      ''
    )
      .trim()
      .toLowerCase();

    const turn = await runPlatformAiAssistant({
      message,
      locale,
      currency,
      preferredAgent,
      pagePath,
      tenantSlug: tenantSlugHeader || undefined,
      voiceMode,
      history,
      user,
    });

    return NextResponse.json(turn, { status: 200 });
  }

  // POST /api/v2/ai/execute — Human-in-the-Loop Confirm & Execute Gate
  if (sub === 'execute') {
    if (body.confirmed !== true) {
      return NextResponse.json(
        {
          detail:
            'Human-in-the-loop guardrail: state-changing AI actions require explicit confirmed=true approval.',
          requires_confirmation: true,
        },
        { status: 400 }
      );
    }

    const actionType = String(body.actionType || '').toUpperCase() as AiExecutableActionType;
    const payload =
      body.payload && typeof body.payload === 'object'
        ? (body.payload as Record<string, unknown>)
        : {};
    const locale = parseLocale(body.locale);
    const currency = parseCurrency(body.currency);
    const store = getStore();
    const adminStore = getAdminStore();

    const actorName = user ? user.full_name_en || user.full_name_ar : 'Guest Customer';
    const actorRole = user ? user.role : 'GUEST';
    const actorUserId = user ? user.id : 'guest-session';

    // 1. Create 24/7 Support Ticket or Emergency/Dispute Escalation
    if (actionType === 'CREATE_SUPPORT_TICKET' || actionType === 'ESCALATE_HUMAN_DISPATCH') {
      const isEscalation = actionType === 'ESCALATE_HUMAN_DISPATCH';
      const shipmentId = String(payload.shipmentId || 'shp-001');
      const shipment = findShipmentByAnyIdentifier(shipmentId) || store.shipments[0];
      const summaryText = String(payload.summary || 'Customer service request from AI Concierge')
        .trim()
        .slice(0, 500);
      const refCode = `${isEscalation ? 'ESC' : 'TKT'}-2026-${Math.floor(1000 + Math.random() * 9000)}`;
      const nowIso = new Date().toISOString();

      const ticketRecord = {
        id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
        referenceCode: refCode,
        kind: (payload.kind === 'DISPUTE_EPOD' ? 'DISPUTE_EPOD' : 'DISPUTE_DETENTION') as
          | 'DISPUTE_EPOD'
          | 'DISPUTE_DETENTION',
        targetType: 'SHIPMENT' as const,
        targetId: shipment?.id || 'shp-001',
        targetLabelEn: shipment ? `${shipment.ref} · ${shipment.route}` : 'General Customer Support',
        targetLabelAr: shipment ? `${shipment.ref} · ${shipment.routeAr || shipment.route}` : 'خدمة العملاء العامة',
        reportedBy: `${actorName} (AI Concierge)`,
        severity: (isEscalation ? 'CRITICAL' : 'HIGH') as 'CRITICAL' | 'HIGH',
        status: 'OPEN' as const,
        summaryEn: summaryText,
        summaryAr: summaryText,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      adminStore.disputes.unshift(ticketRecord);

      dispatchPlatformNotification({
        recipientRoleScope: isEscalation ? 'SUPER_ADMIN' : 'ADMIN',
        category: isEscalation ? 'TELEMETRY_EXCEPTION' : 'ADMIN_GOVERNANCE',
        priority: isEscalation ? 'CRITICAL' : 'HIGH',
        titleEn: isEscalation
          ? `CRITICAL Dispatch Escalation — ${refCode}`
          : `New 24/7 Support Ticket — ${refCode}`,
        titleAr: isEscalation
          ? `تصعيد طوارئ عاجل لغرفة العمليات — ${refCode}`
          : `تذكرة خدمة عملاء جديدة — ${refCode}`,
        bodyEn: `${actorName}: ${summaryText}`,
        bodyAr: `${actorName}: ${summaryText}`,
        deepLink: '/platform-admin',
        operationId: shipment?.id,
        channels: ['IN_APP', 'WHATSAPP', 'EMAIL'],
        whatsappPhone: SUPPORT_PHONE,
        emailTo: SUPPORT_EMAIL,
      });

      appendAdminAuditLog({
        actorUserId,
        actorName,
        actorRole,
        tenantSlug: user?.tenant_slug,
        scope: 'PLATFORM_ADMIN',
        action: isEscalation ? 'AI_HUMAN_DISPATCH_ESCALATED' : 'AI_SUPPORT_TICKET_CREATED',
        targetType: 'SUPPORT_TICKET',
        targetId: refCode,
        summaryEn: `Confirmed AI action created ${refCode}: ${summaryText.slice(0, 120)}`,
        summaryAr: `تم إنشاء ${refCode} بتأكيد المستخدم: ${summaryText.slice(0, 120)}`,
        twoFactorVerified: false,
        clientIp,
      });

      const whatsappUrl = buildWhatsAppDeepLink({
        phone: SUPPORT_PHONE,
        locale,
        operationRef: refCode,
        customNote: summaryText.slice(0, 140),
      });

      return NextResponse.json(
        {
          ok: true,
          actionType,
          referenceCode: refCode,
          ticket: ticketRecord,
          whatsappUrl,
          messageEn: isEscalation
            ? `Escalation ${refCode} is now live with our 24/7 Dispatch & Super Admin desk.`
            : `Support ticket ${refCode} has been created and assigned to our 24/7 Customer Care team.`,
          messageAr: isEscalation
            ? `تم تسجيل التصعيد العاجل ${refCode} وإشعار غرفة العمليات والإدارة العليا فوراً.`
            : `تم فتح تذكرة الدعم ${refCode} وإحالتها لفريق خدمة العملاء على مدار الساعة.`,
        },
        { status: 201 }
      );
    }

    // 2. Trigger Atlas Driver Check-Call (Rest-Window & RBAC Aware)
    if (actionType === 'TRIGGER_ATLAS_CHECK_CALL') {
      const shipmentId = String(payload.shipmentId || 'shp-001');
      const shipment = findShipmentByAnyIdentifier(shipmentId);
      if (!shipment) {
        return NextResponse.json({ detail: 'Target shipment not found for Atlas check-call.' }, { status: 404 });
      }

      if (
        user &&
        !['CARRIER', 'DRIVER', 'BROKER', 'ADMIN'].includes(user.active_role) &&
        user.role !== 'SUPER_ADMIN' &&
        user.role !== 'PLATFORM_OPS'
      ) {
        return NextResponse.json(
          { detail: 'Forbidden: Only Carrier, Driver, Broker, or Ops roles may trigger Atlas driver check-calls.' },
          { status: 403 }
        );
      }

      const deferred = Boolean(payload.deferredForRestWindow);
      const evt = recordAuditEvent({
        shipmentId: shipment.id,
        eventType: 'CHECKPOINT',
        actorName: `Atlas AI (${actorName})`,
        actorRole,
        titleEn: deferred
          ? 'Atlas Check-Call Queued (Driver Rest Window Protected)'
          : 'Atlas Hands-Free Driver Check-Call Logged',
        titleAr: deferred
          ? 'تمت جدولة متابعة أطلس (حماية وقت راحة السائق)'
          : 'تم تسجيل متابعة أطلس الصوتية الآمنة للسائق',
        notes: deferred
          ? 'Deferred to 05:00 AST to respect 22:00–05:00 driver rest policy.'
          : 'Voice-safe ETA & corridor welfare check logged with zero driver typing required.',
      });

      dispatchPlatformNotification({
        recipientRoleScope: 'CARRIER',
        category: 'SHIPMENT_MILESTONE',
        priority: 'NORMAL',
        titleEn: `Atlas Check-Call · ${shipment.ref}`,
        titleAr: `متابعة أطلس · ${shipment.ref}`,
        bodyEn: evt.titleEn,
        bodyAr: evt.titleAr,
        deepLink: `/shipments/${shipment.id}`,
        operationId: shipment.id,
        channels: ['IN_APP', 'WHATSAPP'],
      });

      return NextResponse.json(
        {
          ok: true,
          actionType,
          auditEvent: evt,
          messageEn: deferred
            ? `Atlas queued a silent check-call for ${shipment.ref} at 05:00 AST to protect driver rest.`
            : `Atlas logged a hands-free check-call on ${shipment.ref} and notified dispatch.`,
          messageAr: deferred
            ? `قام أطلس بجدولة متابعة صامتة للشحنة ${shipment.ref} الساعة 05:00 صباحاً حمايةً لراحة السائق.`
            : `قام أطلس بتسجيل المتابعة الصوتية للشحنة ${shipment.ref} وإشعار غرفة الإرسال.`,
        },
        { status: 201 }
      );
    }

    // 3. Submit Confirmed Carrier Bid (Strict Carrier/Broker RBAC + Integer Cents)
    if (actionType === 'SUBMIT_DRAFT_BID') {
      if (!user) {
        return NextResponse.json(
          { detail: 'Authentication required to submit a carrier freight bid.' },
          { status: 401 }
        );
      }
      const allowedBid =
        user.active_role === 'CARRIER' ||
        user.active_role === 'DRIVER' ||
        user.active_role === 'BROKER' ||
        user.role === 'SUPER_ADMIN';
      if (!allowedBid) {
        return NextResponse.json(
          { detail: 'Forbidden: Only Carrier, Fleet, Hybrid, or Broker roles can submit freight bids.' },
          { status: 403 }
        );
      }

      const shipmentId = String(payload.shipmentId || '');
      const shipment = findShipmentByAnyIdentifier(shipmentId);
      if (!shipment) {
        return NextResponse.json({ detail: 'Target shipment not found.' }, { status: 404 });
      }

      const amountUsdCents = Math.round(Number(payload.amountUsdCents) || 0);
      if (!Number.isSafeInteger(amountUsdCents) || amountUsdCents < 5000 || amountUsdCents > 50_000_000) {
        return NextResponse.json({ detail: 'Invalid bid amount in integer USD cents.' }, { status: 400 });
      }

      const bidId = `bid-ai-${crypto.randomUUID().slice(0, 8)}`;
      const nowIso = new Date().toISOString();

      store.bids.unshift({
        id: bidId,
        shipmentId: shipment.id,
        carrierSlug: user.tenant_slug,
        carrierNameEn: user.tenant_name_en,
        carrierNameAr: user.tenant_name_ar,
        truckPlate: store.trucks.find((t) => t.carrier_slug === user.tenant_slug)?.plate || 'YE-FLEET-01',
        offeredRateCents: amountUsdCents,
        transitHoursEstimate: Math.max(6, Math.round((shipment.distanceKm || 380) / 50)),
        notes: 'Submitted via Mercury AI Assistant with explicit human confirmation.',
        status: 'SUBMITTED',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      shipment.bids = (shipment.bids || 0) + 1;

      const formattedEn = formatCurrencyFromUsdCents(amountUsdCents, currency, 'en', store.fxRates);
      const formattedAr = formatCurrencyFromUsdCents(amountUsdCents, currency, 'ar', store.fxRates);

      dispatchPlatformNotification({
        recipientRoleScope: 'SHIPPER',
        category: 'MARKETPLACE_BID',
        priority: 'HIGH',
        titleEn: `New Confirmed Carrier Bid on ${shipment.ref} (${formattedEn})`,
        titleAr: `عرض سعر مؤكد جديد على ${shipment.ref} (${formattedAr})`,
        bodyEn: `${user.tenant_name_en} submitted a verified bid of ${formattedEn}.`,
        bodyAr: `قدمت ${user.tenant_name_ar} عرض سعر موثق بقيمة ${formattedAr}.`,
        deepLink: `/shipments/${shipment.id}`,
        operationId: shipment.id,
        channels: ['IN_APP', 'WHATSAPP'],
      });

      return NextResponse.json(
        {
          ok: true,
          actionType,
          bidId,
          amountUsdCents,
          messageEn: `Confirmed carrier bid (${formattedEn}) submitted on ${shipment.ref}.`,
          messageAr: `تم إرسال عرض السعر المؤكد (${formattedAr}) على الشحنة ${shipment.ref} بنجاح.`,
        },
        { status: 201 }
      );
    }

    return NextResponse.json({ detail: `Unsupported executable AI action: ${actionType}` }, { status: 400 });
  }

  // POST /api/v2/ai-agents/atlas/update-eta | atlas/check-call
  if (sub === 'atlas/update-eta' || sub === 'atlas/check-call') {
    const store = getStore();
    const shipmentId = String(body.shipmentId || body.shipment_ref || 'shp-001');
    const shipment = findShipmentByAnyIdentifier(shipmentId) || store.shipments[0];
    if (!shipment) {
      return NextResponse.json({ detail: 'Target shipment not found.' }, { status: 404 });
    }

    const locale = parseLocale(body.locale);
    const newEtaHours = Math.max(0, Math.min(240, Number(body.newEtaHours ?? body.new_eta_hours ?? 6.5)));
    const delayReasonCode = String(body.delayReasonCode || body.delay_reason_code || 'NONE').toUpperCase();
    const delayNotes = String(body.delayNotes || body.delay_notes || '').trim().slice(0, 300);
    const rawHour = body.driverLocalHour ?? body.driver_local_hour;
    const driverLocalHour =
      rawHour !== undefined && rawHour !== null && rawHour !== '' ? Number(rawHour) : null;
    const restWindowRespected =
      driverLocalHour !== null && Number.isFinite(driverLocalHour)
        ? driverLocalHour >= 22 || driverLocalHour < 5
        : false;
    const hasDelay = delayReasonCode !== 'NONE';
    const isCritical = delayReasonCode === 'MECHANICAL';
    const triageStatus = isCritical
      ? 'CRITICAL_ESCALATE_DISPATCHER'
      : hasDelay
        ? 'DELAY_WARNING'
        : 'ON_SCHEDULE';

    if (isCritical) {
      shipment.telemetryHealth = 'DELAYED_EXCEPTION';
    } else if (hasDelay) {
      shipment.telemetryHealth = 'WEATHER_TRAFFIC_RISK';
    } else {
      shipment.telemetryHealth = 'ON_TIME';
    }

    const actorName = user ? user.full_name_en || user.full_name_ar : 'Dispatch Operator';
    const evt = recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'CHECKPOINT',
      actorName: `Atlas AI (${actorName})`,
      actorRole: user?.active_role || 'CARRIER',
      titleEn: `Atlas ETA Update: ${newEtaHours.toFixed(1)}h (${delayReasonCode})`,
      titleAr: `تحديث أطلس للوصول: ${newEtaHours.toFixed(1)} ساعة (${delayReasonCode})`,
      notes: delayNotes || (restWindowRespected ? 'Quiet/rest window (22:00–05:00) respected.' : 'Hands-free check-call logged.'),
    });

    if (hasDelay) {
      dispatchPlatformNotification({
        recipientRoleScope: isCritical ? 'SUPER_ADMIN' : 'CARRIER',
        category: isCritical ? 'TELEMETRY_EXCEPTION' : 'SHIPMENT_MILESTONE',
        priority: isCritical ? 'CRITICAL' : 'HIGH',
        titleEn: `Atlas ETA Drift · ${shipment.ref} (${delayReasonCode})`,
        titleAr: `تنبيه أطلس لتغير موعد الوصول · ${shipment.ref}`,
        bodyEn: `${evt.titleEn}${delayNotes ? ` — ${delayNotes}` : ''}`,
        bodyAr: `${evt.titleAr}${delayNotes ? ` — ${delayNotes}` : ''}`,
        deepLink: `/shipments/${shipment.id}`,
        operationId: shipment.id,
        channels: ['IN_APP', 'WHATSAPP'],
      });
    }

    return NextResponse.json({
      agent: 'ATLAS',
      action: 'update_shipment_eta',
      shipmentId: shipment.id,
      shipmentRef: shipment.ref,
      newEtaHours: Number(newEtaHours.toFixed(1)),
      delayReasonCode,
      delayNotes: delayNotes || null,
      restWindowRespected,
      handsFreeSafe: true,
      triageStatus,
      requiresHumanDispatcher: isCritical || hasDelay,
      outboundScriptEn: restWindowRespected
        ? `Rest window (22:00-05:00) respected for ${shipment.ref}; ETA logged at ${newEtaHours.toFixed(1)}h without waking driver.`
        : `Hi Captain, Atlas here on ${shipment.ref}. Hands-free voice check-call logged — updated ETA is ${newEtaHours.toFixed(1)}h (${delayReasonCode}).`,
      outboundScriptAr: restWindowRespected
        ? `تم احترام فترة راحة السائق (22:00–05:00) للشحنة ${shipment.ref} وتسجيل الوصول المتوقع ${newEtaHours.toFixed(1)} ساعة دون إزعاج.`
        : `حياك الله كابتن، معك أطلس للشحنة ${shipment.ref}. تم تسجيل المتابعة الصوتية الآمنة وتحديث الوصول المتوقع إلى ${newEtaHours.toFixed(1)} ساعة (${delayReasonCode}).`,
      locale,
      auditEvent: evt,
    });
  }

  // POST /api/v2/ai-agents/atlas/escalate (escalate_to_human_dispatcher)
  if (sub === 'atlas/escalate') {
    const store = getStore();
    const adminStore = getAdminStore();
    const shipmentId = String(body.shipmentId || body.shipment_ref || 'shp-001');
    const shipment = findShipmentByAnyIdentifier(shipmentId) || store.shipments[0];
    if (!shipment) {
      return NextResponse.json({ detail: 'Target shipment not found.' }, { status: 404 });
    }
    const reason = String(body.reason || 'Driver requested immediate human dispatcher intervention.').trim().slice(0, 400);
    const severity = String(body.severity || 'CRITICAL').toUpperCase() === 'HIGH' ? 'HIGH' : 'CRITICAL';
    const refCode = `ESC-2026-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowIso = new Date().toISOString();
    const actorName = user ? user.full_name_en || user.full_name_ar : 'Atlas AI Dispatch';

    const ticket = {
      id: `tkt-${crypto.randomUUID().slice(0, 8)}`,
      referenceCode: refCode,
      kind: 'DISPUTE_DETENTION' as const,
      targetType: 'SHIPMENT' as const,
      targetId: shipment.id,
      targetLabelEn: `${shipment.ref} · ${shipment.route}`,
      targetLabelAr: `${shipment.ref} · ${shipment.routeAr || shipment.route}`,
      reportedBy: `${actorName} (Atlas Escalation)`,
      severity: severity as 'CRITICAL' | 'HIGH',
      status: 'OPEN' as const,
      summaryEn: reason,
      summaryAr: reason,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    adminStore.disputes.unshift(ticket);

    if (severity === 'CRITICAL') {
      shipment.telemetryHealth = 'DELAYED_EXCEPTION';
    }

    const evt = recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'CHECKPOINT',
      actorName: 'Atlas AI Escalation',
      actorRole: user?.active_role || 'CARRIER',
      titleEn: `Escalated to Human Dispatcher (${refCode}): ${reason}`,
      titleAr: `تصعيد لغرفة الإرسال البشري (${refCode}): ${reason}`,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'SUPER_ADMIN',
      category: 'TELEMETRY_EXCEPTION',
      priority: severity,
      titleEn: `[${severity}] Atlas Dispatch Escalation — ${shipment.ref} (${refCode})`,
      titleAr: `[${severity}] تصعيد أطلس العاجل — ${shipment.ref} (${refCode})`,
      bodyEn: reason,
      bodyAr: reason,
      deepLink: `/shipments/${shipment.id}`,
      operationId: shipment.id,
      channels: ['IN_APP', 'WHATSAPP'],
    });

    return NextResponse.json(
      {
        agent: 'ATLAS',
        action: 'escalate_to_human_dispatcher',
        referenceCode: refCode,
        severity,
        shipmentRef: shipment.ref,
        ticket,
        auditEvent: evt,
        messageEn: `Escalation ${refCode} dispatched to 24/7 human operations for ${shipment.ref}.`,
        messageAr: `تم تصعيد البلاغ ${refCode} إلى غرفة العمليات البشرية على مدار الساعة للشحنة ${shipment.ref}.`,
      },
      { status: 201 }
    );
  }

  // POST /api/v2/ai-agents/nova/status (Shipper Status & ePOD Concierge — hides carrier payouts/margins)
  if (sub === 'nova/status') {
    const store = getStore();
    const locale = parseLocale(body.locale);
    const currency = parseCurrency(body.currency);
    const identifier = String(body.shipmentId || body.shipmentRef || body.shipment_ref_or_token || '').trim();
    const shipment = (identifier ? findShipmentByAnyIdentifier(identifier) : undefined) || store.shipments[0];
    if (!shipment) {
      return NextResponse.json({ detail: 'No matching shipment found.' }, { status: 404 });
    }

    const detail = buildShipmentOperationDetail(shipment.id, { publicMask: !user });
    const trackingToken = detail?.trackingToken || shipment.trackingToken || shipment.ref;
    const epodDocs = (detail?.documents || []).filter((d) => d.category === 'EPOD' || d.category === 'EBOL');
    const isDelivered = shipment.status === 'DELIVERED' || shipment.status === 'SETTLED';
    const quotedRateDisplay = formatCurrencyFromUsdCents(shipment.rate, currency, locale, store.fxRates);

    return NextResponse.json({
      agent: 'NOVA',
      action: 'nova_status_lookup',
      shipmentId: shipment.id,
      shipmentRef: shipment.ref,
      status: shipment.status,
      originEn: detail?.originHub?.name_en || shipment.route,
      originAr: detail?.originHub?.name_ar || shipment.routeAr || shipment.route,
      destinationEn: detail?.destinationHub?.name_en || shipment.route,
      destinationAr: detail?.destinationHub?.name_ar || shipment.routeAr || shipment.route,
      estimatedEtaHours: detail?.estimatedEtaHours ?? null,
      remainingDistanceKm: detail?.remainingDistanceKm ?? shipment.distanceKm ?? null,
      geofenceState: detail?.detention.geofenceState || 'IN_TRANSIT',
      trackingToken,
      shareableTrackPath: `/track/${trackingToken}`,
      quotedRateDisplay,
      epodSummary: {
        epodAvailable: isDelivered || epodDocs.some((d) => d.category === 'EPOD'),
        verifiedDocumentsCount: epodDocs.length,
        deliveryStatusLabelEn: isDelivered
          ? 'Delivered & ePOD evidence available'
          : `Active transit (${shipment.status.replace(/_/g, ' ')})`,
        deliveryStatusLabelAr: isDelivered
          ? 'تم التسليم وتتوفر وثيقة ePOD'
          : `الشحنة قيد التنفيذ (${shipment.status})`,
      },
      carrierPayoutExposed: false,
      brokerMarginExposed: false,
      reply:
        locale === 'ar'
          ? `أهلاً بك! الشحنة ${shipment.ref} حالتها الآن ${shipment.status} على مسار ${shipment.routeAr || shipment.route} (القيمة: ${quotedRateDisplay}). رابط التتبع الفوري: /track/${trackingToken}`
          : `Hello! Shipment ${shipment.ref} is currently ${shipment.status} on ${shipment.route} (${quotedRateDisplay}). Shareable live link: /track/${trackingToken}`,
    });
  }

  // POST /api/v2/ai-agents/mercury/negotiate (Spot-Rate Negotiation with >=10% Margin Guardrail)
  if (sub === 'mercury/negotiate') {
    const store = getStore();
    const locale = parseLocale(body.locale);
    const currency = parseCurrency(body.currency);
    const identifier = String(body.shipmentId || body.shipmentRef || '').trim();
    const shipment = (identifier ? findShipmentByAnyIdentifier(identifier) : undefined) || store.shipments[0];
    if (!shipment) {
      return NextResponse.json({ detail: 'Target shipment not found.' }, { status: 404 });
    }

    const shipperSellRateCents = Math.max(10_000, shipment.rate);
    const carrierAskCents = Math.max(
      5_000,
      Math.round(Number(body.carrierAskUsdCents ?? body.carrier_ask_cents ?? Math.round(shipperSellRateCents * 0.85)))
    );
    const round = Math.max(1, Math.min(5, Math.round(Number(body.negotiationRound ?? body.negotiation_round ?? 1))));
    const targetMarginBps = Math.max(1000, Math.min(4000, Math.round(Number(body.targetMarginBps ?? 1500))));

    const maxCarrierBuyCents = Math.floor((shipperSellRateCents * (10_000 - MIN_BROKER_MARGIN_BPS)) / 10_000);
    const targetBuyCents = Math.floor((shipperSellRateCents * (10_000 - targetMarginBps)) / 10_000);
    const achievedMarginBps = Math.floor(((shipperSellRateCents - carrierAskCents) * 10_000) / shipperSellRateCents);

    let decision: 'ACCEPT_CARRIER_BID' | 'COUNTER_OFFER' | 'WALK_AWAY_MARGIN_GUARDRAIL';
    let offerCents: number;
    let finalMarginBps: number;

    if (carrierAskCents <= maxCarrierBuyCents && achievedMarginBps >= MIN_BROKER_MARGIN_BPS) {
      decision = 'ACCEPT_CARRIER_BID';
      offerCents = carrierAskCents;
      finalMarginBps = achievedMarginBps;
    } else if (round >= 4) {
      decision = 'WALK_AWAY_MARGIN_GUARDRAIL';
      offerCents = maxCarrierBuyCents;
      finalMarginBps = MIN_BROKER_MARGIN_BPS;
    } else {
      const headroom = Math.max(0, maxCarrierBuyCents - targetBuyCents);
      const proposed = targetBuyCents + Math.floor((headroom * round) / 3);
      offerCents = Math.min(proposed, maxCarrierBuyCents);
      decision = 'COUNTER_OFFER';
      finalMarginBps = Math.floor(((shipperSellRateCents - offerCents) * 10_000) / shipperSellRateCents);
    }

    const formattedOffer = formatCurrencyFromUsdCents(offerCents, currency, locale, store.fxRates);
    const canViewInternalMargin = Boolean(
      user && ['SUPER_ADMIN', 'PLATFORM_OPS', 'BROKER_AGENT', 'ACCOUNTANT'].includes(user.role)
    );

    const payload: Record<string, unknown> = {
      agent: 'MERCURY',
      shipmentId: shipment.id,
      shipmentRef: shipment.ref,
      decision,
      negotiationRound: round,
      counterOrAcceptedCents: offerCents,
      displayOffer: formattedOffer,
      currency,
      marginGuardrailEnforced: finalMarginBps >= MIN_BROKER_MARGIN_BPS,
      ceilingHiddenFromCounterparty: !canViewInternalMargin,
      awardReady: decision === 'ACCEPT_CARRIER_BID',
      message:
        locale === 'ar'
          ? decision === 'ACCEPT_CARRIER_BID'
            ? `تم اعتماد عرض الناقل على ${shipment.ref} بقيمة ${formattedOffer} مع إتاحة سلفة الوقود 40%.`
            : decision === 'COUNTER_OFFER'
              ? `عرض مضاد من ميركوري على ${shipment.ref}: يمكننا التثبيت فوراً بسعر ${formattedOffer} مع ضمان مالي وسداد سريع.`
              : `نعتذر، العرض يتجاوز سقف المسار المتاح على ${shipment.ref}؛ أفضل سعر نهائي هو ${formattedOffer}.`
          : decision === 'ACCEPT_CARRIER_BID'
            ? `Accepted carrier rate of ${formattedOffer} on ${shipment.ref}; ready for load award with 40% fuel advance.`
            : decision === 'COUNTER_OFFER'
              ? `Mercury counter-offer on ${shipment.ref}: we can lock ${formattedOffer} immediately with escrow protection and 48h QuickPay.`
              : `Quote exceeds lane budget on ${shipment.ref}; our firm final rate is ${formattedOffer}.`,
    };

    if (canViewInternalMargin) {
      payload.shipperSellRateCents = shipperSellRateCents;
      payload.maxCarrierBuyCeilingCents = maxCarrierBuyCents;
      payload.projectedBrokerMarginCents = shipperSellRateCents - offerCents;
      payload.projectedBrokerMarginPct = Number((finalMarginBps / 100).toFixed(2));
    }

    return NextResponse.json(payload);
  }

  // POST /api/v2/ai-agents/sentinel/audit | sentinel/audit-vision
  if (sub === 'sentinel/audit' || sub === 'sentinel/audit-vision') {
    const store = getStore();
    const locale = parseLocale(body.locale);
    const identifier = String(body.shipmentId || body.shipmentRef || '').trim();
    const shipment = (identifier ? findShipmentByAnyIdentifier(identifier) : undefined) || store.shipments[0];
    if (!shipment) {
      return NextResponse.json({ detail: 'Target shipment not found.' }, { status: 404 });
    }

    const rawType = String(body.auditType || body.audit_type || 'BOLT_SEAL').toUpperCase();
    const normalizedType =
      rawType === 'BOLT_SEAL' || rawType === 'SEAL_VERIFICATION'
        ? 'BOLT_SEAL'
        : rawType === 'LOADED_SECUREMENT' || rawType === 'CARGO_SECUREMENT'
          ? 'LOADED_SECUREMENT'
          : rawType === 'LUMPER_RECEIPT'
            ? 'LUMPER_RECEIPT'
            : rawType === 'EBOL' || rawType === 'EPOD' || rawType === 'EBOL_EPOD_CHECK'
              ? rawType
              : 'OSD_DAMAGE';

    const sourceText = String(body.ocrExtractedText || body.ocr_extracted_text || '').trim();
    const expectedSeal = String(body.expectedSealNumber || body.expected_seal_number || '').trim().toUpperCase();
    const maxLumperCents = Math.max(0, Math.round(Number(body.maxApprovedLumperCents ?? body.max_approved_lumper_cents ?? 35_000)));

    let passed = true;
    let anomalyCode: string | null = null;
    let findings: Record<string, unknown> = {};

    if (normalizedType === 'BOLT_SEAL') {
      const matched = Boolean(expectedSeal) && sourceText.toUpperCase().includes(expectedSeal);
      passed = matched;
      findings = { expectedSealNumber: expectedSeal, sealMatch: matched };
      if (!matched) anomalyCode = 'SEAL_MISMATCH_OR_UNREADABLE';
    } else if (normalizedType === 'LOADED_SECUREMENT' || normalizedType === 'OSD_DAMAGE') {
      const lower = sourceText.toLowerCase();
      const hazards = ['unstrapped', 'loose', 'damaged', 'shifted', 'broken', 'wet', 'shortage', 'غير مربوط', 'تالف', 'نقص', 'كسر'].filter((w) =>
        lower.includes(w)
      );
      passed = hazards.length === 0 && lower.length > 0;
      findings = { hazardsDetected: hazards, securementVerified: passed };
      if (!passed) anomalyCode = hazards.length > 0 ? 'SECUREMENT_OR_OSD_ANOMALY' : 'NO_VISUAL_EVIDENCE';
    } else if (normalizedType === 'EBOL' || normalizedType === 'EPOD' || normalizedType === 'EBOL_EPOD_CHECK') {
      const lower = sourceText.toLowerCase();
      const hasSig = ['signed', 'signature', 'received', 'stamp', 'توقيع', 'تم الاستلام', 'ختم'].some((w) => lower.includes(w));
      passed = hasSig && lower.length > 0;
      findings = { signatureDetected: hasSig };
      if (!passed) anomalyCode = 'SIGNATURE_OR_STAMP_NOT_CLEAR';
    } else {
      const amounts = sourceText.match(/\$?\s*([0-9]+(?:\.[0-9]{1,2})?)/g) || [];
      const lastVal = amounts.length > 0 ? Number(amounts[amounts.length - 1].replace(/[^0-9.]/g, '')) : 0;
      const extractedCents = Number.isFinite(lastVal) ? Math.round(lastVal * 100) : 0;
      passed = extractedCents > 0 && extractedCents <= maxLumperCents;
      findings = {
        extractedLumperCents: extractedCents,
        maxApprovedLumperCents: maxLumperCents,
        withinPolicyCap: passed,
      };
      if (extractedCents === 0) anomalyCode = 'RECEIPT_TOTAL_UNREADABLE';
      else if (extractedCents > maxLumperCents) anomalyCode = 'LUMPER_FEE_EXCEEDS_POLICY_CAP';
    }

    const quarantineRecommended =
      !passed && (anomalyCode === 'SEAL_MISMATCH_OR_UNREADABLE' || anomalyCode === 'SECUREMENT_OR_OSD_ANOMALY');
    const reviewStatus = passed ? 'APPROVED' : quarantineRecommended ? 'QUARANTINED' : 'FLAGGED_REVIEW';

    const evt = recordAuditEvent({
      shipmentId: shipment.id,
      eventType: 'CHECKPOINT',
      actorName: 'Sentinel AI Auditor',
      actorRole: user?.active_role || 'ADMIN',
      titleEn: `Sentinel ${rawType}: ${reviewStatus}${anomalyCode ? ` (${anomalyCode})` : ''}`,
      titleAr: `تدقيق سنتينل (${rawType}): ${reviewStatus}${anomalyCode ? ` (${anomalyCode})` : ''}`,
      notes: sourceText.slice(0, 200) || undefined,
    });

    if (!passed) {
      dispatchPlatformNotification({
        recipientRoleScope: 'ADMIN',
        category: 'ADMIN_GOVERNANCE',
        priority: quarantineRecommended ? 'CRITICAL' : 'HIGH',
        titleEn: `Sentinel ${reviewStatus} — ${shipment.ref} (${rawType})`,
        titleAr: `تنبيه سنتينل (${reviewStatus}) — ${shipment.ref}`,
        bodyEn: `Anomaly detected: ${anomalyCode}`,
        bodyAr: `تم رصد ملاحظة تدقيق: ${anomalyCode}`,
        deepLink: `/shipments/${shipment.id}`,
        operationId: shipment.id,
        channels: ['IN_APP'],
      });
    }

    return NextResponse.json({
      agent: 'SENTINEL',
      shipmentId: shipment.id,
      shipmentRef: shipment.ref,
      auditType: rawType,
      auditPassed: passed,
      reviewStatus,
      quarantineRecommended,
      requiresHumanReview: !passed,
      anomalyCode,
      findings,
      guidance:
        locale === 'ar'
          ? passed
            ? `تم اعتماد فحص ${rawType} للشحنة ${shipment.ref} بنجاح.`
            : `تم تصنيف الحالة (${reviewStatus} · ${anomalyCode}) للمراجعة البشرية أو الحجز الوقائي للشحنة ${shipment.ref}.`
          : passed
            ? `${rawType} check passed cleanly for ${shipment.ref}.`
            : `Flagged as ${reviewStatus} (${anomalyCode}) for compliance review on ${shipment.ref}.`,
      auditEvent: evt,
    });
  }

  return NextResponse.json({ detail: `Unknown AI POST route: /api/v2/${path.join('/')}` }, { status: 404 });
}

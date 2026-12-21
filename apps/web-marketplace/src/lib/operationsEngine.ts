import crypto from 'crypto';
import {
  DETENTION_FREE_SECONDS,
  DETENTION_HOURLY_RATE_CENTS,
  calculateEscrowSplit,
  computeDetentionCents,
  maskPhoneForGuest,
  normalizeSlug,
  type ActivePortalRole,
  type DetentionSummary,
  type OperationAuditEvent,
  type ShipmentOperationDetail,
  type ShipmentSummary,
} from '@trucker-os/shared-contracts';
import { getStore, haversineKm, REGIONAL_HUBS, type StoredUser } from './mockStore';
import { resolveTenantFeeSchedule } from './monetizationCmsStore';

export const HALF_MILE_METERS = 804.672;

export function findShipmentByAnyIdentifier(raw: string): ShipmentSummary | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const upper = trimmed.toUpperCase();
  const withoutPrefix = upper.startsWith('TRK-') ? upper.slice(4) : upper;
  const slugged = normalizeSlug(trimmed);
  const store = getStore();
  return store.shipments.find(
    (s) =>
      s.id === trimmed ||
      s.ref.toUpperCase() === upper ||
      (s.trackingToken && s.trackingToken.toUpperCase() === upper) ||
      s.ref.toUpperCase() === withoutPrefix ||
      s.slug === slugged
  );
}

export function recordAuditEvent(params: {
  shipmentId: string;
  eventType: OperationAuditEvent['eventType'];
  fromStatus?: string;
  toStatus?: string;
  actorName: string;
  actorRole: ActivePortalRole | string;
  titleEn: string;
  titleAr: string;
  notes?: string;
  latitude?: number;
  longitude?: number;
}): OperationAuditEvent {
  const evt: OperationAuditEvent = {
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    shipmentId: params.shipmentId,
    eventType: params.eventType,
    fromStatus: params.fromStatus,
    toStatus: params.toStatus,
    actorName: params.actorName,
    actorRole: params.actorRole,
    titleEn: params.titleEn,
    titleAr: params.titleAr,
    notes: params.notes,
    latitude: params.latitude,
    longitude: params.longitude,
    createdAt: new Date().toISOString(),
  };
  getStore().auditEvents.unshift(evt);
  return evt;
}

export function resolveActorMeta(user: StoredUser | null, fallbackRole: ActivePortalRole = 'SHIPPER') {
  if (user) {
    return {
      name: user.full_name_en || user.full_name_ar,
      role: user.active_role,
      tenantSlug: user.tenant_slug,
      tenantNameEn: user.tenant_name_en,
      tenantNameAr: user.tenant_name_ar,
    };
  }
  return {
    name: fallbackRole === 'CARRIER' ? 'Fleet Dispatch Operator' : 'Shipper Dispatch Operator',
    role: fallbackRole,
    tenantSlug: '',
    tenantNameEn: fallbackRole === 'CARRIER' ? 'Verified Carrier' : 'Verified Organization',
    tenantNameAr: fallbackRole === 'CARRIER' ? 'ناقل موثق' : 'مؤسسة موثقة',
  };
}

export function buildShipmentOperationDetail(
  identifier: string,
  options: { publicMask?: boolean } = {}
): ShipmentOperationDetail | null {
  const shipment = findShipmentByAnyIdentifier(identifier);
  if (!shipment) return null;

  const store = getStore();
  const originHub = REGIONAL_HUBS.find((h) => h.hub_code === shipment.originHubCode) || REGIONAL_HUBS[1];
  const destinationHub =
    REGIONAL_HUBS.find((h) => h.hub_code === shipment.destinationHubCode) || REGIONAL_HUBS[0];

  const pings = store.telemetryPings
    .filter((p) => p.shipmentId === shipment.id)
    .sort((a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime());

  const latestPing = pings.length > 0 ? pings[pings.length - 1] : undefined;

  let distanceToPickupMeters: number | null = null;
  let distanceToDeliveryMeters: number | null = null;
  let remainingDistanceKm = shipment.distanceKm || Math.round(haversineKm(originHub.latitude, originHub.longitude, destinationHub.latitude, destinationHub.longitude) * 1.25);

  if (latestPing) {
    distanceToPickupMeters = Math.round(
      haversineKm(latestPing.latitude, latestPing.longitude, originHub.latitude, originHub.longitude) * 1000
    );
    distanceToDeliveryMeters = Math.round(
      haversineKm(
        latestPing.latitude,
        latestPing.longitude,
        destinationHub.latitude,
        destinationHub.longitude
      ) * 1000
    );
    remainingDistanceKm = Math.max(0, Math.round((distanceToDeliveryMeters / 1000) * 1.2));
  }

  // Compute dwell seconds inside pickup or delivery 0.5-mile geofence
  let dwellSeconds = 0;
  const inPickup = distanceToPickupMeters !== null && distanceToPickupMeters <= HALF_MILE_METERS;
  const inDelivery = distanceToDeliveryMeters !== null && distanceToDeliveryMeters <= HALF_MILE_METERS;
  if (latestPing && (inPickup || inDelivery)) {
    const anchorLat = inPickup ? originHub.latitude : destinationHub.latitude;
    const anchorLng = inPickup ? originHub.longitude : destinationHub.longitude;
    let earliestTs = new Date(latestPing.recordedAt).getTime();
    for (let i = pings.length - 1; i >= 0; i -= 1) {
      const p = pings[i];
      const distM = haversineKm(p.latitude, p.longitude, anchorLat, anchorLng) * 1000;
      if (distM <= HALF_MILE_METERS) {
        earliestTs = Math.min(earliestTs, new Date(p.recordedAt).getTime());
      } else {
        break;
      }
    }
    dwellSeconds = Math.max(0, Math.floor((Date.now() - earliestTs) / 1000));
  }

  const detMath = computeDetentionCents(dwellSeconds);
  const detention: DetentionSummary = {
    geofenceState: latestPing?.geofenceState || (shipment.status === 'DELIVERED' || shipment.status === 'SETTLED' ? 'ARRIVED_DELIVERY' : 'IN_TRANSIT'),
    distanceToPickupMeters,
    distanceToDeliveryMeters,
    dwellSeconds,
    freeTimeSeconds: DETENTION_FREE_SECONDS,
    billableDetentionMinutes: detMath.billableDetentionMinutes,
    hourlyRateCents: DETENTION_HOURLY_RATE_CENTS,
    billableDetentionCents: detMath.billableDetentionCents,
    isDetentionActive: detMath.isDetentionActive,
  };

  const avgSpeed = latestPing && latestPing.speedKmh > 15 ? latestPing.speedKmh : 56;
  const estimatedEtaHours =
    shipment.status === 'DELIVERED' || shipment.status === 'SETTLED'
      ? 0
      : Number((remainingDistanceKm / avgSpeed).toFixed(1));

  const bidsList = store.bids
    .filter((b) => b.shipmentId === shipment.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const documents = store.documents
    .filter((d) => d.shipmentId === shipment.id)
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());

  const auditTrail = store.auditEvents
    .filter((e) => e.shipmentId === shipment.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const journalEntries = store.journalEntries
    .filter((j) => j.referenceId === shipment.id)
    .sort((a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime());

  const feeSchedule = resolveTenantFeeSchedule(
    shipment.assignedCarrierSlug || shipment.shipperSlug || null
  );
  const escrowSplit = calculateEscrowSplit({
    grossAmountCents: Math.max(100, shipment.rate),
    platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
    fuelAdvanceCents: shipment.fuelAdvanceCents || 0,
    quickpayElected: Boolean(shipment.quickpayElected),
    quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
  });

  const publicMask = Boolean(options.publicMask);

  return {
    ...shipment,
    trackingToken: shipment.trackingToken || shipment.ref,
    contactPhone: publicMask
      ? maskPhoneForGuest(shipment.contactPhone || '+967777889900')
      : shipment.contactPhone,
    driverName:
      publicMask && shipment.driverName
        ? shipment.driverName.replace(/\(\+[\d\s]+\)/g, '(Verified Driver)')
        : shipment.driverName,
    originHub,
    destinationHub,
    remainingDistanceKm,
    estimatedEtaHours,
    hosRemainingHours: latestPing?.hosRemainingHours ?? 8.5,
    corridorNotesEn:
      latestPing?.checkpointNoteEn ||
      `Active corridor: ${originHub.name_en} → ${destinationHub.name_en}. Standard Yemen/GCC checkpoint monitoring active.`,
    corridorNotesAr:
      latestPing?.checkpointNoteAr ||
      `الممر النشط: ${originHub.name_ar} ← ${destinationHub.name_ar}. مراقبة نقاط التفتيش والممرات مفعّلة.`,
    latestPing,
    pings,
    detention,
    bidsList: publicMask ? [] : bidsList,
    documents,
    auditTrail,
    journalEntries: publicMask ? [] : journalEntries,
    escrowSplit,
  };
}

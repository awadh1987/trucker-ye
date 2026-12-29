import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { pgPostAccountingJournal } from './pgPlatformBridge';
import {
  CURRENCY_CODES,
  buildEscrowFundingJournal,
  calculateEscrowSplit,
  isReservedSlug,
  normalizeSlug,
  normalizeTruckPricingProfile,
  validateBalancedJournalEntry,
  type BookingMode,
  type CurrencyCode,
  type DisputeModerationRecord,
  type DriverRosterRecord,
  type FleetAdminPermissions,
  type JournalLineSpec,
  type OrgSubUserRecord,
  type PostedJournalEntry,
  type ShipperAdminPermissions,
  type TenantGovernanceRecord,
  type TenantType,
  type TruckUnitSummary,
  type WarehouseHubRecord,
} from '@trucker-os/shared-contracts';
import {
  REGIONAL_HUBS,
  buildDefaultComplianceItems,
  getStore,
  syncMockStoreFromPostgresAsync,
  syncMockStoreFromSqlite,
} from './mockStore';
import {
  appendAdminAuditLog,
  buildHybridRevenueLedgerBreakdown,
  buildTrialBalanceSnapshot,
  ensureShipperPolicy,
  ensureTenantGovernance,
  getAdminStore,
  getRbacPermissionMatrix,
  syncAdminStoreFromSqlite,
} from './adminStore';
import {
  requireFleetAdminAccess,
  requirePlatformAdminAccess,
  requireShipperAdminAccess,
  requireSuperAdminAccess,
} from './adminRbac';
import { dispatchPlatformNotification } from './commsEngine';
import { getMonetizationCmsStore, resolveTenantFeeSchedule } from './monetizationCmsStore';
import {
  TRUCKER_YE_BRAND_DEFAULTS,
  persistPartnerLeadStatus,
  persistShipperPolicy,
  persistTenantProfile,
  setMockDataPurgedFlag,
} from './enterprisePersistence';
import {
  pgCleanupTestData,
  pgUpdateTenantConfig,
  pgUpsertTenant,
  pgWriteTenantEntity,
} from './pgPlatformBridge';
import {
  newSqliteUuid,
  persistFleetDriverUpsert,
  persistFleetTruckUpsert,
  persistOrgSubUserUpsert,
  persistPartnerInquiryStatus,
  persistTenantKybDecision,
  persistTenantUpsert,
} from './sqlitePersistence';
import {
  ensureTenantIsolatedDbReady,
  getTenantDbConfigBySlug,
  getTenantIsolatedDbDiagnostics,
  parseTenantHomeConfig,
  testTenantDbConnectivity,
  toPublicDbRouting,
  upsertTenantDbConfig,
} from './tenantDbManager';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export async function handleAdminGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const store = getStore();
  const adminStore = getAdminStore();
  await syncMockStoreFromPostgresAsync(store);
  syncAdminStoreFromSqlite(adminStore);
  const subRoute = path.slice(1).join('/');

  // =========================================================================
  // 1. TRUCKER / FLEET ADMIN OVERVIEW (Tenant-Scoped)
  // =========================================================================
  if (subRoute === 'fleet/overview') {
    const requestedSlug = req.nextUrl.searchParams.get('tenant_slug') || undefined;
    const guard = requireFleetAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug } = guard;
    const tenant = store.tenants.find((x) => x.slug === tenantSlug) || null;
    const trucks = store.trucks
      .filter((tr) => tr.carrier_slug === tenantSlug)
      .map((tr) => ({
        ...tr,
        vin: tr.vin || `WDB${tr.id.replace(/[^0-9]/g, '').padStart(6, '0')}YE9021`,
        eldDeviceStatus: tr.eldDeviceStatus || 'CONNECTED',
        publicMarketplaceVisible: tr.publicMarketplaceVisible ?? true,
        inspectionExpiresAt: tr.inspectionExpiresAt || '2026-12-31',
      }));

    const drivers = adminStore.drivers.filter((d) => d.tenantSlug === tenantSlug);
    const subUsers = adminStore.subUsers.filter(
      (s) => s.tenantSlug === tenantSlug && s.portalKind === 'FLEET'
    );
    const carrierShipments = store.shipments.filter(
      (sh) => sh.assignedCarrierSlug === tenantSlug || sh.shipperSlug === tenantSlug
    );
    const shipmentIds = new Set(carrierShipments.map((s) => s.id));
    const journals = store.journalEntries.filter((je) => shipmentIds.has(je.referenceId));

    const feeSchedule = resolveTenantFeeSchedule(tenantSlug);
    let grossReceivableCents = 0;
    let commissionCents = 0;
    let fuelAdvancesCents = 0;
    let netSettlementCents = 0;
    for (const sh of carrierShipments) {
      if (sh.assignedCarrierSlug !== tenantSlug) continue;
      const split = calculateEscrowSplit({
        grossAmountCents: sh.rate,
        platformCommissionBps: feeSchedule.effectiveMarketplaceBps,
        fuelAdvanceCents: sh.fuelAdvanceCents || 0,
        quickpayElected: Boolean(sh.quickpayElected),
        quickpayFeeBps: feeSchedule.effectiveQuickpayBps,
      });
      grossReceivableCents += split.grossAmountCents;
      commissionCents += split.platformCommissionCents;
      fuelAdvancesCents += split.fuelAdvanceCents;
      netSettlementCents += split.netCarrierSettlementCents;
    }

    return NextResponse.json({
      tenantSlug,
      tenant,
      actor: {
        id: user.id,
        name: user.full_name_en,
        role: user.role,
        payoutCurrency: user.payout_currency,
        isHybrid: user.tenant_type === 'HYBRID',
      },
      trucks,
      drivers,
      subUsers,
      shipments: carrierShipments,
      journals,
      pricingConfig: adminStore.pricingConfig,
      feeSchedule,
      financials: {
        grossReceivableCents,
        commissionCents,
        fuelAdvancesCents,
        netSettlementCents,
      },
      auditLogs: adminStore.auditLogs
        .filter((a) => a.tenantSlug === tenantSlug && a.scope === 'FLEET_ADMIN')
        .slice(0, 20),
    });
  }

  // =========================================================================
  // 2. SHIPPER / ENTERPRISE ADMIN OVERVIEW (Tenant-Scoped)
  // =========================================================================
  if (subRoute === 'shipper/overview') {
    const requestedSlug = req.nextUrl.searchParams.get('tenant_slug') || undefined;
    const guard = requireShipperAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug } = guard;
    const tenant = store.tenants.find((x) => x.slug === tenantSlug) || null;
    const policy = ensureShipperPolicy(tenantSlug);
    const warehouses = adminStore.warehouses.filter((w) => w.tenantSlug === tenantSlug);
    const contractLanes = adminStore.contractLanes.filter((l) => l.tenantSlug === tenantSlug);
    const subUsers = adminStore.subUsers.filter(
      (s) => s.tenantSlug === tenantSlug && s.portalKind === 'SHIPPER'
    );
    const shipperShipments = store.shipments.filter((sh) => sh.shipperSlug === tenantSlug);
    const allCarriers = store.tenants
      .filter((x) => x.tenant_type === 'CARRIER' || x.tenant_type === 'HYBRID' || x.tenant_type === 'BROKER')
      .map((x) => ({
        slug: x.slug,
        nameEn: x.name_en,
        nameAr: x.name_ar,
        rating: x.rating,
        kycVerified: x.kyc_verified,
      }));

    // Corridor cost analytics in integer USD cents
    const corridorMap = new Map<
      string,
      { route: string; shipmentCount: number; totalSpendCents: number; totalWeightKg: number }
    >();
    let escrowFundedCents = 0;
    let pendingInvoicesCents = 0;
    let epodVerifiedCount = 0;

    for (const sh of shipperShipments) {
      if (sh.escrowStatus === 'FUNDED' || sh.escrowStatus === 'FUEL_ADVANCE_DISBURSED') {
        escrowFundedCents += sh.rate;
      } else if (sh.escrowStatus === 'PENDING_FUNDING') {
        pendingInvoicesCents += sh.rate;
      }
      const hasEpod = store.documents.some(
        (d) => d.shipmentId === sh.id && (d.category === 'EPOD' || d.category === 'EBOL')
      );
      if (hasEpod || sh.deliveryConfirmedByShipper) epodVerifiedCount += 1;

      const key = `${sh.originHubCode || 'YE'} -> ${sh.destinationHubCode || 'YE'}`;
      const existing = corridorMap.get(key) || {
        route: sh.route,
        shipmentCount: 0,
        totalSpendCents: 0,
        totalWeightKg: 0,
      };
      existing.shipmentCount += 1;
      existing.totalSpendCents += sh.rate;
      existing.totalWeightKg += sh.cargoWeightKg || 20000;
      corridorMap.set(key, existing);
    }

    const corridorAnalytics = Array.from(corridorMap.values()).map((c) => ({
      ...c,
      avgRateCents: Math.round(c.totalSpendCents / Math.max(1, c.shipmentCount)),
    }));

    return NextResponse.json({
      tenantSlug,
      tenant,
      actor: {
        id: user.id,
        name: user.full_name_en,
        role: user.role,
        isHybrid: user.tenant_type === 'HYBRID',
      },
      policy,
      warehouses,
      contractLanes,
      subUsers,
      shipments: shipperShipments,
      carrierCatalog: allCarriers,
      financials: {
        escrowFundedCents,
        prepaidWalletBalanceCents: policy.prepaidWalletBalanceCents,
        creditLimitCents: policy.creditLimitCents,
        pendingInvoicesCents,
        epodCompletionPct:
          shipperShipments.length > 0
            ? Math.round((epodVerifiedCount / shipperShipments.length) * 100)
            : 100,
      },
      corridorAnalytics,
      auditLogs: adminStore.auditLogs
        .filter((a) => a.tenantSlug === tenantSlug && a.scope === 'SHIPPER_ADMIN')
        .slice(0, 20),
    });
  }

  // =========================================================================
  // 3. PLATFORM OPERATIONS & TRUST ADMIN OVERVIEW (PLATFORM_OPS | SUPER_ADMIN)
  // =========================================================================
  if (subRoute === 'platform/overview') {
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;

    const nowMs = Date.now();
    const stalledThresholdMs = 2 * 3600 * 1000;
    const activeShipments = store.shipments.filter(
      (s) => !['DELIVERED', 'SETTLED', 'CANCELLED'].includes(s.status)
    );
    const delayedShipments = store.shipments.filter(
      (s) => s.telemetryHealth === 'DELAYED_EXCEPTION' || s.telemetryHealth === 'WEATHER_TRAFFIC_RISK'
    );
    const stalledTrucks = store.trucks.filter((tr) => {
      if (!tr.lastPingAt) return false;
      return nowMs - new Date(tr.lastPingAt).getTime() > stalledThresholdMs;
    });

    return NextResponse.json({
      actor: {
        id: guard.user.id,
        name: guard.user.full_name_en,
        role: guard.user.role,
      },
      kybQueue: adminStore.kybQueue,
      disputes: adminStore.disputes,
      partnerLeads: store.partnerLeads,
      slaHealth: {
        activeCorridorsCount: activeShipments.length,
        delayedOrRiskCount: delayedShipments.length,
        stalledGpsCount: stalledTrucks.length,
        pendingKybCount: adminStore.kybQueue.filter(
          (k) => k.status === 'PENDING' || k.status === 'INFO_REQUESTED'
        ).length,
        openDisputesCount: adminStore.disputes.filter(
          (d) => d.status === 'OPEN' || d.status === 'QUARANTINED'
        ).length,
        activeTrucksCount: store.trucks.length,
      },
      liveShipments: store.shipments,
      liveTrucks: store.trucks,
      auditLogs: adminStore.auditLogs
        .filter((a) => a.scope === 'PLATFORM_ADMIN' || a.scope === 'SECURITY_DENY')
        .slice(0, 30),
    });
  }

  // =========================================================================
  // 4. SUPER ADMIN MASTER CONTROL TOWER OVERVIEW (SUPER_ADMIN STRICT)
  // =========================================================================
  if (subRoute === 'super/overview') {
    const guard = requireSuperAdminAccess(req);
    if (!guard.ok) return guard.response;

    const trialBalance = buildTrialBalanceSnapshot();
    const hybridRevenue = buildHybridRevenueLedgerBreakdown(trialBalance);
    const monStore = getMonetizationCmsStore();
    const activeSubs = Object.values(monStore.tenantSubscriptions).filter(
      (s) => s.status === 'ACTIVE' || s.status === 'TRIALING'
    );
    const monthlyEquivalentTotalCents = activeSubs.reduce((acc, s) => {
      const matched = monStore.tiers.find((t) => t.id === s.tierId || t.code === s.tierCode);
      return acc + (matched ? matched.monthlyPriceCents : Math.round(s.pricePaidCents / (s.billingCycle === 'ANNUAL' ? 12 : 1)));
    }, 0);
    const subscriptionStats = {
      activeSubscribersCount: activeSubs.length,
      averageArpuCents:
        activeSubs.length > 0 ? Math.round(monthlyEquivalentTotalCents / activeSubs.length) : 18_900,
      tiersCount: monStore.tiers.filter((t) => t.status === 'ACTIVE').length,
    };

    const gmvCents = store.shipments.reduce((acc, s) => acc + s.rate, 0);
    const escrowHeldCents =
      trialBalance.accounts.find((a) => a.accountCode === '2100')?.netBalanceCents || 0;
    const netPlatformRevenueCents = hybridRevenue.totalNetPlatformRevenueCents;

    const tenants: TenantGovernanceRecord[] = store.tenants.map((ten) => {
      const gov = ensureTenantGovernance(ten.slug);
      const dbCfg = getTenantDbConfigBySlug(ten.slug);
      return {
        tenantId: ten.id,
        slug: ten.slug,
        nameEn: ten.name_en,
        nameAr: ten.name_ar,
        tenantType: ten.tenant_type,
        cityEn: ten.city_en,
        cityAr: ten.city_ar,
        status: gov.status,
        kycVerified: ten.kyc_verified,
        creditLimitCents: gov.creditLimitCents,
        featureFlags: gov.featureFlags,
        brandPrimaryColor: ten.branding?.primary_color || '#f59e0b',
        brandAccentColor: ten.branding?.accent_color || '#10b981',
        logoUrl: ten.branding?.logo_url || undefined,
        logoInitials: ten.branding?.logo_initials || ten.name_en.slice(0, 2).toUpperCase(),
        activeTrucks: store.trucks.filter((t) => t.carrier_slug === ten.slug).length,
        activeShipments: store.shipments.filter(
          (s) => s.shipperSlug === ten.slug || s.assignedCarrierSlug === ten.slug
        ).length,
        subdomain: ten.subdomain || dbCfg?.subdomain || ten.slug,
        customDomain: ten.custom_domain || dbCfg?.custom_domain || undefined,
        homeConfig: ten.home_config || parseTenantHomeConfig(dbCfg?.home_config_json),
        dbRouting: ten.db_routing || toPublicDbRouting(dbCfg, ten.slug),
        isTestData: Boolean(ten.is_test_data),
      };
    });

    return NextResponse.json({
      actor: {
        id: guard.user.id,
        name: guard.user.full_name_en,
        role: guard.user.role,
      },
      kpis: {
        gmvCents,
        netPlatformRevenueCents,
        escrowHeldCents,
        activeTrucksCount: store.trucks.length,
        activeShipmentsCount: store.shipments.length,
        openDisputesCount: adminStore.disputes.filter(
          (d) => d.status === 'OPEN' || d.status === 'QUARANTINED'
        ).length,
      },
      hybridRevenue,
      subscriptionStats,
      tenants,
      partnerLeads: store.partnerLeads,
      pricingConfig: adminStore.pricingConfig,
      fxRates: store.fxRates,
      fxUpdatedAt: store.fxUpdatedAt,
      fxHistory: adminStore.fxHistory,
      trialBalance,
      journalEntries: store.journalEntries,
      gatewayConfig: adminStore.gatewayConfig,
      rbacMatrix: getRbacPermissionMatrix(),
      auditLogs: adminStore.auditLogs.slice(0, 80),
    });
  }

  if (subRoute === 'super/tenants') {
    const guard = requireSuperAdminAccess(req);
    if (!guard.ok) return guard.response;
    return NextResponse.json({
      tenants: store.tenants,
      count: store.tenants.length,
    });
  }

  if (path[1] === 'super' && path[2] === 'tenants' && path[3] && path[4] === 'isolation') {
    const guard = requireSuperAdminAccess(req);
    if (!guard.ok) return guard.response;
    const targetSlug = normalizeSlug(path[3]);
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === targetSlug);
    if (!tenant) {
      return NextResponse.json({ detail: 'Tenant not found.' }, { status: 404 });
    }
    const dbCfg = getTenantDbConfigBySlug(targetSlug);
    const diagnostics = getTenantIsolatedDbDiagnostics(targetSlug);
    return NextResponse.json({
      tenantSlug: targetSlug,
      subdomain: dbCfg?.subdomain || tenant.subdomain || targetSlug,
      customDomain: dbCfg?.custom_domain || tenant.custom_domain || null,
      homeConfig: parseTenantHomeConfig(dbCfg?.home_config_json),
      dbRouting: toPublicDbRouting(dbCfg, targetSlug),
      diagnostics,
    });
  }

  return NextResponse.json({ detail: 'Admin endpoint not found.' }, { status: 404 });
}

export async function handleAdminPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const store = getStore();
  const adminStore = getAdminStore();
  const subRoute = path.slice(1).join('/');

  // =========================================================================
  // FLEET ADMIN MUTATIONS (Tenant-Scoped)
  // =========================================================================
  if (subRoute === 'fleet/equipment') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireFleetAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const truckId = body.truck_id ? String(body.truck_id) : '';
    const existing = truckId
      ? store.trucks.find((tr) => tr.id === truckId && tr.carrier_slug === tenantSlug)
      : undefined;

    if (truckId && !existing) {
      return NextResponse.json(
        { detail: 'Truck unit not found within your tenant fleet.' },
        { status: 404 }
      );
    }

    const rateCents =
      typeof body.rate_cents === 'number' && Number.isSafeInteger(body.rate_cents) && body.rate_cents > 0
        ? body.rate_cents
        : existing?.rate || 45000;

    if (existing) {
      if (typeof body.plate === 'string' && body.plate.trim()) existing.plate = body.plate.trim();
      if (typeof body.model === 'string' && body.model.trim()) existing.model = body.model.trim();
      if (typeof body.type === 'string' && body.type.trim()) existing.type = body.type.trim();
      if (typeof body.vin === 'string') existing.vin = body.vin.trim();
      if (typeof body.inspection_expires_at === 'string') {
        existing.inspectionExpiresAt = body.inspection_expires_at.trim();
      }
      if (
        body.eld_device_status === 'CONNECTED' ||
        body.eld_device_status === 'IDLE' ||
        body.eld_device_status === 'OFFLINE'
      ) {
        existing.eldDeviceStatus = body.eld_device_status;
      }
      if (typeof body.public_marketplace_visible === 'boolean') {
        existing.publicMarketplaceVisible = body.public_marketplace_visible;
      }
      if (typeof body.payload_kg === 'number' && body.payload_kg > 0) {
        existing.payloadKg = Math.round(body.payload_kg);
      }
      existing.rate = rateCents;

      try {
        persistFleetTruckUpsert({
          id: existing.id,
          carrierSlug: tenantSlug,
          plate: existing.plate,
          model: existing.model,
          type: existing.type,
          payloadKg: existing.payloadKg,
          dailyRentalRateCents: existing.rate,
          perKmRateCents: existing.perKmRateCents,
          status: existing.status,
          isPublicListed: existing.publicMarketplaceVisible,
          gccCrossBorderApproved: existing.gcc_cross_border_approved,
          latitude: existing.latitude,
          longitude: existing.longitude,
        });
      } catch {
        return NextResponse.json({ detail: 'Failed to persist truck update to database.' }, { status: 500 });
      }

      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug,
        scope: 'FLEET_ADMIN',
        action: 'FLEET_UNIT_UPDATED',
        targetType: 'TRUCK',
        targetId: existing.id,
        summaryEn: `Updated equipment ${existing.plate} (VIN ${existing.vin || 'N/A'}, Marketplace: ${existing.publicMarketplaceVisible ? 'Visible' : 'Hidden'}).`,
        summaryAr: `تم تحديث بيانات الشاحنة ${existing.plate} (النشر بالسوق: ${existing.publicMarketplaceVisible ? 'مفعّل' : 'مخفي'}).`,
        twoFactorVerified: false,
        clientIp,
      });

      return NextResponse.json({ truck: existing });
    }

    // Create new power unit / trailer
    const plate = String(body.plate || '').trim();
    const model = String(body.model || '').trim();
    if (!plate || !model) {
      return NextResponse.json(
        { detail: 'Plate number and truck make/model are required.' },
        { status: 400 }
      );
    }
    const tenant = store.tenants.find((x) => x.slug === tenantSlug);
    const payloadKg = Math.max(1000, Math.round(Number(body.payload_kg || 30000)));
    const perKmRateCents = Math.max(100, Math.round(rateCents / 180));
    const pricingProfile = normalizeTruckPricingProfile(
      (body.pricing_profile as Record<string, unknown> | undefined) || undefined,
      { dailyRateCents: rateCents, perKmRateCents }
    );
    const truckTypeStr = String(body.type || 'FLATBED_12M');
    const gccApproved = Boolean(body.gcc_cross_border_approved ?? true);
    const publicVisible = Boolean(body.public_marketplace_visible ?? true);

    let persistedTruck: { truckId: string } | null = null;
    const pgTruckOk = await pgWriteTenantEntity(tenantSlug, 'truck', {
      plate,
      plate_country_iso2: tenant?.country_iso2 || 'YE',
      model,
      type: truckTypeStr,
      payload_kg: payloadKg,
      daily_rental_rate_cents: rateCents,
      per_km_rate_cents: pricingProfile.rate_per_km
        ? Math.round(pricingProfile.rate_per_km * 100)
        : perKmRateCents,
      pricing_profile: pricingProfile as unknown as Record<string, unknown>,
      status: 'AVAILABLE_NOW',
      is_public_listed: publicVisible,
      gcc_approved: gccApproved,
      latitude: 15.3694,
      longitude: 44.191,
    });
    if (!pgTruckOk) {
      try {
        persistedTruck = persistFleetTruckUpsert({
          carrierSlug: tenantSlug,
          plate,
          plateCountryIso2: tenant?.country_iso2 || 'YE',
          model,
          type: truckTypeStr,
          payloadKg,
          dailyRentalRateCents: rateCents,
          perKmRateCents,
          status: 'AVAILABLE_NOW',
          isPublicListed: publicVisible,
          gccCrossBorderApproved: gccApproved,
          latitude: 15.3694,
          longitude: 44.191,
        });
      } catch {
        return NextResponse.json({ detail: 'Failed to persist new truck to database.' }, { status: 500 });
      }
    }

    const created: TruckUnitSummary = {
      id: persistedTruck?.truckId || newSqliteUuid(),
      slug: normalizeSlug(plate),
      plate,
      model,
      type: truckTypeStr,
      driver: String(body.driver || 'Unassigned'),
      license: String(body.license || 'PENDING'),
      rate: rateCents,
      perKmRateCents,
      pricingProfile,
      payloadKg,
      status: 'AVAILABLE_NOW',
      city_en: tenant?.city_en || "Sana'a",
      city_ar: tenant?.city_ar || 'صنعاء',
      carrier_slug: tenantSlug,
      carrier_name_en: tenant?.name_en || user.tenant_name_en,
      carrier_name_ar: tenant?.name_ar || user.tenant_name_ar,
      gcc_cross_border_approved: gccApproved,
      has_reefer_unit: truckTypeStr.includes('REEFER'),
      vin: String(body.vin || `WDB${Date.now().toString().slice(-6)}YE`),
      eldDeviceStatus: (body.eld_device_status as 'CONNECTED' | 'IDLE' | 'OFFLINE') || 'CONNECTED',
      publicMarketplaceVisible: publicVisible,
      inspectionExpiresAt: String(body.inspection_expires_at || '2027-06-30'),
      complianceItems: buildDefaultComplianceItems({
        gccApproved,
        hasReefer: truckTypeStr.includes('REEFER'),
      }),
      latitude: 15.3694,
      longitude: 44.191,
      lastPingAt: new Date().toISOString(),
    };
    store.trucks.unshift(created);
    syncMockStoreFromSqlite(store);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'FLEET_ADMIN',
      action: 'FLEET_UNIT_CREATED',
      targetType: 'TRUCK',
      targetId: created.id,
      summaryEn: `Added commercial truck ${created.plate} (${created.type}) to fleet.`,
      summaryAr: `تمت إضافة الشاحنة ${created.plate} (${created.type}) إلى الأسطول.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ truck: created }, { status: 201 });
  }

  if (subRoute === 'fleet/drivers') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireFleetAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const driverId = body.driver_id ? String(body.driver_id) : '';
    const existing = driverId
      ? adminStore.drivers.find((d) => d.id === driverId && d.tenantSlug === tenantSlug)
      : undefined;

    const assignedTruckId = body.assigned_truck_id ? String(body.assigned_truck_id) : undefined;
    const assignedTruck = assignedTruckId
      ? store.trucks.find((t) => t.id === assignedTruckId && t.carrier_slug === tenantSlug)
      : undefined;

    if (existing) {
      if (assignedTruck) {
        existing.assignedTruckId = assignedTruck.id;
        existing.assignedTruckPlate = assignedTruck.plate;
        assignedTruck.driver = `${existing.fullNameAr} (${existing.phone})`;
        assignedTruck.license = existing.licenseNumber;
      }
      if (typeof body.compliance_verified === 'boolean') {
        existing.complianceVerified = body.compliance_verified;
      }
      if (typeof body.gcc_border_permit === 'boolean') {
        existing.gccBorderPermit = body.gcc_border_permit;
      }
      if (
        body.status === 'ACTIVE' ||
        body.status === 'ON_TRIP' ||
        body.status === 'OFF_DUTY' ||
        body.status === 'SUSPENDED'
      ) {
        existing.status = body.status;
      }

      try {
        persistFleetDriverUpsert({
          mode: 'update',
          tenantSlug,
          driverProfileId: existing.id,
          fullNameEn: existing.fullNameEn,
          fullNameAr: existing.fullNameAr,
          phone: existing.phone,
          licenseNumber: existing.licenseNumber,
          licenseExpiresAt: existing.licenseExpiresAt,
          gccBorderPermit: existing.gccBorderPermit,
          assignedTruckPlate: assignedTruck?.plate,
          status: existing.status,
        });
        syncMockStoreFromSqlite(store);
      } catch {
        return NextResponse.json({ detail: 'Failed to persist driver update.' }, { status: 500 });
      }

      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug,
        scope: 'FLEET_ADMIN',
        action: 'DRIVER_UPDATED',
        targetType: 'DRIVER',
        targetId: existing.id,
        summaryEn: `Updated driver ${existing.fullNameEn} (Truck: ${existing.assignedTruckPlate || 'Unassigned'}, Verified: ${existing.complianceVerified}).`,
        summaryAr: `تم تحديث بيانات السائق ${existing.fullNameAr} (الشاحنة: ${existing.assignedTruckPlate || 'غير معين'}).`,
        twoFactorVerified: false,
        clientIp,
      });

      return NextResponse.json({ driver: existing });
    }

    const fullNameEn = String(body.full_name_en || '').trim();
    const fullNameAr = String(body.full_name_ar || fullNameEn).trim();
    const phone = String(body.phone || '').trim();
    const licenseNumber = String(body.license_number || '').trim();
    if (!fullNameEn || !phone || !licenseNumber) {
      return NextResponse.json(
        { detail: 'Driver name, WhatsApp phone, and commercial license number are required.' },
        { status: 400 }
      );
    }

    let persistedDriver: { driverProfileId: string; userId: string } | null = null;
    try {
      persistedDriver = persistFleetDriverUpsert({
        mode: 'create',
        tenantSlug,
        fullNameEn,
        fullNameAr,
        phone,
        licenseNumber,
        licenseExpiresAt: String(body.license_expires_at || '2028-01-31'),
        gccBorderPermit: Boolean(body.gcc_border_permit ?? true),
        assignedTruckPlate: assignedTruck?.plate,
        status: 'ACTIVE',
      });
    } catch {
      return NextResponse.json({ detail: 'Failed to persist new driver to database.' }, { status: 500 });
    }

    const created: DriverRosterRecord = {
      id: persistedDriver?.driverProfileId || `drv-${crypto.randomUUID().slice(0, 8)}`,
      tenantSlug,
      fullNameEn,
      fullNameAr,
      phone,
      licenseNumber,
      licenseExpiresAt: String(body.license_expires_at || '2028-01-31'),
      gccBorderPermit: Boolean(body.gcc_border_permit ?? true),
      complianceVerified: Boolean(body.compliance_verified ?? true),
      assignedTruckId: assignedTruck?.id,
      assignedTruckPlate: assignedTruck?.plate,
      status: 'ACTIVE',
      completedTrips: 0,
      onTimeRatePct: 100,
      safetyScorePct: 100,
    };
    adminStore.drivers.unshift(created);
    syncMockStoreFromSqlite(store);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'FLEET_ADMIN',
      action: 'DRIVER_INVITED',
      targetType: 'DRIVER',
      targetId: created.id,
      summaryEn: `Added driver ${created.fullNameEn} (${created.licenseNumber}) to fleet roster.`,
      summaryAr: `تمت إضافة السائق ${created.fullNameAr} (${created.licenseNumber}) إلى سجل الأسطول.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ driver: created }, { status: 201 });
  }

  if (subRoute === 'fleet/sub-users') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireFleetAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const subId = body.sub_user_id ? String(body.sub_user_id) : '';
    const existing = subId
      ? adminStore.subUsers.find(
          (s) => s.id === subId && s.tenantSlug === tenantSlug && s.portalKind === 'FLEET'
        )
      : undefined;

    if (existing) {
      if (body.fleet_permissions && typeof body.fleet_permissions === 'object') {
        existing.fleetPermissions = body.fleet_permissions as FleetAdminPermissions;
      }
      if (body.status === 'ACTIVE' || body.status === 'INVITED' || body.status === 'SUSPENDED') {
        existing.status = body.status;
      }
      try {
        persistOrgSubUserUpsert({
          mode: 'update',
          tenantSlug,
          portalKind: 'FLEET',
          userId: existing.id,
          email: existing.email,
          fullNameEn: existing.fullNameEn,
          fullNameAr: existing.fullNameAr,
          phone: existing.phone,
          roleTitle: existing.roleTitle,
          status: existing.status,
        });
        syncMockStoreFromSqlite(store);
      } catch {
        return NextResponse.json({ detail: 'Failed to persist fleet sub-user update.' }, { status: 500 });
      }
      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug,
        scope: 'FLEET_ADMIN',
        action: 'FLEET_SUBUSER_PERMISSIONS_UPDATED',
        targetType: 'SUB_USER',
        targetId: existing.id,
        summaryEn: `Updated RBAC permissions for ${existing.email} (${existing.roleTitle}).`,
        summaryAr: `تم تحديث صلاحيات المستخدم الفرعي ${existing.email}.`,
        twoFactorVerified: false,
        clientIp,
      });
      return NextResponse.json({ subUser: existing });
    }

    const email = String(body.email || '').trim().toLowerCase();
    const fullNameEn = String(body.full_name_en || '').trim();
    if (!email.includes('@') || !fullNameEn) {
      return NextResponse.json({ detail: 'Valid name and email are required.' }, { status: 400 });
    }

    const fullNameAr = String(body.full_name_ar || fullNameEn).trim();
    const phone = String(body.phone || '+967771000000').trim();
    const roleTitle = String(body.role_title || 'DISPATCHER');
    let persistedSub: { userId: string } | null = null;
    const pgSubOk = await pgWriteTenantEntity(tenantSlug, 'user', {
      email,
      phone,
      full_name_en: fullNameEn,
      full_name_ar: fullNameAr,
      role: roleTitle,
      is_active: true,
    });
    if (!pgSubOk) {
      try {
        persistedSub = persistOrgSubUserUpsert({
          mode: 'create',
          tenantSlug,
          portalKind: 'FLEET',
          email,
          fullNameEn,
          fullNameAr,
          phone,
          roleTitle,
          status: 'INVITED',
        });
      } catch {
        return NextResponse.json({ detail: 'Failed to persist fleet sub-user to database.' }, { status: 500 });
      }
    }

    const created: OrgSubUserRecord = {
      id: persistedSub?.userId || `sub-flt-${crypto.randomUUID().slice(0, 6)}`,
      tenantSlug,
      portalKind: 'FLEET',
      fullNameEn,
      fullNameAr,
      email,
      phone,
      roleTitle,
      status: 'INVITED',
      fleetPermissions: (body.fleet_permissions as FleetAdminPermissions) || {
        fleet: 'WRITE',
        loadsBidding: 'WRITE',
        liveGps: 'READ',
        epodDocs: 'WRITE',
        payoutsQuickpay: 'READ',
      },
      lastActiveAt: new Date().toISOString(),
    };
    adminStore.subUsers.unshift(created);
    syncMockStoreFromSqlite(store);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'FLEET_ADMIN',
      action: 'FLEET_SUBUSER_INVITED',
      targetType: 'SUB_USER',
      targetId: created.id,
      summaryEn: `Invited ${created.email} as ${created.roleTitle} with scoped fleet RBAC.`,
      summaryAr: `تمت دعوة ${created.email} بدور ${created.roleTitle} بصلاحيات محددة.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ subUser: created }, { status: 201 });
  }

  if (subRoute === 'fleet/payout-settings') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireFleetAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const currencyRaw = String(body.payout_currency || '').toUpperCase();
    if (currencyRaw && (CURRENCY_CODES as readonly string[]).includes(currencyRaw)) {
      user.payout_currency = currencyRaw as CurrencyCode;
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'FLEET_ADMIN',
      action: 'PAYOUT_PREFERENCES_UPDATED',
      targetType: 'TENANT',
      targetId: tenantSlug,
      summaryEn: `Updated preferred fleet settlement currency to ${user.payout_currency}.`,
      summaryAr: `تم تحديث عملة تسوية الأسطول المفضلة إلى ${user.payout_currency}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ payout_currency: user.payout_currency });
  }

  // =========================================================================
  // SHIPPER / ENTERPRISE ADMIN MUTATIONS (Tenant-Scoped)
  // =========================================================================
  if (subRoute === 'shipper/warehouses') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireShipperAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const whId = body.warehouse_id ? String(body.warehouse_id) : '';
    const existing = whId
      ? adminStore.warehouses.find((w) => w.id === whId && w.tenantSlug === tenantSlug)
      : undefined;

    if (existing) {
      if (typeof body.active === 'boolean') existing.active = body.active;
      if (typeof body.dock_count === 'number' && body.dock_count > 0) {
        existing.dockCount = Math.round(body.dock_count);
      }
      if (typeof body.geofence_radius_meters === 'number' && body.geofence_radius_meters >= 200) {
        existing.geofenceRadiusMeters = Math.round(body.geofence_radius_meters);
      }
      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug,
        scope: 'SHIPPER_ADMIN',
        action: 'WAREHOUSE_UPDATED',
        targetType: 'WAREHOUSE',
        targetId: existing.id,
        summaryEn: `Updated warehouse ${existing.code} (Active: ${existing.active}, Docks: ${existing.dockCount}).`,
        summaryAr: `تم تحديث المستودع ${existing.code} (الأرصفة: ${existing.dockCount}).`,
        twoFactorVerified: false,
        clientIp,
      });
      return NextResponse.json({ warehouse: existing });
    }

    const nameEn = String(body.name_en || '').trim();
    if (!nameEn) {
      return NextResponse.json({ detail: 'Warehouse name is required.' }, { status: 400 });
    }
    const hubCode = String(body.hub_code || 'YE-ADE').toUpperCase();
    const hub = REGIONAL_HUBS.find((h) => h.hub_code === hubCode) || REGIONAL_HUBS[1];

    const created: WarehouseHubRecord = {
      id: `wh-${crypto.randomUUID().slice(0, 6)}`,
      tenantSlug,
      code:
        String(body.code || '')
          .trim()
          .toUpperCase() || `WH-${hub.hub_code.slice(-3)}-${adminStore.warehouses.length + 1}`,
      nameEn,
      nameAr: String(body.name_ar || nameEn).trim(),
      hubCode: hub.hub_code,
      cityEn: hub.name_en,
      cityAr: hub.name_ar,
      dockCount: Math.max(1, Math.round(Number(body.dock_count || 4))),
      geofenceRadiusMeters: Math.max(200, Math.round(Number(body.geofence_radius_meters || 805))),
      latitude: typeof body.latitude === 'number' ? body.latitude : hub.latitude,
      longitude: typeof body.longitude === 'number' ? body.longitude : hub.longitude,
      managerName: String(body.manager_name || user.full_name_en).trim(),
      active: true,
    };
    adminStore.warehouses.unshift(created);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'SHIPPER_ADMIN',
      action: 'WAREHOUSE_CREATED',
      targetType: 'WAREHOUSE',
      targetId: created.id,
      summaryEn: `Added warehouse geofence hub ${created.code} (${created.nameEn}) at ${created.hubCode}.`,
      summaryAr: `تمت إضافة المستودع ${created.code} (${created.nameAr}) مع سياج جغرافي.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ warehouse: created }, { status: 201 });
  }

  if (subRoute === 'shipper/policy') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireShipperAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const policy = ensureShipperPolicy(tenantSlug);

    if (
      typeof body.auto_approve_threshold_cents === 'number' &&
      Number.isSafeInteger(body.auto_approve_threshold_cents) &&
      body.auto_approve_threshold_cents >= 0
    ) {
      policy.autoApproveThresholdCents = body.auto_approve_threshold_cents;
    }
    if (
      typeof body.dual_signoff_threshold_cents === 'number' &&
      Number.isSafeInteger(body.dual_signoff_threshold_cents) &&
      body.dual_signoff_threshold_cents >= policy.autoApproveThresholdCents
    ) {
      policy.dualSignoffThresholdCents = body.dual_signoff_threshold_cents;
    }
    if (Array.isArray(body.allowed_booking_modes) && body.allowed_booking_modes.length > 0) {
      policy.allowedBookingModes = body.allowed_booking_modes as BookingMode[];
    }
    if (Array.isArray(body.preferred_carrier_slugs)) {
      policy.preferredCarrierSlugs = body.preferred_carrier_slugs.map((s) => String(s));
    }
    if (typeof body.require_epod_before_release === 'boolean') {
      policy.requireEpodBeforeRelease = body.require_epod_before_release;
    }
    if (typeof body.support_phone === 'string' && body.support_phone.trim()) {
      policy.supportPhone = body.support_phone.trim();
    }
    if (typeof body.support_email === 'string' && body.support_email.includes('@')) {
      policy.supportEmail = body.support_email.trim();
    }
    if (typeof body.brand_primary_color === 'string' && HEX_COLOR_RE.test(body.brand_primary_color)) {
      policy.brandPrimaryColor = body.brand_primary_color;
    }
    if (typeof body.brand_accent_color === 'string' && HEX_COLOR_RE.test(body.brand_accent_color)) {
      policy.brandAccentColor = body.brand_accent_color;
    }
    if (typeof body.tagline_en === 'string') policy.taglineEn = body.tagline_en.trim();
    if (typeof body.tagline_ar === 'string') policy.taglineAr = body.tagline_ar.trim();

    const surfaceColor =
      typeof body.surface_color === 'string' && HEX_COLOR_RE.test(body.surface_color)
        ? body.surface_color
        : undefined;
    const logoUrl = typeof body.logo_url === 'string' ? body.logo_url.trim() : undefined;
    const bannerUrl = typeof body.banner_url === 'string' ? body.banner_url.trim() : undefined;
    const logoInitials =
      typeof body.logo_initials === 'string' && body.logo_initials.trim()
        ? body.logo_initials.trim().toUpperCase().slice(0, 4)
        : undefined;

    // Sync white-label branding to public tenant record so /[slug]/login reflects live updates
    const tenant = store.tenants.find((x) => x.slug === tenantSlug);
    if (tenant) {
      tenant.contact_phone = policy.supportPhone;
      tenant.contact_email = policy.supportEmail;
      tenant.branding = {
        ...(tenant.branding || {
          primary_color: policy.brandPrimaryColor || TRUCKER_YE_BRAND_DEFAULTS.primary_color,
          accent_color: policy.brandAccentColor || TRUCKER_YE_BRAND_DEFAULTS.accent_color,
          surface_color: TRUCKER_YE_BRAND_DEFAULTS.surface_color,
          logo_initials: tenant.name_en.slice(0, 2).toUpperCase(),
        }),
        primary_color: policy.brandPrimaryColor,
        accent_color: policy.brandAccentColor,
        ...(surfaceColor ? { surface_color: surfaceColor } : {}),
        ...(logoInitials ? { logo_initials: logoInitials } : {}),
        ...(logoUrl !== undefined ? { logo_url: logoUrl || undefined } : {}),
        ...(bannerUrl !== undefined ? { banner_url: bannerUrl || undefined } : {}),
        tagline_en: policy.taglineEn,
        tagline_ar: policy.taglineAr,
      };
    }

    persistShipperPolicy(tenantSlug, policy, tenant || undefined);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'SHIPPER_ADMIN',
      action: 'SHIPPER_POLICY_UPDATED',
      targetType: 'TENANT_POLICY',
      targetId: tenantSlug,
      summaryEn: `Updated procurement approval thresholds, booking modes, and white-label branding for /${tenantSlug}.`,
      summaryAr: `تم تحديث ضوابط الموافقة والهوية التجارية لـ /${tenantSlug}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ policy });
  }

  if (subRoute === 'shipper/contract-lanes') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireShipperAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const rateCents = Number(body.contract_rate_cents || 0);
    if (!Number.isSafeInteger(rateCents) || rateCents <= 0) {
      return NextResponse.json(
        { detail: 'Valid integer contract_rate_cents required.' },
        { status: 400 }
      );
    }
    const carrierSlug = String(body.preferred_carrier_slug || '').trim();
    const carrier = store.tenants.find((x) => x.slug === carrierSlug);
    const created = {
      id: `lane-${crypto.randomUUID().slice(0, 6)}`,
      tenantSlug,
      originHubCode: String(body.origin_hub_code || 'YE-HOD').toUpperCase(),
      destinationHubCode: String(body.destination_hub_code || 'YE-SAH').toUpperCase(),
      equipmentType: String(body.equipment_type || 'FLATBED_12M'),
      contractRateCents: rateCents,
      preferredCarrierSlug: carrierSlug,
      preferredCarrierNameEn: carrier?.name_en || carrierSlug,
      preferredCarrierNameAr: carrier?.name_ar || carrierSlug,
      active: true,
    };
    adminStore.contractLanes.unshift(created);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'SHIPPER_ADMIN',
      action: 'CONTRACT_LANE_CREATED',
      targetType: 'CONTRACT_LANE',
      targetId: created.id,
      summaryEn: `Added contract lane ${created.originHubCode} → ${created.destinationHubCode} (${created.contractRateCents}¢).`,
      summaryAr: `تمت إضافة مسار تعاقدي ${created.originHubCode} ← ${created.destinationHubCode}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ lane: created }, { status: 201 });
  }

  if (subRoute === 'shipper/sub-users') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireShipperAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const subId = body.sub_user_id ? String(body.sub_user_id) : '';
    const existing = subId
      ? adminStore.subUsers.find(
          (s) => s.id === subId && s.tenantSlug === tenantSlug && s.portalKind === 'SHIPPER'
        )
      : undefined;

    if (existing) {
      if (body.shipper_permissions && typeof body.shipper_permissions === 'object') {
        existing.shipperPermissions = body.shipper_permissions as ShipperAdminPermissions;
      }
      if (Array.isArray(body.warehouse_scope_codes)) {
        existing.warehouseScopeCodes = body.warehouse_scope_codes.map((c) => String(c));
      }
      if (body.status === 'ACTIVE' || body.status === 'INVITED' || body.status === 'SUSPENDED') {
        existing.status = body.status;
      }
      try {
        persistOrgSubUserUpsert({
          mode: 'update',
          tenantSlug,
          portalKind: 'SHIPPER',
          userId: existing.id,
          email: existing.email,
          fullNameEn: existing.fullNameEn,
          fullNameAr: existing.fullNameAr,
          phone: existing.phone,
          roleTitle: existing.roleTitle,
          status: existing.status,
        });
        syncMockStoreFromSqlite(store);
      } catch {
        return NextResponse.json({ detail: 'Failed to persist shipper sub-user update.' }, { status: 500 });
      }
      return NextResponse.json({ subUser: existing });
    }

    const email = String(body.email || '').trim().toLowerCase();
    const fullNameEn = String(body.full_name_en || '').trim();
    if (!email.includes('@') || !fullNameEn) {
      return NextResponse.json({ detail: 'Valid name and email are required.' }, { status: 400 });
    }

    const fullNameAr = String(body.full_name_ar || fullNameEn).trim();
    const phone = String(body.phone || '+967777000000').trim();
    const roleTitle = String(body.role_title || 'WAREHOUSE_MANAGER');
    let persistedSub: { userId: string } | null = null;
    const pgShipperSubOk = await pgWriteTenantEntity(tenantSlug, 'user', {
      email,
      phone,
      full_name_en: fullNameEn,
      full_name_ar: fullNameAr,
      role: roleTitle,
      is_active: true,
    });
    if (!pgShipperSubOk) {
      try {
        persistedSub = persistOrgSubUserUpsert({
          mode: 'create',
          tenantSlug,
          portalKind: 'SHIPPER',
          email,
          fullNameEn,
          fullNameAr,
          phone,
          roleTitle,
          status: 'INVITED',
        });
      } catch {
        return NextResponse.json({ detail: 'Failed to persist shipper sub-user to database.' }, { status: 500 });
      }
    }

    const created: OrgSubUserRecord = {
      id: persistedSub?.userId || `sub-shp-${crypto.randomUUID().slice(0, 6)}`,
      tenantSlug,
      portalKind: 'SHIPPER',
      fullNameEn,
      fullNameAr,
      email,
      phone,
      roleTitle,
      status: 'INVITED',
      warehouseScopeCodes: Array.isArray(body.warehouse_scope_codes)
        ? body.warehouse_scope_codes.map((c) => String(c))
        : [],
      shipperPermissions: (body.shipper_permissions as ShipperAdminPermissions) || {
        shipments: 'WRITE',
        warehouses: 'WRITE',
        procurement: 'READ',
        escrowFinance: 'READ',
        epodAudit: 'APPROVE',
      },
      lastActiveAt: new Date().toISOString(),
    };
    adminStore.subUsers.unshift(created);
    syncMockStoreFromSqlite(store);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'SHIPPER_ADMIN',
      action: 'SHIPPER_SUBUSER_INVITED',
      targetType: 'SUB_USER',
      targetId: created.id,
      summaryEn: `Invited ${created.email} (${created.roleTitle}) with warehouse scope [${(created.warehouseScopeCodes || []).join(', ') || 'ALL'}].`,
      summaryAr: `تمت دعوة ${created.email} (${created.roleTitle}) بنطاق مستودعات محدد.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ subUser: created }, { status: 201 });
  }

  if (subRoute === 'shipper/wallet/deposit') {
    const requestedSlug = body.tenant_slug ? String(body.tenant_slug) : undefined;
    const guard = requireShipperAdminAccess(req, requestedSlug);
    if (!guard.ok) return guard.response;

    const { user, tenantSlug, clientIp } = guard;
    const amountCents = Number(body.amount_cents || 0);
    if (!Number.isSafeInteger(amountCents) || amountCents < 1000) {
      return NextResponse.json(
        { detail: 'Minimum prepaid wallet deposit is 1000 USD cents ($10.00).' },
        { status: 400 }
      );
    }

    const policy = ensureShipperPolicy(tenantSlug);
    const built = buildEscrowFundingJournal(amountCents);
    if (!built.validation.isValid) {
      return NextResponse.json({ detail: built.validation.errors.join(' ') }, { status: 422 });
    }

    policy.prepaidWalletBalanceCents += amountCents;
    const entry: PostedJournalEntry = {
      id: `je-${crypto.randomUUID().slice(0, 8)}`,
      entryNumber: `JE-WAL-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`,
      referenceType: 'ESCROW_FUND',
      referenceId: tenantSlug,
      descriptionEn: `Prepaid enterprise escrow wallet deposit for /${tenantSlug}`,
      descriptionAr: `إيداع محفظة الضمان المسبقة للمؤسسة /${tenantSlug}`,
      totalDebitCents: built.validation.totalDebitCents,
      totalCreditCents: built.validation.totalCreditCents,
      isBalanced: built.validation.isValid,
      postedByName: user.full_name_en,
      postedByRole: user.role,
      postedAt: new Date().toISOString(),
      lines: built.lines,
    };
    store.journalEntries.unshift(entry);

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug,
      scope: 'SHIPPER_ADMIN',
      action: 'PREPAID_WALLET_DEPOSIT',
      targetType: 'WALLET',
      targetId: tenantSlug,
      summaryEn: `Deposited ${amountCents} USD cents into prepaid escrow wallet (${entry.entryNumber}).`,
      summaryAr: `تم إيداع ${amountCents} سنت في محفظة الضمان المسبقة (${entry.entryNumber}).`,
      twoFactorVerified: false,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientTenantSlug: tenantSlug,
      recipientRoleScope: 'ALL',
      category: 'ESCROW_SETTLEMENT',
      priority: 'NORMAL',
      titleEn: `Prepaid Escrow Wallet Deposit (${entry.entryNumber})`,
      titleAr: `إيداع محفظة الضمان المسبقة (${entry.entryNumber})`,
      bodyEn: `$${(amountCents / 100).toFixed(2)} credited to /${tenantSlug} prepaid escrow balance.`,
      bodyAr: `تم إيداع $${(amountCents / 100).toFixed(2)} في محفظة الضمان للمؤسسة /${tenantSlug}.`,
      deepLink: '/shipper-admin',
      channels: ['IN_APP', 'EMAIL'],
      emailTo: user.email,
      emailTemplate: 'INVOICE_PAYOUT',
    });

    return NextResponse.json({
      prepaidWalletBalanceCents: policy.prepaidWalletBalanceCents,
      journal_entry: entry,
    });
  }

  // =========================================================================
  // PLATFORM ADMIN MUTATIONS (PLATFORM_OPS | SUPER_ADMIN)
  // =========================================================================
  if (path[1] === 'platform' && path[2] === 'kyb' && path[3] && path[4] === 'decision') {
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const item = adminStore.kybQueue.find((k) => k.id === path[3]);
    if (!item) {
      return NextResponse.json({ detail: 'KYB queue item not found.' }, { status: 404 });
    }
    const decision = String(body.decision || '').toUpperCase();
    if (!['APPROVED', 'INFO_REQUESTED', 'SUSPENDED'].includes(decision)) {
      return NextResponse.json({ detail: 'Invalid KYB decision.' }, { status: 400 });
    }

    item.status = decision as typeof item.status;
    item.reviewerNotes = String(body.reviewer_notes || '').trim() || item.reviewerNotes;
    item.reviewedBy = user.full_name_en;
    item.reviewedAt = new Date().toISOString();
    if (decision === 'APPROVED') {
      item.checklist = item.checklist.map((c) => ({ ...c, verified: true }));
      if (item.tenantSlug) {
        const tenant = store.tenants.find((t) => t.slug === item.tenantSlug);
        if (tenant) tenant.kyc_verified = true;
      }
    }
    if (item.tenantSlug) {
      try {
        persistTenantKybDecision(
          item.tenantSlug,
          decision as 'APPROVED' | 'INFO_REQUESTED' | 'SUSPENDED'
        );
      } catch {
        // Non-fatal if tenant slug is not in SQLite
      }
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: item.tenantSlug,
      scope: 'PLATFORM_ADMIN',
      action: `KYB_${decision}`,
      targetType: item.entityType,
      targetId: item.id,
      summaryEn: `Marked KYB item ${item.entityNameEn} as ${decision}.`,
      summaryAr: `تم تحديث حالة توثيق ${item.entityNameAr} إلى ${decision}.`,
      twoFactorVerified: false,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientTenantSlug: item.tenantSlug,
      recipientRoleScope: 'ALL',
      category: 'ADMIN_GOVERNANCE',
      priority: 'HIGH',
      titleEn: `KYB Verification ${decision} — ${item.entityNameEn}`,
      titleAr: `قرار التوثيق التجاري (${decision}) — ${item.entityNameAr}`,
      bodyEn: item.reviewerNotes || `Platform Trust Desk marked ${item.entityNameEn} as ${decision}.`,
      bodyAr: item.reviewerNotes || `حدّث مكتب الثقة والأمان حالة ${item.entityNameAr} إلى ${decision}.`,
      deepLink: item.tenantSlug ? `/${item.tenantSlug}` : '/platform-admin',
      channels: ['IN_APP', 'EMAIL'],
      emailTo: user.email,
      emailTemplate: 'DISPUTE_ALERT',
    });

    return NextResponse.json({ item });
  }

  if (
    (path[1] === 'platform' || path[1] === 'super') &&
    path[2] === 'partner-leads' &&
    path[3] &&
    path[4] === 'status'
  ) {
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const leadId = path[3];
    const lead = store.partnerLeads.find((l) => l.id === leadId);
    if (!lead) {
      return NextResponse.json({ detail: 'Partner inquiry not found.' }, { status: 404 });
    }
    const nextStatus = String(body.status || 'CONTACTED').toUpperCase();
    if (!['NEW', 'CONTACTED', 'QUALIFIED', 'ARCHIVED'].includes(nextStatus)) {
      return NextResponse.json({ detail: 'Invalid partner lead status.' }, { status: 400 });
    }
    lead.status = nextStatus as 'NEW' | 'CONTACTED' | 'QUALIFIED' | 'ARCHIVED';
    lead.updatedAt = new Date().toISOString();
    persistPartnerLeadStatus(lead.id, lead.status);
    try {
      persistPartnerInquiryStatus(lead.id, lead.status);
    } catch {
      // Fallback already persisted to enterprise_state.json
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'PLATFORM_ADMIN',
      action: 'PARTNER_LEAD_STATUS_UPDATED',
      targetType: 'PARTNER_LEAD',
      targetId: lead.id,
      summaryEn: `Updated partner inquiry ${lead.referenceCode} (${lead.companyName}) to ${lead.status}.`,
      summaryAr: `تم تحديث حالة طلب الشراكة ${lead.referenceCode} (${lead.companyName}) إلى ${lead.status}.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ lead });
  }

  if (path[1] === 'platform' && path[2] === 'disputes' && path[3] && path[4] === 'resolve') {
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const dispute = adminStore.disputes.find((d) => d.id === path[3]);
    if (!dispute) {
      return NextResponse.json({ detail: 'Dispute record not found.' }, { status: 404 });
    }
    const nextStatus = String(body.status || 'RESOLVED').toUpperCase();
    if (!['QUARANTINED', 'RESOLVED', 'DISMISSED'].includes(nextStatus)) {
      return NextResponse.json({ detail: 'Invalid moderation resolution status.' }, { status: 400 });
    }

    dispute.status = nextStatus as DisputeModerationRecord['status'];
    dispute.resolutionNotes = String(body.resolution_notes || '').trim();
    dispute.updatedAt = new Date().toISOString();

    if (nextStatus === 'QUARANTINED' && dispute.targetType === 'SHIPMENT') {
      const sh = store.shipments.find((s) => s.id === dispute.targetId);
      if (sh) sh.status = 'DISPUTED';
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'PLATFORM_ADMIN',
      action: `MODERATION_${nextStatus}`,
      targetType: dispute.targetType,
      targetId: dispute.referenceCode,
      summaryEn: `Updated ${dispute.referenceCode} to ${nextStatus}: ${dispute.resolutionNotes || 'No note'}.`,
      summaryAr: `تم تحديث البلاغ ${dispute.referenceCode} إلى ${nextStatus}.`,
      twoFactorVerified: false,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ADMIN_GOVERNANCE',
      priority: nextStatus === 'QUARANTINED' ? 'CRITICAL' : 'HIGH',
      titleEn: `Moderation Alert ${dispute.referenceCode}: ${nextStatus}`,
      titleAr: `تنبيه النزاعات ${dispute.referenceCode}: ${nextStatus}`,
      bodyEn: dispute.resolutionNotes || `Trust & Safety updated ${dispute.targetLabelEn} to ${nextStatus}.`,
      bodyAr: dispute.resolutionNotes || `حدّث فريق الثقة والأمان البلاغ ${dispute.targetLabelAr} إلى ${nextStatus}.`,
      deepLink: '/platform-admin',
      channels: ['IN_APP', 'EMAIL'],
      emailTo: user.email,
      emailTemplate: 'DISPUTE_ALERT',
    });

    return NextResponse.json({ dispute });
  }

  if (subRoute === 'platform/moderation/flag') {
    const guard = requirePlatformAdminAccess(req);
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const targetType = String(body.target_type || 'SHIPMENT').toUpperCase() === 'TRUCK' ? 'TRUCK' : 'SHIPMENT';
    const targetId = String(body.target_id || '').trim();
    const kindRaw = String(body.kind || 'SUSPICIOUS_LISTING').toUpperCase();
    const kind: DisputeModerationRecord['kind'] =
      kindRaw === 'DOUBLE_BROKER_FLAG' || kindRaw === 'DISPUTE_EPOD' || kindRaw === 'DISPUTE_DETENTION'
        ? kindRaw
        : 'SUSPICIOUS_LISTING';

    const targetLabel = String(body.target_label || targetId).trim();
    const nowIso = new Date().toISOString();
    const created: DisputeModerationRecord = {
      id: `dsp-${crypto.randomUUID().slice(0, 6)}`,
      referenceCode: `MOD-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 3).toUpperCase()}`,
      kind,
      targetType,
      targetId,
      targetLabelEn: targetLabel,
      targetLabelAr: targetLabel,
      reportedBy: user.full_name_en,
      severity: 'HIGH',
      status: 'QUARANTINED',
      summaryEn: String(body.summary || 'Quarantined by Platform Trust & Safety desk.').trim(),
      summaryAr: String(body.summary || 'تم الحجز الوقائي بواسطة مكتب الثقة والأمان.').trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    adminStore.disputes.unshift(created);

    if (targetType === 'TRUCK') {
      const tr = store.trucks.find((x) => x.id === targetId);
      if (tr) tr.publicMarketplaceVisible = false;
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'PLATFORM_ADMIN',
      action: 'LISTING_QUARANTINED',
      targetType,
      targetId,
      summaryEn: `Quarantined ${targetType} ${targetLabel} (${created.referenceCode}).`,
      summaryAr: `تم حجز الإعلان ${targetLabel} (${created.referenceCode}) للمراجعة.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ dispute: created }, { status: 201 });
  }

  // =========================================================================
  // SUPER ADMIN MASTER CONTROL MUTATIONS (SUPER_ADMIN STRICT + WHATSAPP 2FA)
  // =========================================================================
  if (subRoute === 'super/tenants') {
    const guard = requireSuperAdminAccess(req, {
      require2fa: true,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const rawSlug = normalizeSlug(String(body.slug || body.name_en || ''));
    if (!rawSlug || rawSlug.length < 3 || isReservedSlug(rawSlug)) {
      return NextResponse.json({ detail: 'Invalid or reserved tenant slug.' }, { status: 400 });
    }
    if (store.tenants.some((t) => t.slug === rawSlug)) {
      return NextResponse.json({ detail: `Tenant slug "/${rawSlug}" is already taken.` }, { status: 409 });
    }

    const nameEn = String(body.name_en || '').trim();
    const nameAr = String(body.name_ar || nameEn).trim();
    const tenantType = (String(body.tenant_type || 'HYBRID').toUpperCase() as TenantType) || 'HYBRID';
    const creditLimitCents = Math.max(0, Math.round(Number(body.credit_limit_cents || 2500000)));
    const tenantId = newSqliteUuid();
    const newTenant = {
      id: tenantId,
      slug: rawSlug,
      tenant_type: tenantType,
      name_en: nameEn,
      name_ar: nameAr,
      city_en: String(body.city_en || 'Aden Port'),
      city_ar: String(body.city_ar || 'ميناء عدن'),
      country_iso2: String(body.country_iso2 || 'YE').toUpperCase(),
      kyc_verified: true,
      rating: 5.0,
      completed_trips: 0,
      active_trucks_count: 0,
      active_loads_count: 0,
      corridors_en: ["Aden ↔ Sana'a"],
      corridors_ar: ['عدن ↔ صنعاء'],
      description_en: `${nameEn} — Provisioned via Trucker OS Super Admin Control Tower.`,
      description_ar: `${nameAr} — مؤسسة موثقة عبر لوحة الإدارة العليا لتراكر أُو إس.`,
      contact_phone: String(body.contact_phone || '+967777000111'),
      contact_email: String(body.contact_email || `ops@${rawSlug}.ye`),
      dual_role_enabled: tenantType === 'HYBRID',
      branding: {
        primary_color: HEX_COLOR_RE.test(String(body.brand_primary_color || ''))
          ? String(body.brand_primary_color)
          : TRUCKER_YE_BRAND_DEFAULTS.primary_color,
        accent_color: HEX_COLOR_RE.test(String(body.brand_accent_color || ''))
          ? String(body.brand_accent_color)
          : TRUCKER_YE_BRAND_DEFAULTS.accent_color,
        surface_color: HEX_COLOR_RE.test(String(body.surface_color || ''))
          ? String(body.surface_color)
          : TRUCKER_YE_BRAND_DEFAULTS.surface_color,
        logo_initials: String(body.logo_initials || nameEn.slice(0, 2)).trim().toUpperCase().slice(0, 4),
        ...(typeof body.logo_url === 'string' && body.logo_url.trim()
          ? { logo_url: body.logo_url.trim() }
          : {}),
        ...(typeof body.banner_url === 'string' && body.banner_url.trim()
          ? { banner_url: body.banner_url.trim() }
          : {}),
        ...(typeof body.tagline_en === 'string' && body.tagline_en.trim()
          ? { tagline_en: body.tagline_en.trim() }
          : {}),
        ...(typeof body.tagline_ar === 'string' && body.tagline_ar.trim()
          ? { tagline_ar: body.tagline_ar.trim() }
          : {}),
      },
    };
    store.tenants.unshift(newTenant);
    adminStore.tenantGovernance[rawSlug] = {
      status: 'ACTIVE',
      creditLimitCents,
      featureFlags: {
        wms_enabled: Boolean(body.wms_enabled ?? true),
        quickpay_enabled: Boolean(body.quickpay_enabled ?? true),
        direct_rental_enabled: Boolean(body.direct_rental_enabled ?? true),
        hybrid_mode: tenantType === 'HYBRID',
      },
    };
    persistTenantProfile(newTenant, adminStore.tenantGovernance[rawSlug]);
    try {
      const isolationModeRaw = String(body.isolation_mode || 'ISOLATED_LOCAL_DB').toUpperCase();
      const isolationMode =
        isolationModeRaw === 'EXTERNAL_CUSTOM_SERVER_DB' || isolationModeRaw === 'SHARED_FALLBACK'
          ? isolationModeRaw
          : 'ISOLATED_LOCAL_DB';
      const dbEngineRaw = String(body.db_engine || 'postgresql').toLowerCase();
      const dbEngine = dbEngineRaw === 'sqlite' ? 'sqlite' : 'postgresql';

      const pgRes = await pgUpsertTenant({
        id: newTenant.id,
        slug: newTenant.slug,
        name_en: newTenant.name_en,
        name_ar: newTenant.name_ar,
        tenant_type: newTenant.tenant_type,
        subdomain: String(body.subdomain || rawSlug).trim().toLowerCase(),
        custom_domain:
          typeof body.custom_domain === 'string' && body.custom_domain.trim()
            ? body.custom_domain.trim()
            : null,
        commercial_reg_id: String(body.commercial_reg_id || '').trim() || null,
        kyc_verified: newTenant.kyc_verified,
        is_active: true,
        branding_config: {
          ...newTenant.branding,
          dual_role_enabled: newTenant.dual_role_enabled,
        },
        isolation_mode: isolationMode,
        db_engine: dbEngine,
        external_dsn:
          typeof body.external_dsn === 'string' && body.external_dsn.trim()
            ? body.external_dsn.trim()
            : null,
        home_config:
          body.home_config && typeof body.home_config === 'object'
            ? parseTenantHomeConfig(JSON.stringify(body.home_config))
            : null,
      });

      if (!pgRes.ok) {
        persistTenantUpsert({
          id: newTenant.id,
          slug: newTenant.slug,
          nameEn: newTenant.name_en,
          nameAr: newTenant.name_ar,
          tenantType: newTenant.tenant_type,
          customSubdomain: String(body.subdomain || rawSlug).trim().toLowerCase(),
          commercialRegId: String(body.commercial_reg_id || '').trim() || undefined,
          kycVerified: newTenant.kyc_verified,
          isActive: true,
          brandingConfig: {
            ...newTenant.branding,
            dual_role_enabled: newTenant.dual_role_enabled,
          },
        });
        upsertTenantDbConfig({
          tenantSlug: newTenant.slug,
          tenantId: newTenant.id,
          isolationMode,
          dbEngine,
          externalDsn:
            typeof body.external_dsn === 'string' && body.external_dsn.trim()
              ? body.external_dsn.trim()
              : undefined,
          subdomain: String(body.subdomain || rawSlug).trim().toLowerCase(),
          customDomain:
            typeof body.custom_domain === 'string' && body.custom_domain.trim()
              ? body.custom_domain.trim()
              : null,
          homeConfig:
            body.home_config && typeof body.home_config === 'object'
              ? parseTenantHomeConfig(JSON.stringify(body.home_config))
              : undefined,
          bootstrapIfLocal: true,
        });
        if (isolationMode === 'ISOLATED_LOCAL_DB' && dbEngine === 'sqlite') {
          ensureTenantIsolatedDbReady(newTenant.slug, true);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to persist new tenant to database.';
      return NextResponse.json({ detail: msg }, { status: 500 });
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: rawSlug,
      scope: 'SUPER_ADMIN',
      action: 'TENANT_PROVISIONED',
      targetType: 'TENANT',
      targetId: rawSlug,
      summaryEn: `Provisioned tenant /${rawSlug} (${tenantType}) with credit limit ${creditLimitCents}¢.`,
      summaryAr: `تم إنشاء المؤسسة /${rawSlug} (${tenantType}) بحد ائتماني ${creditLimitCents} سنت.`,
      twoFactorVerified: true,
      clientIp,
    });

    return NextResponse.json({ tenant: newTenant }, { status: 201 });
  }

  if (path[1] === 'super' && path[2] === 'tenants' && path[3] && path[4] === 'update') {
    const guard = requireSuperAdminAccess(req, {
      require2fa: true,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const targetSlug = path[3].toLowerCase();
    const tenant = store.tenants.find((t) => t.slug === targetSlug);
    if (!tenant) {
      return NextResponse.json({ detail: 'Tenant not found.' }, { status: 404 });
    }
    const gov = ensureTenantGovernance(targetSlug);

    if (body.status === 'ACTIVE' || body.status === 'SUSPENDED' || body.status === 'PENDING_KYB') {
      gov.status = body.status;
      tenant.kyc_verified = body.status === 'ACTIVE';
    }
    if (
      typeof body.credit_limit_cents === 'number' &&
      Number.isSafeInteger(body.credit_limit_cents) &&
      body.credit_limit_cents >= 0
    ) {
      gov.creditLimitCents = body.credit_limit_cents;
      const pol = adminStore.shipperPolicies[targetSlug];
      if (pol) pol.creditLimitCents = body.credit_limit_cents;
    }
    if (body.feature_flags && typeof body.feature_flags === 'object') {
      const f = body.feature_flags as Record<string, unknown>;
      gov.featureFlags = {
        wms_enabled: Boolean(f.wms_enabled ?? gov.featureFlags.wms_enabled),
        quickpay_enabled: Boolean(f.quickpay_enabled ?? gov.featureFlags.quickpay_enabled),
        direct_rental_enabled: Boolean(f.direct_rental_enabled ?? gov.featureFlags.direct_rental_enabled),
        hybrid_mode: Boolean(f.hybrid_mode ?? gov.featureFlags.hybrid_mode),
      };
      tenant.dual_role_enabled = gov.featureFlags.hybrid_mode;
    }
    if (body.branding && typeof body.branding === 'object') {
      const b = body.branding as Record<string, unknown>;
      const prev = tenant.branding || {
        primary_color: TRUCKER_YE_BRAND_DEFAULTS.primary_color,
        accent_color: TRUCKER_YE_BRAND_DEFAULTS.accent_color,
        surface_color: TRUCKER_YE_BRAND_DEFAULTS.surface_color,
        logo_initials: tenant.name_en.slice(0, 2).toUpperCase(),
      };
      tenant.branding = {
        ...prev,
        ...(typeof b.primary_color === 'string' && HEX_COLOR_RE.test(b.primary_color)
          ? { primary_color: b.primary_color }
          : {}),
        ...(typeof b.accent_color === 'string' && HEX_COLOR_RE.test(b.accent_color)
          ? { accent_color: b.accent_color }
          : {}),
        ...(typeof b.surface_color === 'string' && HEX_COLOR_RE.test(b.surface_color)
          ? { surface_color: b.surface_color }
          : {}),
        ...(typeof b.logo_initials === 'string' && b.logo_initials.trim()
          ? { logo_initials: b.logo_initials.trim().toUpperCase().slice(0, 4) }
          : {}),
        ...(typeof b.logo_url === 'string' ? { logo_url: b.logo_url.trim() || undefined } : {}),
        ...(typeof b.banner_url === 'string' ? { banner_url: b.banner_url.trim() || undefined } : {}),
        ...(typeof b.tagline_en === 'string' ? { tagline_en: b.tagline_en.trim() } : {}),
        ...(typeof b.tagline_ar === 'string' ? { tagline_ar: b.tagline_ar.trim() } : {}),
      };
    }

    persistTenantProfile(tenant, gov);
    try {
      persistTenantUpsert({
        id: tenant.id,
        slug: tenant.slug,
        nameEn: tenant.name_en,
        nameAr: tenant.name_ar,
        tenantType: tenant.tenant_type,
        commercialRegId: tenant.branding?.commercial_reg_id,
        kycVerified: tenant.kyc_verified,
        isActive: gov.status !== 'SUSPENDED',
        brandingConfig: {
          ...(tenant.branding || {}),
          dual_role_enabled: Boolean(tenant.dual_role_enabled),
        },
      });
    } catch {
      return NextResponse.json({ detail: 'Failed to persist tenant update to database.' }, { status: 500 });
    }

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      tenantSlug: targetSlug,
      scope: 'SUPER_ADMIN',
      action: gov.status === 'SUSPENDED' ? 'TENANT_SUSPENDED' : 'TENANT_GOVERNANCE_UPDATED',
      targetType: 'TENANT',
      targetId: targetSlug,
      summaryEn: `Updated /${targetSlug} governance (Status: ${gov.status}, Credit: ${gov.creditLimitCents}¢, Hybrid: ${gov.featureFlags.hybrid_mode}).`,
      summaryAr: `تم تحديث حوكمة /${targetSlug} (الحالة: ${gov.status}، الحد الائتماني: ${gov.creditLimitCents} سنت).`,
      twoFactorVerified: true,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientTenantSlug: targetSlug,
      recipientRoleScope: 'ALL',
      category: 'ADMIN_GOVERNANCE',
      priority: 'HIGH',
      titleEn: `Tenant Governance Updated — /${targetSlug}`,
      titleAr: `تحديث حوكمة المؤسسة — /${targetSlug}`,
      bodyEn: `Status: ${gov.status} · Credit Limit: $${(gov.creditLimitCents / 100).toFixed(0)} · Hybrid: ${gov.featureFlags.hybrid_mode ? 'Enabled' : 'Disabled'}.`,
      bodyAr: `الحالة: ${gov.status} · الحد الائتماني: $${(gov.creditLimitCents / 100).toFixed(0)}.`,
      deepLink: `/${targetSlug}`,
      channels: ['IN_APP'],
    });

    return NextResponse.json({ tenant, governance: gov });
  }

  if (subRoute === 'super/pricing') {
    const guard = requireSuperAdminAccess(req, {
      require2fa: true,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const floorBps = Math.round(Number(body.managed_brokerage_margin_floor_bps ?? adminStore.pricingConfig.managedBrokerageMarginFloorBps));
    const targetBps = Math.round(Number(body.managed_brokerage_margin_target_bps ?? adminStore.pricingConfig.managedBrokerageMarginTargetBps));
    const commBps = Math.round(Number(body.marketplace_commission_bps ?? adminStore.pricingConfig.marketplaceCommissionBps));
    const qpBps = Math.round(Number(body.quickpay_fee_bps ?? adminStore.pricingConfig.quickpayFeeBps));
    const maxFuel = Math.round(Number(body.max_fuel_advance_pct ?? adminStore.pricingConfig.maxFuelAdvancePct));

    if (maxFuel < 10 || maxFuel > 40) {
      return NextResponse.json(
        { detail: 'Max fuel advance cap must remain between 10% and 40%.' },
        { status: 400 }
      );
    }
    if (targetBps < floorBps || commBps < 50 || commBps > 2500 || qpBps < 50 || qpBps > 1000) {
      return NextResponse.json(
        { detail: 'Pricing guardrail basis points are outside safe policy bounds.' },
        { status: 400 }
      );
    }

    adminStore.pricingConfig = {
      ...adminStore.pricingConfig,
      managedBrokerageMarginFloorBps: floorBps,
      managedBrokerageMarginTargetBps: targetBps,
      marketplaceCommissionBps: commBps,
      quickpayFeeBps: qpBps,
      maxFuelAdvancePct: maxFuel,
      updatedAt: new Date().toISOString(),
      updatedBy: user.full_name_en,
    };

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'SUPER_ADMIN',
      action: 'PRICING_GUARDRAILS_UPDATED',
      targetType: 'PRICING_CONFIG',
      targetId: 'global-guardrails',
      summaryEn: `Updated pricing: Commission ${(commBps / 100).toFixed(2)}%, QuickPay ${(qpBps / 100).toFixed(2)}%, Margin Floor ${(floorBps / 100).toFixed(2)}%, Fuel Cap ${maxFuel}%.`,
      summaryAr: `تم تحديث قواعد التسعير: العمولة ${(commBps / 100).toFixed(2)}% والسداد السريع ${(qpBps / 100).toFixed(2)}% وسقف الوقود ${maxFuel}%.`,
      twoFactorVerified: true,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ADMIN_GOVERNANCE',
      priority: 'HIGH',
      titleEn: 'Global Pricing Guardrails Updated',
      titleAr: 'تم تحديث قواعد التسعير العالمية للمنصة',
      bodyEn: `Commission ${(commBps / 100).toFixed(2)}% · QuickPay ${(qpBps / 100).toFixed(2)}% · Max Fuel Advance ${maxFuel}%.`,
      bodyAr: `العمولة ${(commBps / 100).toFixed(2)}% · السداد السريع ${(qpBps / 100).toFixed(2)}% · سقف الوقود ${maxFuel}%.`,
      deepLink: '/super-admin',
      channels: ['IN_APP'],
    });

    return NextResponse.json({ pricingConfig: adminStore.pricingConfig });
  }

  if (subRoute === 'super/fx') {
    const guard = requireSuperAdminAccess(req, {
      require2fa: true,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const sar = Number(body.SAR ?? store.fxRates.SAR);
    const yerAden = Number(body.YER_ADEN ?? store.fxRates.YER_ADEN);
    const yerSanaa = Number(body.YER_SANAA ?? store.fxRates.YER_SANAA);

    if (!(sar > 0 && yerAden > 0 && yerSanaa > 0)) {
      return NextResponse.json(
        { detail: 'All FX rates (SAR, YER_ADEN, YER_SANAA) must be positive numbers.' },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const updates: [CurrencyCode, number][] = [
      ['SAR', sar],
      ['YER_ADEN', yerAden],
      ['YER_SANAA', yerSanaa],
    ];
    for (const [code, nextVal] of updates) {
      const prevVal = store.fxRates[code];
      if (prevVal !== nextVal) {
        adminStore.fxHistory.unshift({
          id: `fxh-${crypto.randomUUID().slice(0, 6)}`,
          currencyCode: code,
          previousRatePerUsd: prevVal,
          newRatePerUsd: nextVal,
          source: String(body.source || 'SUPER_ADMIN_TREASURY'),
          publishedBy: user.full_name_en,
          publishedAt: nowIso,
        });
        store.fxRates[code] = nextVal;
      }
    }
    store.fxUpdatedAt = nowIso;

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'SUPER_ADMIN',
      action: 'FX_RATES_PUBLISHED',
      targetType: 'FX_ORACLE',
      targetId: '4-currency-snapshot',
      summaryEn: `Published 4-currency FX snapshot: SAR=${sar}, YER_ADEN=${yerAden}, YER_SANAA=${yerSanaa}.`,
      summaryAr: `تم نشر أسعار الصرف الحية: ريال سعودي=${sar}، يمني عدن=${yerAden}، يمني صنعاء=${yerSanaa}.`,
      twoFactorVerified: true,
      clientIp,
    });

    dispatchPlatformNotification({
      recipientRoleScope: 'ALL',
      category: 'ADMIN_GOVERNANCE',
      priority: 'HIGH',
      titleEn: '4-Currency Live FX Oracle Published',
      titleAr: 'تم نشر أسعار الصرف الحية للعملات الأربع',
      bodyEn: `1 USD = ${sar} SAR · ${yerAden} YER (Aden) · ${yerSanaa} YER (Sana'a).`,
      bodyAr: `1 دولار = ${sar} ريال سعودي · ${yerAden} ريال عدن · ${yerSanaa} ريال صنعاء.`,
      deepLink: '/super-admin',
      channels: ['IN_APP'],
    });

    return NextResponse.json({
      fxRates: store.fxRates,
      fxUpdatedAt: store.fxUpdatedAt,
      fxHistory: adminStore.fxHistory,
    });
  }

  if (subRoute === 'super/ledger/adjust') {
    const guard = requireSuperAdminAccess(req, {
      require2fa: true,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const rawLines = Array.isArray(body.lines) ? (body.lines as Record<string, unknown>[]) : [];
    const lines: JournalLineSpec[] = rawLines.map((l) => ({
      accountCode: String(l.accountCode || l.account_code || '').trim(),
      accountNameEn: String(l.accountNameEn || l.account_name_en || '').trim(),
      accountNameAr: String(l.accountNameAr || l.account_name_ar || l.accountNameEn || '').trim(),
      debitCents: Number(l.debitCents ?? l.debit_cents ?? 0),
      creditCents: Number(l.creditCents ?? l.credit_cents ?? 0),
      memoEn: String(l.memoEn || l.memo_en || 'Super Admin manual adjustment'),
      memoAr: String(l.memoAr || l.memo_ar || 'قيد تسوية يدوي — الإدارة العليا'),
    }));

    const validation = validateBalancedJournalEntry(lines);
    if (!validation.isValid) {
      return NextResponse.json(
        { detail: validation.errors.join(' '), validation },
        { status: 422 }
      );
    }

    const pgRes = await pgPostAccountingJournal({
      idempotency_key: `super-adj:${user.id}:${crypto.randomUUID()}`,
      reference_type: 'MANUAL_ADJUSTMENT',
      reference_id: String(body.reference_id || 'TREASURY-ADJ'),
      description_en: String(body.description_en || 'Manual US GAAP Treasury Adjustment').trim(),
      description_ar: String(body.description_ar || body.description_en || 'قيد تسوية محاسبي يدوي').trim(),
      actor_user_id: user.id,
      actor_name: user.full_name_en,
      actor_role: user.role,
      tenant_id: null,
      tenant_slug: null,
      lines: lines.map((ln) => ({
        account_code: ln.accountCode,
        debit_cents: ln.debitCents,
        credit_cents: ln.creditCents,
        memo: ln.memoEn,
      })),
    });
    if (!pgRes.ok) {
      return NextResponse.json({ detail: pgRes.detail }, { status: pgRes.status });
    }

    const entry = pgRes.data.journal_entry as PostedJournalEntry;
    store.journalEntries.unshift(entry);
    const trialBalance = buildTrialBalanceSnapshot();

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'SUPER_ADMIN',
      action: 'MANUAL_GAAP_JOURNAL_POSTED',
      targetType: 'JOURNAL_ENTRY',
      targetId: entry.entryNumber,
      summaryEn: `Posted balanced manual GAAP adjustment ${entry.entryNumber} (Debits = Credits = ${entry.totalDebitCents}¢).`,
      summaryAr: `تم ترحيل قيد تسوية محاسبي متوازن ${entry.entryNumber} (${entry.totalDebitCents} سنت).`,
      twoFactorVerified: true,
      clientIp,
    });

    return NextResponse.json({ journal_entry: entry, trialBalance }, { status: 201 });
  }

  if (subRoute === 'super/gateways') {
    const guard = requireSuperAdminAccess(req);
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    adminStore.gatewayConfig = {
      whatsappMetaCloudEnabled: Boolean(
        body.whatsappMetaCloudEnabled ?? adminStore.gatewayConfig.whatsappMetaCloudEnabled
      ),
      whatsappTwilioFallbackEnabled: Boolean(
        body.whatsappTwilioFallbackEnabled ?? adminStore.gatewayConfig.whatsappTwilioFallbackEnabled
      ),
      emailSmtpEnabled: Boolean(body.emailSmtpEnabled ?? adminStore.gatewayConfig.emailSmtpEnabled),
      inAppRealtimeEnabled: Boolean(
        body.inAppRealtimeEnabled ?? adminStore.gatewayConfig.inAppRealtimeEnabled
      ),
      enforce2faOnSuperAdminMutations: Boolean(
        body.enforce2faOnSuperAdminMutations ?? adminStore.gatewayConfig.enforce2faOnSuperAdminMutations
      ),
      enforce2faOnCarrierPayouts: Boolean(
        body.enforce2faOnCarrierPayouts ?? adminStore.gatewayConfig.enforce2faOnCarrierPayouts
      ),
      updatedAt: new Date().toISOString(),
    };

    appendAdminAuditLog({
      actorUserId: user.id,
      actorName: user.full_name_en,
      actorRole: user.role,
      scope: 'SUPER_ADMIN',
      action: 'GATEWAY_CONFIG_UPDATED',
      targetType: 'GATEWAY_CONFIG',
      targetId: 'comms-2fa-gateways',
      summaryEn: `Updated notification & WhatsApp gateway flags (Meta Cloud: ${adminStore.gatewayConfig.whatsappMetaCloudEnabled}, Twilio Fallback: ${adminStore.gatewayConfig.whatsappTwilioFallbackEnabled}).`,
      summaryAr: `تم تحديث إعدادات بوابات واتساب والإشعارات.`,
      twoFactorVerified: false,
      clientIp,
    });

    return NextResponse.json({ gatewayConfig: adminStore.gatewayConfig });
  }

  if (path[1] === 'super' && path[2] === 'tenants' && path[3] && path[4] === 'isolation') {
    const guard = requireSuperAdminAccess(req, {
      require2fa: true,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const { user, clientIp } = guard;
    const targetSlug = normalizeSlug(path[3]);
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === targetSlug);
    if (!tenant) {
      return NextResponse.json({ detail: 'Tenant not found.' }, { status: 404 });
    }

    const isolationModeRaw = String(body.isolation_mode || '').toUpperCase();
    const isolationMode =
      isolationModeRaw === 'ISOLATED_LOCAL_DB' ||
      isolationModeRaw === 'EXTERNAL_CUSTOM_SERVER_DB' ||
      isolationModeRaw === 'SHARED_FALLBACK'
        ? isolationModeRaw
        : undefined;
    const dbEngineRaw = String(body.db_engine || '').toLowerCase();
    const dbEngine = dbEngineRaw === 'postgresql' || dbEngineRaw === 'sqlite' ? dbEngineRaw : undefined;

    const homeConfigVal =
      body.home_config && typeof body.home_config === 'object'
        ? parseTenantHomeConfig(JSON.stringify(body.home_config))
        : undefined;
    const brandingVal =
      body.branding && typeof body.branding === 'object'
        ? (body.branding as Record<string, unknown>)
        : undefined;

    const pgRes = await pgUpdateTenantConfig(targetSlug, {
      subdomain:
        body.subdomain !== undefined ? (body.subdomain ? String(body.subdomain) : null) : undefined,
      custom_domain:
        body.custom_domain !== undefined
          ? body.custom_domain
            ? String(body.custom_domain)
            : null
          : undefined,
      isolation_mode: isolationMode,
      db_engine: dbEngine,
      external_dsn:
        typeof body.external_dsn === 'string' && body.external_dsn.trim()
          ? body.external_dsn.trim()
          : undefined,
      clear_external_dsn: Boolean(body.clear_external_dsn),
      home_config: homeConfigVal,
      branding: brandingVal,
    });

    if (pgRes.ok && pgRes.data) {
      await syncMockStoreFromPostgresAsync(store, true);
      const saved = pgRes.data.db_config;
      const dbRouting = {
        isolation_mode: saved.isolation_mode,
        db_engine: saved.db_engine,
        isolated_db_path: saved.isolated_db_path || undefined,
        external_dsn_configured: saved.external_dsn_configured,
        external_dsn_masked: saved.external_dsn_masked || undefined,
        last_health_status: saved.last_health_status,
        last_health_checked_at: saved.last_health_checked_at || undefined,
        last_health_latency_ms:
          typeof saved.last_health_latency_ms === 'number' ? saved.last_health_latency_ms : undefined,
        last_health_message: saved.last_health_message || undefined,
      };
      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug: targetSlug,
        scope: 'SUPER_ADMIN',
        action: 'TENANT_ISOLATION_UPDATED',
        targetType: 'TENANT',
        targetId: targetSlug,
        summaryEn: `Updated /${targetSlug} PostgreSQL isolation (${dbRouting.isolation_mode}/${dbRouting.db_engine}, subdomain: ${saved.subdomain}, customDomain: ${saved.custom_domain || 'none'}).`,
        summaryAr: `تم تحديث عزل قاعدة البيانات والنطاق للمؤسسة /${targetSlug} (${dbRouting.isolation_mode}).`,
        twoFactorVerified: true,
        clientIp,
      });
      return NextResponse.json({
        tenantSlug: targetSlug,
        subdomain: saved.subdomain,
        customDomain: saved.custom_domain,
        branding: pgRes.data.branding,
        homeConfig: parseTenantHomeConfig(saved.home_config_json),
        dbRouting,
      });
    }

    try {
      const saved = upsertTenantDbConfig({
        tenantSlug: targetSlug,
        tenantId: tenant.id,
        isolationMode,
        dbEngine,
        externalDsn:
          typeof body.external_dsn === 'string' && body.external_dsn.trim()
            ? body.external_dsn.trim()
            : undefined,
        clearExternalDsn: Boolean(body.clear_external_dsn),
        subdomain:
          body.subdomain !== undefined ? (body.subdomain ? String(body.subdomain) : null) : undefined,
        customDomain:
          body.custom_domain !== undefined
            ? body.custom_domain
              ? String(body.custom_domain)
              : null
            : undefined,
        homeConfig: homeConfigVal,
        bootstrapIfLocal: true,
      });

      const dbRouting = toPublicDbRouting(saved, targetSlug);
      const homeConfig = parseTenantHomeConfig(saved.home_config_json);
      tenant.subdomain = saved.subdomain || targetSlug;
      tenant.custom_domain = saved.custom_domain || undefined;
      tenant.home_config = homeConfig;
      tenant.db_routing = dbRouting;

      appendAdminAuditLog({
        actorUserId: user.id,
        actorName: user.full_name_en,
        actorRole: user.role,
        tenantSlug: targetSlug,
        scope: 'SUPER_ADMIN',
        action: 'TENANT_ISOLATION_UPDATED',
        targetType: 'TENANT',
        targetId: targetSlug,
        summaryEn: `Updated /${targetSlug} isolation (${dbRouting.isolation_mode}/${dbRouting.db_engine}, subdomain: ${tenant.subdomain}, customDomain: ${tenant.custom_domain || 'none'}).`,
        summaryAr: `تم تحديث عزل قاعدة البيانات والنطاق للمؤسسة /${targetSlug} (${dbRouting.isolation_mode}).`,
        twoFactorVerified: true,
        clientIp,
      });

      const diagnostics = getTenantIsolatedDbDiagnostics(targetSlug);
      return NextResponse.json({
        tenantSlug: targetSlug,
        subdomain: saved.subdomain,
        customDomain: saved.custom_domain,
        homeConfig,
        dbRouting,
        diagnostics,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update tenant isolation config.';
      const status =
        msg.includes('INVALID') || msg.includes('RESERVED') || msg.includes('ALREADY_ASSIGNED')
          ? 400
          : 500;
      return NextResponse.json({ detail: msg }, { status });
    }
  }

  if (path[1] === 'super' && path[2] === 'tenants' && path[3] && path[4] === 'db-health') {
    const guard = requireSuperAdminAccess(req);
    if (!guard.ok) return guard.response;
    const targetSlug = normalizeSlug(path[3]);
    const tenant = store.tenants.find((t) => normalizeSlug(t.slug) === targetSlug);
    if (!tenant) {
      return NextResponse.json({ detail: 'Tenant not found.' }, { status: 404 });
    }

    const modeRaw = String(body.isolation_mode || '').toUpperCase();
    const isolationMode =
      modeRaw === 'ISOLATED_LOCAL_DB' ||
      modeRaw === 'EXTERNAL_CUSTOM_SERVER_DB' ||
      modeRaw === 'SHARED_FALLBACK'
        ? modeRaw
        : undefined;

    const health = await testTenantDbConnectivity({
      tenantSlug: targetSlug,
      isolationMode,
      overrideExternalDsn:
        typeof body.external_dsn === 'string' && body.external_dsn.trim()
          ? body.external_dsn.trim()
          : undefined,
      bootstrapSchema: Boolean(body.bootstrap_schema),
      persistResult: !body.external_dsn,
    });
    const dbCfg = getTenantDbConfigBySlug(targetSlug);
    const diagnostics = getTenantIsolatedDbDiagnostics(targetSlug);
    return NextResponse.json({
      health,
      dbRouting: toPublicDbRouting(dbCfg, targetSlug),
      diagnostics,
    });
  }

  if (subRoute === 'super/cleanup-test-data') {
    const dryRun = body.dry_run !== false;
    const guard = requireSuperAdminAccess(req, {
      require2fa: !dryRun,
      actionVerificationToken: String(body.action_verification_token || ''),
    });
    if (!guard.ok) return guard.response;

    const result = await pgCleanupTestData(dryRun);
    if (!result.ok) {
      return NextResponse.json({ detail: result.detail || 'Cleanup failed.' }, { status: 500 });
    }
    if (!dryRun) {
      setMockDataPurgedFlag(true);
      await syncMockStoreFromPostgresAsync(store, true);
      appendAdminAuditLog({
        actorUserId: guard.user.id,
        actorName: guard.user.full_name_en,
        actorRole: guard.user.role,
        scope: 'SUPER_ADMIN',
        action: 'TEST_MOCK_DATA_PURGED',
        targetType: 'PLATFORM_DB',
        targetId: 'trucker_prod',
        summaryEn: 'Purged quarantined is_test_data records and disabled mockData fixtures while preserving real tenants.',
        summaryAr: 'تم حذف بيانات الاختبار والعينات التجريبية المعزولة مع الحفاظ الكامل على بيانات المؤسسات الحقيقية.',
        twoFactorVerified: true,
        clientIp: guard.clientIp,
      });
    }
    return NextResponse.json(result.data || {});
  }

  return NextResponse.json({ detail: 'Admin endpoint not found.' }, { status: 404 });
}

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getRequestUser } from './adminRbac';

export const WMS_UOM_CODES = [
  'EA',
  'PACK',
  'BOX',
  'CASE',
  'PALLET',
  'KG',
  'METRIC_TON',
  'CBM',
  'L',
] as const;

export type WmsUomCode = (typeof WMS_UOM_CODES)[number];

export type TrailerProfileCode =
  | 'SPRINTER_VAN'
  | 'BOX_TRUCK_26'
  | 'DRY_VAN_53'
  | 'FLATBED_12M'
  | 'REEFER_40FT';

export interface TrailerSpec {
  profile: TrailerProfileCode;
  name_en: string;
  name_ar: string;
  interior_cm: { length: number; width: number; height: number };
  interior_volume_cbm: number;
  max_payload_kg: number;
  max_payload_lbs: number;
}

export const TRAILER_SPECS: Record<TrailerProfileCode, TrailerSpec> = {
  SPRINTER_VAN: {
    profile: 'SPRINTER_VAN',
    name_en: 'Sprinter High-Roof Cargo Van',
    name_ar: 'فان سبرنتر سقف مرتفع',
    interior_cm: { length: 365, width: 175, height: 185 },
    interior_volume_cbm: 11.82,
    max_payload_kg: 1588,
    max_payload_lbs: 3500,
  },
  BOX_TRUCK_26: {
    profile: 'BOX_TRUCK_26',
    name_en: '26ft Commercial Box Truck',
    name_ar: 'شاحنة صندوق مغلق 26 قدم',
    interior_cm: { length: 792, width: 244, height: 244 },
    interior_volume_cbm: 47.15,
    max_payload_kg: 4536,
    max_payload_lbs: 10000,
  },
  DRY_VAN_53: {
    profile: 'DRY_VAN_53',
    name_en: '53ft Dry Van Semi-Trailer (DOT Legal)',
    name_ar: 'تريلا مغلقة 53 قدم (معيار DOT)',
    interior_cm: { length: 1615, width: 254, height: 274 },
    interior_volume_cbm: 112.4,
    max_payload_kg: 20412,
    max_payload_lbs: 45000,
  },
  FLATBED_12M: {
    profile: 'FLATBED_12M',
    name_en: '12m Heavy Flatbed Trailer (GCC/Yemen)',
    name_ar: 'سطحة ثقيلة 12 متر (اليمن والخليج)',
    interior_cm: { length: 1220, width: 244, height: 260 },
    interior_volume_cbm: 77.39,
    max_payload_kg: 28000,
    max_payload_lbs: 61729,
  },
  REEFER_40FT: {
    profile: 'REEFER_40FT',
    name_en: '40ft Chilled Reefer Trailer',
    name_ar: 'براد مبرد 40 قدم',
    interior_cm: { length: 1156, width: 229, height: 250 },
    interior_volume_cbm: 66.18,
    max_payload_kg: 24000,
    max_payload_lbs: 52911,
  },
};

export interface UomLadder {
  ea_per_pack: number;
  ea_per_box: number;
  boxes_per_case: number;
  cases_per_pallet: number;
  unit_weight_kg: number;
  unit_volume_cbm: number;
}

export interface WmsWarehouseRecord {
  id: string;
  code: string;
  hubCode: string;
  nameEn: string;
  nameAr: string;
  isColdStorage: boolean;
  zones: { id: string; zoneCode: string; binCode: string; zoneType: string; maxWeightKg: number }[];
}

export interface WmsSkuRecord {
  id: string;
  sku: string;
  barcodeEan13: string;
  nameEn: string;
  nameAr: string;
  warehouseCode: string;
  zoneCode: string;
  binCode: string;
  onHandEa: number;
  reservedEa: number;
  unitCostUsdCents: number;
  dimensionsCm: { length: number; width: number; height: number };
  ladder: UomLadder;
  updatedAt: string;
}

export interface WmsScanMoveEvent {
  id: string;
  actionType: 'INBOUND_RECEIVING' | 'OUTBOUND_PICKING';
  sku: string;
  warehouseCode: string;
  zoneCode: string;
  binCode: string;
  uom: WmsUomCode;
  quantity: number;
  baseEaDelta: number;
  lotNumber: string;
  recordedAt: string;
}

interface WmsStoreState {
  warehouses: WmsWarehouseRecord[];
  skus: WmsSkuRecord[];
  events: WmsScanMoveEvent[];
}

const g = globalThis as typeof globalThis & { __truckerWmsStore?: WmsStoreState };

function getWmsStore(): WmsStoreState {
  if (!g.__truckerWmsStore) {
    const now = new Date().toISOString();
    g.__truckerWmsStore = {
      warehouses: [
        {
          id: 'wh-ade-01',
          code: 'WH-ADE-01',
          hubCode: 'YE-ADE',
          nameEn: 'Aden Free Zone Bonded Hub',
          nameAr: 'مستودع المنطقة الحرة — عدن',
          isColdStorage: true,
          zones: [
            { id: 'zn-ade-a1', zoneCode: 'ZONE-COLD-A', binCode: 'BIN-A01-04', zoneType: 'COLD_CHAIN', maxWeightKg: 48000 },
            { id: 'zn-ade-b1', zoneCode: 'ZONE-DRY-B', binCode: 'BIN-B02-11', zoneType: 'RACKING', maxWeightKg: 65000 },
          ],
        },
        {
          id: 'wh-sah-01',
          code: 'WH-SAH-01',
          hubCode: 'YE-SAH',
          nameEn: 'Sana’a Industrial Distribution Hub',
          nameAr: 'مركز التوزيع الصناعي — صنعاء',
          isColdStorage: false,
          zones: [
            { id: 'zn-sah-a1', zoneCode: 'ZONE-BULK-A', binCode: 'BIN-S01-02', zoneType: 'FLOOR_BULK', maxWeightKg: 85000 },
          ],
        },
        {
          id: 'wh-ruh-01',
          code: 'WH-RUH-01',
          hubCode: 'SA-RUH',
          nameEn: 'Riyadh Al-Suli Logistics Park',
          nameAr: 'مجمع السلي اللوجستي — الرياض',
          isColdStorage: true,
          zones: [
            { id: 'zn-ruh-a1', zoneCode: 'ZONE-GCC-A', binCode: 'BIN-R03-08', zoneType: 'CROSS_DOCK', maxWeightKg: 120000 },
          ],
        },
      ],
      skus: [
        {
          id: 'sku-001',
          sku: 'SKU-GRN-50KG',
          barcodeEan13: '6291041500012',
          nameEn: 'Fortified Wheat Flour Bags (25kg Unit)',
          nameAr: 'دقيق القمح المدعم (وحدة 25 كجم)',
          warehouseCode: 'WH-ADE-01',
          zoneCode: 'ZONE-DRY-B',
          binCode: 'BIN-B02-11',
          onHandEa: 3840,
          reservedEa: 480,
          unitCostUsdCents: 1850,
          dimensionsCm: { length: 120, width: 100, height: 135 },
          ladder: {
            ea_per_pack: 2,
            ea_per_box: 4,
            boxes_per_case: 5,
            cases_per_pallet: 2,
            unit_weight_kg: 25,
            unit_volume_cbm: 0.04,
          },
          updatedAt: now,
        },
        {
          id: 'sku-002',
          sku: 'SKU-MED-CLD',
          barcodeEan13: '6291041500029',
          nameEn: 'Cold-Chain Medical IV Cartons (+2°C..+8°C)',
          nameAr: 'محاليل طبية مبردة (+2° إلى +8°م)',
          warehouseCode: 'WH-ADE-01',
          zoneCode: 'ZONE-COLD-A',
          binCode: 'BIN-A01-04',
          onHandEa: 9600,
          reservedEa: 1920,
          unitCostUsdCents: 420,
          dimensionsCm: { length: 120, width: 80, height: 110 },
          ladder: {
            ea_per_pack: 6,
            ea_per_box: 12,
            boxes_per_case: 4,
            cases_per_pallet: 40,
            unit_weight_kg: 0.5,
            unit_volume_cbm: 0.002,
          },
          updatedAt: now,
        },
        {
          id: 'sku-003',
          sku: 'SKU-SOL-PNL',
          barcodeEan13: '6291041500036',
          nameEn: '550W Monocrystalline Solar Panels',
          nameAr: 'ألواح طاقة شمسية أحادية البلورة 550 واط',
          warehouseCode: 'WH-SAH-01',
          zoneCode: 'ZONE-BULK-A',
          binCode: 'BIN-S01-02',
          onHandEa: 720,
          reservedEa: 120,
          unitCostUsdCents: 11500,
          dimensionsCm: { length: 228, width: 114, height: 135 },
          ladder: {
            ea_per_pack: 2,
            ea_per_box: 4,
            boxes_per_case: 5,
            cases_per_pallet: 2,
            unit_weight_kg: 28,
            unit_volume_cbm: 0.09,
          },
          updatedAt: now,
        },
        {
          id: 'sku-004',
          sku: 'SKU-OIL-DRM',
          barcodeEan13: '6291041500043',
          nameEn: 'Refined Cooking Oil Jerrycans (20L)',
          nameAr: 'زيت طعام مكرر (عبوة 20 لتر)',
          warehouseCode: 'WH-RUH-01',
          zoneCode: 'ZONE-GCC-A',
          binCode: 'BIN-R03-08',
          onHandEa: 1600,
          reservedEa: 320,
          unitCostUsdCents: 3100,
          dimensionsCm: { length: 120, width: 100, height: 125 },
          ladder: {
            ea_per_pack: 2,
            ea_per_box: 4,
            boxes_per_case: 4,
            cases_per_pallet: 4,
            unit_weight_kg: 18.5,
            unit_volume_cbm: 0.02,
          },
          updatedAt: now,
        },
      ],
      events: [],
    };
  }
  return g.__truckerWmsStore;
}

export function factorToEa(uom: WmsUomCode, ladder: UomLadder): number {
  switch (uom) {
    case 'EA':
      return 1;
    case 'PACK':
      return ladder.ea_per_pack;
    case 'BOX':
      return ladder.ea_per_box;
    case 'CASE':
      return ladder.ea_per_box * ladder.boxes_per_case;
    case 'PALLET':
      return ladder.ea_per_box * ladder.boxes_per_case * ladder.cases_per_pallet;
    case 'KG':
      return 1 / ladder.unit_weight_kg;
    case 'METRIC_TON':
      return 1000 / ladder.unit_weight_kg;
    case 'CBM':
      return 1 / ladder.unit_volume_cbm;
    case 'L':
      return 0.001 / ladder.unit_volume_cbm;
  }
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function convertUom(
  quantity: number,
  fromUom: WmsUomCode,
  toUom: WmsUomCode,
  ladder: UomLadder
) {
  const eaQty = quantity * factorToEa(fromUom, ladder);
  const converted = eaQty / factorToEa(toUom, ladder);
  const ladderMap: Record<string, number> = {};
  for (const code of WMS_UOM_CODES) {
    ladderMap[code] = round4(factorToEa(code, ladder));
  }
  return {
    input_quantity: quantity,
    from_uom: fromUom,
    to_uom: toUom,
    base_ea_quantity: round4(eaQty),
    converted_quantity: round4(converted),
    estimated_weight_kg: round4(eaQty * ladder.unit_weight_kg),
    estimated_volume_cbm: round4(eaQty * ladder.unit_volume_cbm),
    ladder: ladderMap,
  };
}

function parseUom(raw: unknown): WmsUomCode | null {
  const upper = String(raw || '').trim().toUpperCase();
  return (WMS_UOM_CODES as readonly string[]).includes(upper) ? (upper as WmsUomCode) : null;
}

export function plan3dTrailerLoad(params: {
  trailerProfile: TrailerProfileCode;
  items: {
    sku: string;
    label: string;
    quantity: number;
    length_cm: number;
    width_cm: number;
    height_cm: number;
    weight_kg: number;
    stackable?: boolean;
    allow_rotate_xy?: boolean;
  }[];
}) {
  const spec = TRAILER_SPECS[params.trailerProfile] || TRAILER_SPECS.DRY_VAN_53;
  const { length: L, width: W, height: H } = spec.interior_cm;

  const expanded: {
    unit_id: string;
    sku: string;
    label: string;
    length_cm: number;
    width_cm: number;
    height_cm: number;
    weight_kg: number;
    stackable: boolean;
    allow_rotate_xy: boolean;
  }[] = [];

  for (const item of params.items) {
    const qty = Math.max(1, Math.min(300, Math.round(item.quantity)));
    for (let i = 0; i < qty; i += 1) {
      expanded.push({
        unit_id: `${item.sku}#${i + 1}`,
        sku: item.sku,
        label: item.label,
        length_cm: Math.max(5, Math.min(1600, Math.round(item.length_cm))),
        width_cm: Math.max(5, Math.min(254, Math.round(item.width_cm))),
        height_cm: Math.max(5, Math.min(274, Math.round(item.height_cm))),
        weight_kg: Math.max(0.1, Number(item.weight_kg)),
        stackable: item.stackable !== false,
        allow_rotate_xy: item.allow_rotate_xy !== false,
      });
    }
  }

  expanded.sort((a, b) => {
    if (a.stackable !== b.stackable) return a.stackable ? -1 : 1;
    const areaDiff = b.length_cm * b.width_cm - a.length_cm * a.width_cm;
    if (areaDiff !== 0) return areaDiff;
    return b.weight_kg - a.weight_kg;
  });

  const placed: {
    unit_id: string;
    sku: string;
    label: string;
    x_cm: number;
    y_cm: number;
    z_cm: number;
    length_cm: number;
    width_cm: number;
    height_cm: number;
    weight_kg: number;
    rotated_xy: boolean;
  }[] = [];
  const overflow: { unit_id: string; sku: string; label: string; weight_kg: number; reason: string }[] = [];

  let cursorX = 0;
  let cursorY = 0;
  let cursorZ = 0;
  let rowDepthX = 0;
  let layerHeightZ = 0;
  let loadedWeightKg = 0;
  let loadedVolumeCm3 = 0;
  let weightedXMoment = 0;

  for (const unit of expanded) {
    if (loadedWeightKg + unit.weight_kg > spec.max_payload_kg) {
      overflow.push({
        unit_id: unit.unit_id,
        sku: unit.sku,
        label: unit.label,
        weight_kg: unit.weight_kg,
        reason: 'DOT_WEIGHT_LIMIT_EXCEEDED',
      });
      continue;
    }

    const orientations: [number, number, boolean][] = [[unit.length_cm, unit.width_cm, false]];
    if (unit.allow_rotate_xy && unit.length_cm !== unit.width_cm) {
      orientations.push([unit.width_cm, unit.length_cm, true]);
    }

    let fitted: [number, number, number, number, number, boolean] | null = null;
    for (const [candL, candW, rotated] of orientations) {
      if (candL > L || candW > W || unit.height_cm > H) continue;

      if (cursorY + candW <= W && cursorX + candL <= L && cursorZ + unit.height_cm <= H) {
        fitted = [cursorX, cursorY, cursorZ, candL, candW, rotated];
        cursorY += candW;
        rowDepthX = Math.max(rowDepthX, candL);
        layerHeightZ = Math.max(layerHeightZ, unit.height_cm);
        break;
      }

      const nextX = cursorX + rowDepthX;
      if (nextX + candL <= L && candW <= W && cursorZ + unit.height_cm <= H) {
        cursorX = nextX;
        cursorY = candW;
        rowDepthX = candL;
        layerHeightZ = Math.max(layerHeightZ, unit.height_cm);
        fitted = [cursorX, 0, cursorZ, candL, candW, rotated];
        break;
      }

      const nextZ = cursorZ + layerHeightZ;
      if (unit.stackable && layerHeightZ > 0 && nextZ + unit.height_cm <= H) {
        cursorX = 0;
        cursorY = candW;
        cursorZ = nextZ;
        rowDepthX = candL;
        layerHeightZ = unit.height_cm;
        fitted = [0, 0, cursorZ, candL, candW, rotated];
        break;
      }
    }

    if (!fitted) {
      overflow.push({
        unit_id: unit.unit_id,
        sku: unit.sku,
        label: unit.label,
        weight_kg: unit.weight_kg,
        reason: 'TRAILER_VOLUME_EXCEEDED',
      });
      continue;
    }

    const [px, py, pz, pl, pw, rotated] = fitted;
    loadedWeightKg += unit.weight_kg;
    loadedVolumeCm3 += pl * pw * unit.height_cm;
    weightedXMoment += (px + pl / 2) * unit.weight_kg;

    placed.push({
      unit_id: unit.unit_id,
      sku: unit.sku,
      label: unit.label,
      x_cm: px,
      y_cm: py,
      z_cm: pz,
      length_cm: pl,
      width_cm: pw,
      height_cm: unit.height_cm,
      weight_kg: unit.weight_kg,
      rotated_xy: rotated,
    });
  }

  const interiorCm3 = L * W * H;
  const volumeUtilPct = Math.round((loadedVolumeCm3 / interiorCm3) * 10000) / 100;
  const weightUtilPct = Math.round((loadedWeightKg / spec.max_payload_kg) * 10000) / 100;
  const cogXRatio = loadedWeightKg > 0 ? weightedXMoment / loadedWeightKg / L : 0.5;
  const rearAxlePct = Math.round(Math.min(Math.max(cogXRatio * 100, 0), 100) * 10) / 10;
  const frontAxlePct = Math.round((100 - rearAxlePct) * 10) / 10;
  const axleBalanceOk = frontAxlePct >= 35 && frontAxlePct <= 65;

  return {
    trailer: spec,
    summary: {
      total_requested_units: expanded.length,
      placed_units: placed.length,
      overflow_units: overflow.length,
      loaded_weight_kg: Math.round(loadedWeightKg * 100) / 100,
      remaining_payload_kg: Math.round((spec.max_payload_kg - loadedWeightKg) * 100) / 100,
      weight_utilization_pct: weightUtilPct,
      volume_utilization_pct: volumeUtilPct,
      dot_weight_compliant: loadedWeightKg <= spec.max_payload_kg,
      axle_balance_pct: {
        front_drive_axle: frontAxlePct,
        rear_tandem_axle: rearAxlePct,
      },
      axle_balance_ok: axleBalanceOk,
    },
    placements: placed,
    overflow,
  };
}

export async function handleWmsGet(req: NextRequest, path: string[]): Promise<NextResponse> {
  const user = getRequestUser(req);
  if (!user) {
    return NextResponse.json(
      { detail: 'Authentication required for WMS endpoints.' },
      { status: 401 }
    );
  }
  const sub = path.slice(1).join('/');
  const store = getWmsStore();

  if (sub === 'overview' || sub === '') {
    const totalOnHandEa = store.skus.reduce((s, k) => s + k.onHandEa, 0);
    const totalReservedEa = store.skus.reduce((s, k) => s + k.reservedEa, 0);
    const totalValuationUsdCents = store.skus.reduce(
      (s, k) => s + k.onHandEa * k.unitCostUsdCents,
      0
    );
    return NextResponse.json({
      warehouses: store.warehouses,
      skus: store.skus,
      events: store.events.slice(0, 20),
      uomCodes: WMS_UOM_CODES,
      trailers: Object.values(TRAILER_SPECS),
      summary: {
        warehousesCount: store.warehouses.length,
        skusCount: store.skus.length,
        totalOnHandEa,
        totalReservedEa,
        totalValuationUsdCents,
      },
    });
  }

  return NextResponse.json({ detail: `Unknown WMS GET route: /api/v2/${path.join('/')}` }, { status: 404 });
}

export async function handleWmsPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const sub = path.slice(1).join('/');
  const store = getWmsStore();

  if (sub === 'uom/convert') {
    const qty = Number(body.quantity);
    const fromUom = parseUom(body.from_uom ?? body.fromUom);
    const toUom = parseUom(body.to_uom ?? body.toUom);
    if (!Number.isFinite(qty) || qty <= 0 || !fromUom || !toUom) {
      return NextResponse.json(
        { detail: 'Positive quantity and valid from_uom/to_uom are required.' },
        { status: 400 }
      );
    }

    const rawLadder = (body.uom_ladder ?? body.uomLadder ?? {}) as Record<string, unknown>;
    const ladder: UomLadder = {
      ea_per_pack: Math.max(0.01, Number(rawLadder.ea_per_pack ?? 6) || 6),
      ea_per_box: Math.max(0.01, Number(rawLadder.ea_per_box ?? 12) || 12),
      boxes_per_case: Math.max(0.01, Number(rawLadder.boxes_per_case ?? 4) || 4),
      cases_per_pallet: Math.max(0.01, Number(rawLadder.cases_per_pallet ?? 40) || 40),
      unit_weight_kg: Math.max(0.001, Number(rawLadder.unit_weight_kg ?? 0.5) || 0.5),
      unit_volume_cbm: Math.max(0.0001, Number(rawLadder.unit_volume_cbm ?? 0.002) || 0.002),
    };

    return NextResponse.json(convertUom(qty, fromUom, toUom, ladder));
  }

  if (sub === 'inventory/move') {
    const user = getRequestUser(req);
    if (!user) {
      return NextResponse.json(
        { detail: 'Authentication required for WMS inventory mutations.' },
        { status: 401 }
      );
    }
    const skuCode = String(body.sku || '').trim().toUpperCase();
    const actionRaw = String(body.actionType || body.action_type || 'INBOUND_RECEIVING').toUpperCase();
    const actionType: 'INBOUND_RECEIVING' | 'OUTBOUND_PICKING' =
      actionRaw === 'OUTBOUND_PICKING' ? 'OUTBOUND_PICKING' : 'INBOUND_RECEIVING';
    const uom = parseUom(body.uom || 'CASE');
    const qty = Number(body.quantity || 0);
    if (!skuCode || !uom || !Number.isFinite(qty) || qty <= 0) {
      return NextResponse.json({ detail: 'Valid sku, uom, and positive quantity are required.' }, { status: 400 });
    }

    const skuItem = store.skus.find((s) => s.sku === skuCode);
    if (!skuItem) {
      return NextResponse.json({ detail: `SKU ${skuCode} not found.` }, { status: 404 });
    }

    const eaDelta = Math.round(qty * factorToEa(uom, skuItem.ladder));
    if (actionType === 'OUTBOUND_PICKING' && skuItem.onHandEa - eaDelta < 0) {
      return NextResponse.json(
        { detail: `Insufficient stock for ${skuCode}: available ${skuItem.onHandEa} EA, requested ${eaDelta} EA.` },
        { status: 409 }
      );
    }

    skuItem.onHandEa =
      actionType === 'INBOUND_RECEIVING' ? skuItem.onHandEa + eaDelta : skuItem.onHandEa - eaDelta;
    skuItem.updatedAt = new Date().toISOString();

    const evt: WmsScanMoveEvent = {
      id: `scan-${crypto.randomUUID().slice(0, 8)}`,
      actionType,
      sku: skuItem.sku,
      warehouseCode: String(body.warehouseCode || skuItem.warehouseCode),
      zoneCode: String(body.zoneCode || skuItem.zoneCode),
      binCode: String(body.binCode || skuItem.binCode),
      uom,
      quantity: qty,
      baseEaDelta: actionType === 'INBOUND_RECEIVING' ? eaDelta : -eaDelta,
      lotNumber: String(body.lotNumber || 'LOT-2026-A').slice(0, 40),
      recordedAt: skuItem.updatedAt,
    };
    store.events.unshift(evt);

    return NextResponse.json({
      ok: true,
      event: evt,
      sku: skuItem,
    });
  }

  if (sub === 'load-builder/plan') {
    const user = getRequestUser(req);
    if (!user) {
      return NextResponse.json(
        { detail: 'Authentication required for WMS load-builder endpoints.' },
        { status: 401 }
      );
    }
    const profileRaw = String(body.trailer_profile ?? body.trailerProfile ?? 'DRY_VAN_53').toUpperCase();
    const profile: TrailerProfileCode =
      profileRaw in TRAILER_SPECS ? (profileRaw as TrailerProfileCode) : 'DRY_VAN_53';
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (rawItems.length === 0) {
      return NextResponse.json({ detail: 'At least one cargo item is required.' }, { status: 400 });
    }

    const items = rawItems
      .filter((i): i is Record<string, unknown> => Boolean(i && typeof i === 'object'))
      .map((i, idx) => ({
        sku: String(i.sku || `SKU-${idx + 1}`).slice(0, 64),
        label: String(i.label || 'Cargo Unit').slice(0, 120),
        quantity: Number(i.quantity || 1),
        length_cm: Number(i.length_cm ?? i.lengthCm ?? 120),
        width_cm: Number(i.width_cm ?? i.widthCm ?? 100),
        height_cm: Number(i.height_cm ?? i.heightCm ?? 120),
        weight_kg: Number(i.weight_kg ?? i.weightKg ?? 450),
        stackable: i.stackable !== false,
        allow_rotate_xy: i.allow_rotate_xy !== false,
      }));

    return NextResponse.json(plan3dTrailerLoad({ trailerProfile: profile, items }));
  }

  return NextResponse.json({ detail: `Unknown WMS POST route: /api/v2/${path.join('/')}` }, { status: 404 });
}

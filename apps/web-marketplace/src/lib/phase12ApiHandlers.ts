import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import * as XLSX from 'xlsx';
import {
  TENANT_CAPABILITY_MATRIX,
  getTenantCapabilityProfile,
  normalizeCanonicalTenantType,
  searchGlobalPortsLocal,
  type CargoManifestLine,
  type FreightManifestHeader,
  type GlobalPortMode,
  type PricingLineCategory,
  type PricingRateLine,
  type TenderDocumentAuditItem,
} from '@trucker-os/shared-contracts';
import { resolveSessionUserId } from './authSecurity';
import { getStore, type StoredUser } from './mockStore';
import { isPlatformAdminUser } from './portalVisibility';

const SESSION_COOKIE_NAME = 'trucker_sid';

interface Phase12DocStore {
  documentsByTenderId: Record<string, TenderDocumentAuditItem[]>;
}

const g = globalThis as unknown as { __truckerPhase12Docs?: Phase12DocStore };
function getPhase12DocStore(): Phase12DocStore {
  if (!g.__truckerPhase12Docs) {
    g.__truckerPhase12Docs = { documentsByTenderId: {} };
  }
  return g.__truckerPhase12Docs;
}

function getAuthenticatedUser(req: NextRequest): StoredUser | null {
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : req.cookies.get(SESSION_COOKIE_NAME)?.value || null;
  const userId = resolveSessionUserId(token);
  if (!userId) return null;
  return getStore().users.find((u) => u.id === userId) || null;
}

function normHeader(s: unknown): string {
  return String(s ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function toNum(v: unknown, fallback = 0): number {
  const clean = String(v ?? '')
    .trim()
    .replace(/[,$€]/g, '')
    .replace(/USD/gi, '')
    .trim();
  if (!clean) return fallback;
  const n = Number(clean);
  return Number.isFinite(n) ? n : fallback;
}

function toUsdCents(v: unknown): number {
  let clean = String(v ?? '')
    .trim()
    .replace(/[,$€]/g, '')
    .replace(/USD/gi, '')
    .trim();
  if (!clean) return 0;
  let neg = false;
  if (clean.startsWith('(') && clean.endsWith(')')) {
    neg = true;
    clean = clean.slice(1, -1).trim();
  }
  const n = Number(clean);
  if (!Number.isFinite(n)) return 0;
  const cents = Math.round(n * 100);
  return neg ? -Math.abs(cents) : cents;
}

function classifyPricingCategory(desc: string, explicit = '', sheetName = ''): PricingLineCategory {
  const e = explicit.trim().toUpperCase();
  const valid: PricingLineCategory[] = [
    'FREIGHT',
    'ORIGIN_CLEARANCE',
    'EXEMPTION_FEE',
    'RELEASE_ORDER',
    'BORDER_CLEARANCE',
    'INLAND_CLEARANCE',
    'AUTHORITY_FEE',
    'DISCOUNT',
  ];
  if ((valid as string[]).includes(e)) return e as PricingLineCategory;
  const hay = `${desc} ${sheetName}`.toLowerCase();
  if (hay.includes('discount') || hay.includes('rebate') || hay.includes('خصم')) return 'DISCOUNT';
  if (hay.includes('scamcha') || hay.includes('authority') || hay.includes('regulatory')) return 'AUTHORITY_FEE';
  if (hay.includes('exemption') || hay.includes('إعفاء')) return 'EXEMPTION_FEE';
  if (hay.includes('release order') || hay.includes('provisional') || hay.includes('إفراج')) return 'RELEASE_ORDER';
  if (hay.includes('afar') || hay.includes('dhamar') || hay.includes('inland') || hay.includes('عفار')) return 'INLAND_CLEARANCE';
  if (hay.includes('shahen') || hay.includes('shahn') || hay.includes('wadeeah') || hay.includes('border') || hay.includes('شحن')) return 'BORDER_CLEARANCE';
  if (hay.includes('origin') && hay.includes('clearance')) return 'ORIGIN_CLEARANCE';
  if (hay.includes('clearance') || hay.includes('custom')) return 'BORDER_CLEARANCE';
  return 'FREIGHT';
}

function inferLocation(desc: string, explicit = ''): string | undefined {
  if (explicit.trim()) return explicit.trim();
  const low = desc.toLowerCase();
  const map: [string, string][] = [
    ['afar', 'Afar/Dhamar'],
    ['dhamar', 'Afar/Dhamar'],
    ['shahen', 'Shahen'],
    ['shahn', 'Shahen'],
    ['wadeeah', 'Al Wadeeah'],
    ['salalah', 'Salalah'],
    ['aden', 'Aden'],
    ['sana', "Sana'a"],
    ['hodeidah', 'Hodeidah'],
  ];
  for (const [k, label] of map) {
    if (low.includes(k)) return label;
  }
  return undefined;
}

function evaluateSledQuarantine(
  sledStr: string | undefined,
  tempExcursion: boolean,
  explicitHold: boolean
): { quarantine_flag: boolean; quarantine_reason: string | null } {
  if (tempExcursion) return { quarantine_flag: true, quarantine_reason: 'TEMP_EXCURSION' };
  if (explicitHold) return { quarantine_flag: true, quarantine_reason: 'MANUAL_HOLD' };
  if (!sledStr) return { quarantine_flag: false, quarantine_reason: null };
  const ts = Date.parse(sledStr);
  if (Number.isNaN(ts)) return { quarantine_flag: false, quarantine_reason: null };
  const daysLeft = (ts - Date.now()) / 86_400_000;
  if (daysLeft <= 0) return { quarantine_flag: true, quarantine_reason: 'EXPIRED_SLED' };
  if (daysLeft <= 90) return { quarantine_flag: true, quarantine_reason: 'NEAR_EXPIRY_SLED' };
  return { quarantine_flag: false, quarantine_reason: null };
}

export function parseFreightManifestBuffer(buf: Buffer): {
  header: FreightManifestHeader;
  cargo_lines: CargoManifestLine[];
  warnings: string[];
  summary: {
    source_sheet: string;
    line_count: number;
    total_pallets: number;
    total_cartons: number;
    total_cbm: number;
    indicative_feus_at_49_2: number;
    total_weight_kg: number;
    total_value_usd_cents: number;
    quarantined_count: number;
  };
} {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const preferred = ['FM-Sheet', 'FM_Sheet', 'UNICEF', 'STOCK', 'Sheet1'];
  const ordered = [...wb.SheetNames].sort((a, b) => {
    const ia = preferred.indexOf(a);
    const ib = preferred.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const header: FreightManifestHeader = {
    ref_no: '',
    sll_ref: '',
    modality: 'ROAD',
    origin_warehouse: '',
    destination_warehouse: '',
    shipper: '',
    consignee: '',
    clearing_agent: '',
    final_dest_contacts: '',
  };
  const cargoLines: CargoManifestLine[] = [];
  const warnings: string[] = [];
  let sourceSheet = ordered[0] || 'Sheet1';

  const aliases: Record<string, string[]> = {
    bl_or_awb: ['bl_awb', 'bl_or_awb', 'bl', 'awb', 'bl_no', 'awb_no', 'bill_of_lading'],
    shipment_no: ['shipment_no', 'shipment', 'shpt_no'],
    batch_no: ['batch_no', 'batch', 'lot_no', 'lot'],
    vendor_batch: ['vendor_batch', 'v_batch'],
    gen_batch: ['gen_batch'],
    sales_doc: ['sales_doc', 'sales_order'],
    po_number: ['po_number', 'po', 'po_no', 'purchase_order'],
    delivery_no: ['delivery_no', 'delivery', 'dn_no'],
    material_sku: ['material_sku', 'material', 'sku', 'item_code', 'material_code'],
    material_description: ['material_description', 'description', 'material_desc', 'commodity'],
    uom: ['uom', 'unit', 'bun'],
    qty: ['qty', 'quantity', 'total_qty'],
    pallets: ['pallets', 'pallet', 'plt'],
    cartons: ['cartons', 'ctn', 'ctns', 'boxes'],
    cbm: ['cbm', 'volume_cbm', 'vol_cbm', 'volume'],
    gross_weight_kg: ['gross_weight_kg', 'gross_weight', 'weight_kg', 'weight'],
    value_usd: ['value_usd', 'usd_value', 'total_value_usd', 'amount_usd', 'value'],
    value_eur: ['value_eur', 'eur_value'],
    mfg_date: ['mfg_date', 'mfg'],
    sled_expiry_date: ['sled_expiry_date', 'sled', 'sled_bbd', 'bbd', 'expiry_date'],
    gr_date: ['gr_date'],
    warehouse: ['warehouse', 'wh'],
    zone: ['zone', 'wh_zone'],
    bin: ['bin', 'wh_bin'],
    temp_excursion: ['temp_excursion', 'temperature_excursion', 'cold_chain_breach', 'excursion'],
    quarantine: ['quarantine', 'quarantine_flag', 'hold', 'qc_hold'],
  };

  for (const sname of ordered) {
    const ws = wb.Sheets[sname];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false });
    let headerIdx = -1;
    let colMap: Record<string, number> = {};

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      const found: Record<string, number> = {};
      for (let c = 0; c < row.length; c++) {
        const nh = normHeader(row[c]);
        for (const [field, list] of Object.entries(aliases)) {
          if (found[field] === undefined && (list.includes(nh) || list.some((a) => a.length >= 4 && nh.includes(a)))) {
            found[field] = c;
          }
        }
      }
      if (Object.keys(found).length >= 3 && (found.material_sku !== undefined || found.material_description !== undefined)) {
        headerIdx = r;
        colMap = found;
        sourceSheet = sname;
        if (r > 0) warnings.push(`Tolerated ${r} pre-header banner row(s) on sheet '${sname}'.`);
        break;
      }
      for (let c = 0; c < row.length - 1; c++) {
        const k = normHeader(row[c]);
        const v = String(row[c + 1] ?? '').trim();
        if (!v) continue;
        if (['ref_no', 'reference', 'fm_ref'].includes(k) && !header.ref_no) header.ref_no = v;
        if (['sll_ref', 'salalah_ref'].includes(k) && !header.sll_ref) header.sll_ref = v;
        if (['modality', 'mode'].includes(k)) header.modality = v.toUpperCase();
        if (['origin_warehouse', 'origin'].includes(k) && !header.origin_warehouse) header.origin_warehouse = v;
        if (['destination_warehouse', 'destination'].includes(k) && !header.destination_warehouse) header.destination_warehouse = v;
        if (['shipper', 'donor'].includes(k) && !header.shipper) header.shipper = v;
        if (['consignee', 'receiver'].includes(k) && !header.consignee) header.consignee = v;
        if (['clearing_agent', 'broker'].includes(k) && !header.clearing_agent) header.clearing_agent = v;
      }
    }

    if (headerIdx === -1) continue;
    let lineNo = 0;
    for (const row of rows.slice(headerIdx + 1)) {
      if (!row) continue;
      const val = (f: string) => (colMap[f] !== undefined ? String(row[colMap[f]] ?? '').trim() : '');
      const sku = val('material_sku');
      const desc = val('material_description');
      if (!sku && !desc) continue;
      if (['total', 'grand total', 'subtotal'].includes(sku.toLowerCase()) || ['total', 'grand total'].includes(desc.toLowerCase())) continue;
      lineNo += 1;
      const sledDate = val('sled_expiry_date') || undefined;
      const tempExc = ['1', 'true', 'yes', 'y', 'breach'].includes(val('temp_excursion').toLowerCase());
      const explicitHold = ['1', 'true', 'yes', 'y', 'hold', 'quarantine'].includes(val('quarantine').toLowerCase());
      const qEval = evaluateSledQuarantine(sledDate, tempExc, explicitHold);
      cargoLines.push({
        line_no: lineNo,
        bl_or_awb: val('bl_or_awb') || undefined,
        shipment_no: val('shipment_no') || undefined,
        batch_no: val('batch_no') || undefined,
        vendor_batch: val('vendor_batch') || undefined,
        gen_batch: val('gen_batch') || undefined,
        sales_doc: val('sales_doc') || undefined,
        po_number: val('po_number') || undefined,
        delivery_no: val('delivery_no') || undefined,
        material_sku: sku || `SKU-${String(lineNo).padStart(3, '0')}`,
        material_description: desc || sku,
        uom: (val('uom') || 'CARTON').toUpperCase(),
        qty: toNum(val('qty'), 1),
        pallets: toNum(val('pallets'), 0),
        cartons: toNum(val('cartons'), 0),
        cbm: Math.round(toNum(val('cbm'), 0) * 1000) / 1000,
        gross_weight_kg: Math.round(toNum(val('gross_weight_kg'), 0) * 100) / 100,
        value_usd_cents: toUsdCents(val('value_usd')),
        value_eur_cents: toUsdCents(val('value_eur')),
        mfg_date: val('mfg_date') || undefined,
        sled_expiry_date: sledDate,
        gr_date: val('gr_date') || undefined,
        warehouse: val('warehouse') || header.origin_warehouse || undefined,
        zone: val('zone') || undefined,
        bin: val('bin') || undefined,
        quarantine_flag: qEval.quarantine_flag,
        quarantine_reason: qEval.quarantine_reason,
        temp_excursion_flag: tempExc,
      });
    }
    if (cargoLines.length > 0) break;
  }

  const totalCbm = Math.round(cargoLines.reduce((s, l) => s + l.cbm, 0) * 1000) / 1000;
  return {
    header,
    cargo_lines: cargoLines,
    warnings,
    summary: {
      source_sheet: sourceSheet,
      line_count: cargoLines.length,
      total_pallets: Math.round(cargoLines.reduce((s, l) => s + l.pallets, 0) * 100) / 100,
      total_cartons: Math.round(cargoLines.reduce((s, l) => s + l.cartons, 0) * 100) / 100,
      total_cbm: totalCbm,
      indicative_feus_at_49_2: totalCbm > 0 ? Math.round((totalCbm / 49.2) * 100) / 100 : 0,
      total_weight_kg: Math.round(cargoLines.reduce((s, l) => s + l.gross_weight_kg, 0) * 100) / 100,
      total_value_usd_cents: cargoLines.reduce((s, l) => s + l.value_usd_cents, 0),
      quarantined_count: cargoLines.filter((l) => l.quarantine_flag).length,
    },
  };
}

export function parseRateCardBuffer(buf: Buffer): {
  sheets_parsed: string[];
  pricing_lines: PricingRateLine[];
  summary: {
    line_count: number;
    gross_usd_cents: number;
    discount_usd_cents: number;
    net_total_usd_cents: number;
    escrow_1010_segregated: true;
  };
} {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const pricingLines: PricingRateLine[] = [];
  const sheetsParsed: string[] = [];
  let lineNo = 0;

  const aliases: Record<string, string[]> = {
    description: ['description', 'service', 'item', 'charge', 'particulars', 'line_item', 'scope'],
    category: ['category', 'charge_type', 'type', 'cost_type'],
    location: ['location', 'corridor', 'checkpoint', 'port', 'route', 'hub'],
    equipment_type: ['equipment_type', 'equipment', 'truck_type', 'container', 'unit_type'],
    rate_usd: ['rate_usd', 'unit_rate', 'rate', 'price_usd', 'unit_price', 'price'],
    quantity: ['quantity', 'qty', 'units', 'count'],
    total_usd: ['total_usd', 'total', 'amount_usd', 'amount', 'subtotal'],
  };

  for (const sname of wb.SheetNames) {
    const ws = wb.Sheets[sname];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false });
    let headerIdx = -1;
    let colMap: Record<string, number> = {};

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      const found: Record<string, number> = {};
      for (let c = 0; c < row.length; c++) {
        const nh = normHeader(row[c]);
        for (const [field, list] of Object.entries(aliases)) {
          if (found[field] === undefined && (list.includes(nh) || list.some((a) => a.length >= 4 && nh.includes(a)))) {
            found[field] = c;
          }
        }
      }
      if (found.description !== undefined && (found.rate_usd !== undefined || found.total_usd !== undefined)) {
        headerIdx = r;
        colMap = found;
        break;
      }
    }
    if (headerIdx === -1) continue;
    sheetsParsed.push(sname);

    for (const row of rows.slice(headerIdx + 1)) {
      if (!row) continue;
      const val = (f: string) => (colMap[f] !== undefined ? String(row[colMap[f]] ?? '').trim() : '');
      const desc = val('description');
      if (!desc || ['total', 'grand total', 'net total', 'subtotal'].includes(desc.toLowerCase())) continue;

      let rateCents = toUsdCents(val('rate_usd'));
      const qty = Math.max(0.001, toNum(val('quantity'), 1));
      let totalCents = toUsdCents(val('total_usd'));
      if (totalCents === 0 && rateCents !== 0) totalCents = Math.round(rateCents * qty);
      if (rateCents === 0 && totalCents !== 0) rateCents = Math.round(totalCents / qty);
      if (rateCents === 0 && totalCents === 0) continue;

      const cat = classifyPricingCategory(desc, val('category'), sname);
      if (cat === 'DISCOUNT' && totalCents > 0) {
        totalCents = -Math.abs(totalCents);
        rateCents = -Math.abs(rateCents);
      }

      lineNo += 1;
      pricingLines.push({
        line_no: lineNo,
        description: desc,
        category: cat,
        location: inferLocation(desc, val('location')),
        equipment_type: val('equipment_type') || undefined,
        rate_usd_cents: rateCents,
        quantity: Math.round(qty * 1000) / 1000,
        total_usd_cents: totalCents,
      });
    }
  }

  const gross = pricingLines
    .filter((l) => l.category !== 'DISCOUNT' && l.total_usd_cents > 0)
    .reduce((s, l) => s + l.total_usd_cents, 0);
  const discount = pricingLines
    .filter((l) => l.category === 'DISCOUNT' || l.total_usd_cents < 0)
    .reduce((s, l) => s + Math.abs(l.total_usd_cents), 0);

  return {
    sheets_parsed: sheetsParsed,
    pricing_lines: pricingLines,
    summary: {
      line_count: pricingLines.length,
      gross_usd_cents: gross,
      discount_usd_cents: discount,
      net_total_usd_cents: Math.max(0, gross - discount),
      escrow_1010_segregated: true,
    },
  };
}

export async function handlePhase12Get(req: NextRequest, path: string[]): Promise<NextResponse> {
  const user = getAuthenticatedUser(req);
  if (!user) return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });

  // GET /api/v2/phase12/taxonomy
  if (path[1] === 'taxonomy') {
    const rawType = req.nextUrl.searchParams.get('tenant_type');
    if (rawType) {
      const canonical = normalizeCanonicalTenantType(rawType);
      return NextResponse.json({
        canonical_type: canonical,
        profile: TENANT_CAPABILITY_MATRIX[canonical],
      });
    }
    const profiles = Object.values(TENANT_CAPABILITY_MATRIX);
    return NextResponse.json({ count: profiles.length, profiles });
  }

  // GET /api/v2/phase12/ports?q=&mode=&country=&limit=
  if (path[1] === 'ports') {
    const q = req.nextUrl.searchParams.get('q') || '';
    const mode = (req.nextUrl.searchParams.get('mode') || 'ALL').toUpperCase() as GlobalPortMode | 'ALL';
    const country = req.nextUrl.searchParams.get('country') || 'ALL';
    const limit = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get('limit') || 50)));
    const ports = searchGlobalPortsLocal(q, { mode, country, limit });
    return NextResponse.json({ ports, count: ports.length });
  }

  // GET /api/v2/phase12/tenders/:tenderId/documents
  if (path[1] === 'tenders' && path[2] && path[3] === 'documents') {
    const tenderId = path[2];
    const tender = getStore().tenders.find((td) => td.id === tenderId);
    if (tender && !isPlatformAdminUser(user)) {
      const canonical = normalizeCanonicalTenantType(user.tenant_type, user.role);
      const isOwn =
        Boolean(tender.tenant_slug) &&
        tender.tenant_slug.toLowerCase() === String(user.tenant_slug || '').toLowerCase();
      if (!isOwn) {
        if (canonical === 'UN_NGO_HUMANITARIAN' && tender.issuer_type !== 'UN_NGO') {
          return NextResponse.json(
            { detail: 'Forbidden: UN_NGO_HUMANITARIAN tenant cannot read commercial tender documents.' },
            { status: 403 }
          );
        }
        if (
          (canonical === 'SHIPPER_COMMERCIAL' || canonical === 'WAREHOUSE_OPERATOR') &&
          tender.issuer_type === 'UN_NGO'
        ) {
          return NextResponse.json(
            { detail: 'Forbidden: Commercial/warehouse tenant cannot read UN_NGO tender documents.' },
            { status: 403 }
          );
        }
      }
    }
    const docs = getPhase12DocStore().documentsByTenderId[tenderId] || [];
    return NextResponse.json({ documents: docs, count: docs.length });
  }

  return NextResponse.json({ detail: 'Phase 12 endpoint not found.' }, { status: 404 });
}

export async function handlePhase12MultipartPost(
  req: NextRequest,
  path: string[]
): Promise<NextResponse | null> {
  if (path[0] !== 'phase12' || path[1] !== 'import') return null;
  if (path[2] !== 'freight-manifest' && path[2] !== 'rate-card') return null;

  const user = getAuthenticatedUser(req);
  if (!user) return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });

  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('multipart/form-data')) return null;

  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ detail: 'Missing .xlsx file upload.' }, { status: 400 });
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');

    if (path[2] === 'freight-manifest') {
      const parsed = parseFreightManifestBuffer(buf);
      return NextResponse.json({
        file_name: file.name,
        file_size_bytes: buf.length,
        sha256_digest: sha256,
        ...parsed,
      });
    }
    const parsed = parseRateCardBuffer(buf);
    return NextResponse.json({
      file_name: file.name,
      file_size_bytes: buf.length,
      sha256_digest: sha256,
      ...parsed,
    });
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : 'Failed to parse .xlsx workbook.' },
      { status: 422 }
    );
  }
}

export async function handlePhase12JsonPost(
  req: NextRequest,
  path: string[],
  body: Record<string, unknown>
): Promise<NextResponse> {
  const user = getAuthenticatedUser(req);
  if (!user) return NextResponse.json({ detail: 'Authentication required.' }, { status: 401 });

  // POST /api/v2/phase12/import/freight-manifest-b64 or rate-card-b64
  if (path[1] === 'import' && (path[2] === 'freight-manifest-b64' || path[2] === 'rate-card-b64')) {
    try {
      const buf = Buffer.from(String(body.content_base64 || ''), 'base64');
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      const parsed =
        path[2] === 'freight-manifest-b64'
          ? parseFreightManifestBuffer(buf)
          : parseRateCardBuffer(buf);
      return NextResponse.json({
        file_name: String(body.file_name || 'upload.xlsx'),
        file_size_bytes: buf.length,
        sha256_digest: sha256,
        ...parsed,
      });
    } catch (err) {
      return NextResponse.json(
        { detail: err instanceof Error ? err.message : 'Failed to parse base64 .xlsx workbook.' },
        { status: 422 }
      );
    }
  }

  // POST /api/v2/phase12/tenders/:tenderId/documents
  if (path[1] === 'tenders' && path[2] && path[3] === 'documents' && !path[4]) {
    const tenderId = path[2];
    const isAdmin = isPlatformAdminUser(user);
    const capability = getTenantCapabilityProfile(user.tenant_type, user.role);
    if (!isAdmin && !capability.canPublishTenders) {
      return NextResponse.json(
        {
          detail: `Forbidden: Tenant type ${capability.canonicalType} cannot publish tender solicitation documents.`,
        },
        { status: 403 }
      );
    }
    const tender = getStore().tenders.find((td) => td.id === tenderId);
    if (tender && !isAdmin) {
      const isOwn =
        Boolean(tender.tenant_slug) &&
        tender.tenant_slug.toLowerCase() === String(user.tenant_slug || '').toLowerCase();
      if (!isOwn) {
        return NextResponse.json(
          { detail: 'Forbidden: Cross-tenant tender document publishing is blocked.' },
          { status: 403 }
        );
      }
      if (capability.canonicalType === 'UN_NGO_HUMANITARIAN' && tender.issuer_type !== 'UN_NGO') {
        return NextResponse.json(
          { detail: 'Forbidden: UN_NGO_HUMANITARIAN tenant cannot publish documents on commercial tenders.' },
          { status: 403 }
        );
      }
      if (capability.canonicalType === 'SHIPPER_COMMERCIAL' && tender.issuer_type === 'UN_NGO') {
        return NextResponse.json(
          { detail: 'Forbidden: SHIPPER_COMMERCIAL tenant cannot publish documents on UN_NGO tenders.' },
          { status: 403 }
        );
      }
    }
    const docType = String(body.doc_type || 'RFP_ITB_PACK').toUpperCase();
    const title = String(body.title || '').trim();
    const fileUrl = String(body.file_url || '').trim();
    const fileSizeBytes = Math.max(0, Number(body.file_size_bytes || 0));
    if (!title || !fileUrl) {
      return NextResponse.json({ detail: 'Document title and file_url are required.' }, { status: 422 });
    }
    const store = getPhase12DocStore();
    const list = (store.documentsByTenderId[tenderId] ||= []);
    const maxVer = list
      .filter((d) => d.doc_type === docType)
      .reduce((m, d) => Math.max(m, d.version_no), 0);
    const versionNo = maxVer + 1;
    const sha256 =
      String(body.sha256_digest || '').trim() ||
      crypto
        .createHash('sha256')
        .update(`${tenderId}:${docType}:${versionNo}:${fileUrl}:${fileSizeBytes}`)
        .digest('hex');

    const item: TenderDocumentAuditItem = {
      id: crypto.randomUUID(),
      tender_id: tenderId,
      doc_type: docType,
      title,
      file_url: fileUrl,
      file_size_bytes: fileSizeBytes,
      sha256_digest: sha256,
      version_no: versionNo,
      is_public_to_bidders: body.is_public_to_bidders !== false,
      published_at: new Date().toISOString(),
      download_count: 0,
      coto_ref: body.coto_ref ? String(body.coto_ref).trim().toUpperCase() : null,
      po_ref: body.po_ref ? String(body.po_ref).trim().toUpperCase() : null,
      so_ref: body.so_ref ? String(body.so_ref).trim().toUpperCase() : null,
      bl_or_awb_ref: body.bl_or_awb_ref ? String(body.bl_or_awb_ref).trim().toUpperCase() : null,
      envelope_type: String(body.envelope_type || 'PUBLIC_PACK').toUpperCase(),
      recent_downloads: [],
    };
    list.push(item);
    return NextResponse.json({ document: item }, { status: 201 });
  }

  // POST /api/v2/phase12/tenders/:tenderId/documents/:docId/download
  if (path[1] === 'tenders' && path[2] && path[3] === 'documents' && path[4] && path[5] === 'download') {
    const tenderId = path[2];
    const docId = path[4];
    const list = getPhase12DocStore().documentsByTenderId[tenderId] || [];
    const doc = list.find((d) => d.id === docId);
    if (!doc) return NextResponse.json({ detail: 'Tender document not found.' }, { status: 404 });
    doc.download_count += 1;
    const dlEntry = {
      bidder_name: String(body.bidder_name || user.full_name_en || user.email),
      bidder_tenant_slug: String(body.bidder_tenant_slug || user.tenant_slug || ''),
      downloaded_at: new Date().toISOString(),
    };
    doc.recent_downloads = [dlEntry, ...(doc.recent_downloads || [])].slice(0, 20);
    return NextResponse.json({
      document_id: doc.id,
      download_count: doc.download_count,
      sha256_digest: doc.sha256_digest,
      file_url: doc.file_url,
      downloaded_at: dlEntry.downloaded_at,
    });
  }

  return NextResponse.json({ detail: 'Phase 12 mutation route not found.' }, { status: 404 });
}

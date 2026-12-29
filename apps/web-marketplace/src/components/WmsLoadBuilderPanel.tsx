'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Box,
  Boxes,
  CheckCircle2,
  Layers,
  PackageMinus,
  PackagePlus,
  Plus,
  RefreshCw,
  Scale,
  Trash2,
  Warehouse,
} from 'lucide-react';
import { useTrucker } from '../context/TruckerContext';
import { DynamicCustomFieldsPanel } from './DynamicCustomFieldsPanel';
import { WeighbridgeScaleTicketCard } from './WeighbridgeScaleTicketCard';

type WmsView = 'INVENTORY' | 'UOM' | 'LOAD_3D' | 'WEIGHBRIDGE' | 'CUSTOM_FIELDS';
type RenderAngle = 'ISO_3D' | 'TOP_PLAN' | 'SIDE_ELEV';

interface WmsWarehouse {
  id: string;
  code: string;
  hubCode: string;
  nameEn: string;
  nameAr: string;
  isColdStorage: boolean;
  zones: { id: string; zoneCode: string; binCode: string; zoneType: string; maxWeightKg: number }[];
}

interface WmsSku {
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
  ladder: {
    ea_per_pack: number;
    ea_per_box: number;
    boxes_per_case: number;
    cases_per_pallet: number;
    unit_weight_kg: number;
    unit_volume_cbm: number;
  };
}

interface TrailerSpec {
  profile: string;
  name_en: string;
  name_ar: string;
  interior_cm: { length: number; width: number; height: number };
  interior_volume_cbm: number;
  max_payload_kg: number;
  max_payload_lbs: number;
}

interface Placement3D {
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
}

interface LoadPlanResponse {
  trailer: TrailerSpec;
  summary: {
    total_requested_units: number;
    placed_units: number;
    overflow_units: number;
    loaded_weight_kg: number;
    remaining_payload_kg: number;
    weight_utilization_pct: number;
    volume_utilization_pct: number;
    dot_weight_compliant: boolean;
    axle_balance_pct: { front_drive_axle: number; rear_tandem_axle: number };
    axle_balance_ok: boolean;
  };
  placements: Placement3D[];
  overflow: { unit_id: string; sku: string; label: string; weight_kg: number; reason: string }[];
}

interface WmsLoadBuilderPanelProps {
  defaultView?: WmsView;
}

const SKU_PALETTE = ['#F59E0B', '#10B981', '#38BDF8', '#A78BFA', '#FB7185', '#2DD4BF'];

export function WmsLoadBuilderPanel({ defaultView = 'LOAD_3D' }: WmsLoadBuilderPanelProps) {
  const { t, locale, formatMoney, authFetch } = useTrucker();
  const isAr = locale === 'ar';

  const [view, setView] = useState<WmsView>(defaultView);
  const [warehouses, setWarehouses] = useState<WmsWarehouse[]>([]);
  const [skus, setSkus] = useState<WmsSku[]>([]);
  const [uomCodes, setUomCodes] = useState<string[]>([
    'EA',
    'PACK',
    'BOX',
    'CASE',
    'PALLET',
    'KG',
    'METRIC_TON',
    'CBM',
    'L',
  ]);
  const [trailers, setTrailers] = useState<TrailerSpec[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Inventory move controls
  const [moveSku, setMoveSku] = useState('SKU-MED-CLD');
  const [moveUom, setMoveUom] = useState('PALLET');
  const [moveQty, setMoveQty] = useState('1');
  const [moveBusy, setMoveBusy] = useState(false);

  // Universal UoM converter controls
  const [convQty, setConvQty] = useState('2');
  const [convFrom, setConvFrom] = useState('PALLET');
  const [convTo, setConvTo] = useState('BOX');
  const [convResult, setConvResult] = useState<Record<string, unknown> | null>(null);

  // 3D Load-Builder state
  const [selectedTrailer, setSelectedTrailer] = useState('DRY_VAN_53');
  const [renderAngle, setRenderAngle] = useState<RenderAngle>('ISO_3D');
  const [loadItems, setLoadItems] = useState([
    { sku: 'SKU-GRN-50KG', label: 'Wheat Flour Pallet', quantity: 10, length_cm: 120, width_cm: 100, height_cm: 135, weight_kg: 950, stackable: false },
    { sku: 'SKU-MED-CLD', label: 'Medical Cold Pallet', quantity: 12, length_cm: 120, width_cm: 80, height_cm: 110, weight_kg: 480, stackable: true },
  ]);
  const [loadPlan, setLoadPlan] = useState<LoadPlanResponse | null>(null);
  const [hoveredUnit, setHoveredUnit] = useState<Placement3D | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/v2/wms/overview');
      if (!res.ok) return;
      const data = await res.json();
      setWarehouses(Array.isArray(data.warehouses) ? data.warehouses : []);
      setSkus(Array.isArray(data.skus) ? data.skus : []);
      if (Array.isArray(data.uomCodes)) setUomCodes(data.uomCodes);
      if (Array.isArray(data.trailers)) setTrailers(data.trailers);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const runLoadPlan = useCallback(
    async (profileOverride?: string, itemsOverride?: typeof loadItems) => {
      const res = await authFetch('/v2/wms/load-builder/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trailer_profile: profileOverride || selectedTrailer,
          items: itemsOverride || loadItems,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        setLoadPlan(json);
      }
    },
    [authFetch, selectedTrailer, loadItems]
  );

  const runConvert = useCallback(async () => {
    const skuMatch = skus.find((s) => s.sku === moveSku);
    const res = await authFetch('/v2/wms/uom/convert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quantity: Number(convQty || 1),
        from_uom: convFrom,
        to_uom: convTo,
        uom_ladder: skuMatch?.ladder,
      }),
    });
    if (res.ok) {
      setConvResult(await res.json());
    }
  }, [authFetch, convQty, convFrom, convTo, moveSku, skus]);

  useEffect(() => {
    void loadOverview();
    void runLoadPlan();
  }, [loadOverview, runLoadPlan]);

  const handleInventoryMove = async (actionType: 'INBOUND_RECEIVING' | 'OUTBOUND_PICKING') => {
    setMoveBusy(true);
    setFeedback(null);
    try {
      const res = await authFetch('/v2/wms/inventory/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku: moveSku,
          uom: moveUom,
          quantity: Number(moveQty || 1),
          actionType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ kind: 'err', text: data.detail || t('Inventory update failed.', 'تعذر تحديث المخزون.') });
        return;
      }
      setFeedback({
        kind: 'ok',
        text: t(
          `${actionType === 'INBOUND_RECEIVING' ? 'Received' : 'Picked'} ${moveQty} ${moveUom} (${data.event.baseEaDelta} EA) for ${moveSku}.`,
          `تم تسجيل حركة ${moveQty} ${moveUom} (${data.event.baseEaDelta} وحدة) للصنف ${moveSku}.`
        ),
      });
      await loadOverview();
    } finally {
      setMoveBusy(false);
    }
  };

  const skuColorMap = useMemo(() => {
    const map = new Map<string, string>();
    const unique = Array.from(new Set((loadPlan?.placements || []).map((p) => p.sku)));
    unique.forEach((sku, idx) => map.set(sku, SKU_PALETTE[idx % SKU_PALETTE.length]));
    return map;
  }, [loadPlan]);

  const totalValuationCents = useMemo(
    () => skus.reduce((sum, s) => sum + s.onHandEa * s.unitCostUsdCents, 0),
    [skus]
  );

  // Isometric projection helper (X along length, Y across width, Z height)
  const renderIsometricScene = () => {
    if (!loadPlan) return null;
    const { length: L, width: W, height: H } = loadPlan.trailer.interior_cm;
    const scale = 340 / Math.max(L, 1200);
    const originX = 120;
    const originY = 265;

    const proj = (x: number, y: number, z: number): [number, number] => {
      const sx = originX + (x * 0.88 - y * 0.62) * scale;
      const sy = originY - (z * 0.92 - x * 0.24 - y * 0.38) * scale;
      return [Math.round(sx * 10) / 10, Math.round(sy * 10) / 10];
    };

    const p000 = proj(0, 0, 0);
    const pL00 = proj(L, 0, 0);
    const pLW0 = proj(L, W, 0);
    const p0W0 = proj(0, W, 0);
    const p00H = proj(0, 0, H);
    const pL0H = proj(L, 0, H);
    const pLWH = proj(L, W, H);
    const p0WH = proj(0, W, H);

    // Painter's sort: back-to-front (smaller x+y and smaller z first)
    const sorted = [...loadPlan.placements].sort((a, b) => {
      if (a.z_cm !== b.z_cm) return a.z_cm - b.z_cm;
      return a.x_cm + a.y_cm - (b.x_cm + b.y_cm);
    });

    return (
      <svg viewBox="0 0 640 360" className="w-full h-auto rounded-xl bg-[#0F172A] border border-white/10">
        {/* Trailer wireframe floor & enclosure */}
        <polygon
          points={`${p000.join(',')} ${pL00.join(',')} ${pLW0.join(',')} ${p0W0.join(',')}`}
          fill="rgba(148,163,184,0.08)"
          stroke="rgba(148,163,184,0.35)"
          strokeWidth="1.2"
        />
        <polyline
          points={`${p000.join(',')} ${p00H.join(',')} ${pL0H.join(',')} ${pL00.join(',')}`}
          fill="none"
          stroke="rgba(148,163,184,0.3)"
          strokeDasharray="4 3"
        />
        <polyline
          points={`${p00H.join(',')} ${p0WH.join(',')} ${pLWH.join(',')} ${pL0H.join(',')}`}
          fill="none"
          stroke="rgba(148,163,184,0.3)"
          strokeDasharray="4 3"
        />
        <line x1={p0W0[0]} y1={p0W0[1]} x2={p0WH[0]} y2={p0WH[1]} stroke="rgba(148,163,184,0.3)" strokeDasharray="4 3" />
        <line x1={pLW0[0]} y1={pLW0[1]} x2={pLWH[0]} y2={pLWH[1]} stroke="rgba(245,158,11,0.5)" />

        {/* Nose & Rear Door markers */}
        <text x={p000[0] - 28} y={p000[1] + 14} fill="#94A3B8" fontSize="10" fontWeight="700">
          {t('NOSE', 'المقدمة')}
        </text>
        <text x={pLW0[0] + 6} y={pLW0[1] + 14} fill="#F59E0B" fontSize="10" fontWeight="700">
          {t('REAR DOORS', 'الأبواب')}
        </text>

        {/* Packed 3D Cargo Boxes */}
        {sorted.map((u) => {
          const baseColor = skuColorMap.get(u.sku) || '#F59E0B';
          const x1 = u.x_cm;
          const x2 = u.x_cm + u.length_cm;
          const y1 = u.y_cm;
          const y2 = u.y_cm + u.width_cm;
          const z1 = u.z_cm;
          const z2 = u.z_cm + u.height_cm;

          const topA = proj(x1, y1, z2);
          const topB = proj(x2, y1, z2);
          const topC = proj(x2, y2, z2);
          const topD = proj(x1, y2, z2);
          const botB = proj(x2, y1, z1);
          const botC = proj(x2, y2, z1);
          const botD = proj(x1, y2, z1);

          return (
            <g
              key={u.unit_id}
              onMouseEnter={() => setHoveredUnit(u)}
              onMouseLeave={() => setHoveredUnit(null)}
              className="cursor-pointer"
            >
              {/* Top face */}
              <polygon
                points={`${topA.join(',')} ${topB.join(',')} ${topC.join(',')} ${topD.join(',')}`}
                fill={baseColor}
                fillOpacity={0.85}
                stroke="#0F172A"
                strokeWidth="1"
              />
              {/* Right face (front-facing length) */}
              <polygon
                points={`${topB.join(',')} ${topC.join(',')} ${botC.join(',')} ${botB.join(',')}`}
                fill={baseColor}
                fillOpacity={0.62}
                stroke="#0F172A"
                strokeWidth="1"
              />
              {/* Front-left face */}
              <polygon
                points={`${topD.join(',')} ${topC.join(',')} ${botC.join(',')} ${botD.join(',')}`}
                fill={baseColor}
                fillOpacity={0.48}
                stroke="#0F172A"
                strokeWidth="1"
              />
            </g>
          );
        })}
      </svg>
    );
  };

  const renderPlanOrSide = () => {
    if (!loadPlan) return null;
    const { length: L, width: W, height: H } = loadPlan.trailer.interior_cm;
    const isTop = renderAngle === 'TOP_PLAN';
    const maxV = isTop ? W : H;
    const scaleX = 560 / L;
    const scaleY = 210 / maxV;

    return (
      <svg viewBox="0 0 640 280" className="w-full h-auto rounded-xl bg-[#0F172A] border border-white/10">
        <rect x={40} y={30} width={560} height={210} fill="rgba(148,163,184,0.06)" stroke="rgba(245,158,11,0.45)" strokeWidth="1.5" />
        <text x={40} y={22} fill="#94A3B8" fontSize="10" fontWeight="700">
          {isTop ? t('TOP PLAN (Length × Width)', 'مسقط علوي (الطول × العرض)') : t('SIDE ELEVATION (Length × Height)', 'مسقط جانبي (الطول × الارتفاع)')}
        </text>
        {loadPlan.placements.map((u) => {
          const color = skuColorMap.get(u.sku) || '#F59E0B';
          const rx = 40 + u.x_cm * scaleX;
          const ry = isTop
            ? 30 + u.y_cm * scaleY
            : 240 - (u.z_cm + u.height_cm) * scaleY;
          const rw = u.length_cm * scaleX;
          const rh = (isTop ? u.width_cm : u.height_cm) * scaleY;
          return (
            <g key={u.unit_id} onMouseEnter={() => setHoveredUnit(u)} onMouseLeave={() => setHoveredUnit(null)}>
              <rect x={rx} y={ry} width={rw} height={rh} fill={color} fillOpacity={0.78} stroke="#0F172A" strokeWidth="1" rx="2" />
            </g>
          );
        })}
      </svg>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="theme-card rounded-2xl p-4 sm:p-5 border border-[#F59E0B]/25 bg-gradient-to-br from-[#0F172A]/85 via-[#0F172A]/60 to-[#10B981]/10">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F59E0B]">
              <Boxes className="w-4 h-4" />
              <span>{t('WMS Zones, Universal UoM & 3D Load-Builder', 'إدارة المستودعات ووحدات القياس والتحميل 3D')}</span>
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold">
              {t('Warehouse Inventory, 9-Unit UoM Engine & DOT 3D Trailer Planner', 'المخزون الذكي، محرك التحويل (9 وحدات)، ومخطط الحمولة 3D')}
            </h2>
            <p className="text-xs theme-muted">
              {t(
                'Convert across EA, PACK, BOX, CASE, PALLET, KG, METRIC_TON, CBM & L; inspect warehouse bins; and pack trailers with live axle-balance & DOT weight guardrails.',
                'تحويل دقيق بين القطعة والحزمة والصندوق والكرتون والطبلية والكيلو والطن المتري والمتر المكعب واللتر مع توازن المحاور وحدود الوزن القانوني.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="theme-panel rounded-xl px-3 py-2 text-xs">
              <span className="theme-muted me-1">{t('Inventory Value:', 'قيمة المخزون:')}</span>
              <span className="font-extrabold text-[#10B981]">{formatMoney(totalValuationCents)}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#F59E0B] px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {t('Refresh WMS', 'تحديث المخزون')}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mt-4">
          {(
            [
              ['INVENTORY', t('Zones, Bins & SKUs', 'المناطق والأصناف'), <Warehouse key="w" className="w-3.5 h-3.5" />],
              ['UOM', t('Universal UoM Converter', 'محول وحدات القياس'), <ArrowLeftRight key="u" className="w-3.5 h-3.5" />],
              ['LOAD_3D', t('3D Trailer Load-Builder', 'مخطط التحميل ثلاثي الأبعاد'), <Box key="b" className="w-3.5 h-3.5" />],
              ['WEIGHBRIDGE', t('IoT Weighbridge 80T', 'قبان 80 طن الذكي'), <Scale key="s" className="w-3.5 h-3.5" />],
              ['CUSTOM_FIELDS', t('Custom Fields', 'الحقول المخصصة'), <Layers key="cf" className="w-3.5 h-3.5" />],
            ] as const
          ).map(([id, label, icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold border transition ${
                view === id
                  ? 'border-[#F59E0B] bg-[#F59E0B]/15 text-white'
                  : 'theme-panel border-white/10 theme-muted hover:text-white'
              }`}
            >
              {icon}
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-semibold border ${
            feedback.kind === 'ok'
              ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* VIEW 1: ZONES, BINS & SKU INVENTORY */}
      {view === 'INVENTORY' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {warehouses.map((wh) => (
              <div key={wh.id} className="theme-card rounded-2xl p-4 space-y-2 border border-white/10">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-[#F59E0B]">{wh.code}</span>
                  <span className="rounded-full bg-[#10B981]/15 px-2 py-0.5 text-[10px] font-bold text-[#10B981]">
                    {wh.hubCode}
                  </span>
                </div>
                <div className="text-sm font-extrabold">{isAr ? wh.nameAr : wh.nameEn}</div>
                <div className="space-y-1">
                  {wh.zones.map((z) => (
                    <div key={z.id} className="theme-panel rounded-lg px-2.5 py-1.5 text-[11px] flex items-center justify-between font-mono">
                      <span>{z.zoneCode} · {z.binCode}</span>
                      <span className="theme-muted">{z.zoneType}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="theme-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-extrabold flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#10B981]" />
                {t('SKU Stock Balances & Inbound/Outbound Scanning', 'أرصدة الأصناف وحركات الاستلام والتجهيز')}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <select value={moveSku} onChange={(e) => setMoveSku(e.target.value)} className="rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-mono">
                  {skus.map((s) => (
                    <option key={s.id} value={s.sku}>{s.sku}</option>
                  ))}
                </select>
                <input type="number" min={1} value={moveQty} onChange={(e) => setMoveQty(e.target.value)} className="w-16 rounded-lg border border-white/15 bg-slate-900 px-2 py-1.5 text-xs font-mono" />
                <select value={moveUom} onChange={(e) => setMoveUom(e.target.value)} className="rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs font-mono">
                  {uomCodes.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={moveBusy}
                  onClick={() => handleInventoryMove('INBOUND_RECEIVING')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#10B981] px-2.5 py-1.5 text-xs font-extrabold text-slate-950"
                >
                  <PackagePlus className="w-3.5 h-3.5" />
                  {t('Receive', 'استلام')}
                </button>
                <button
                  type="button"
                  disabled={moveBusy}
                  onClick={() => handleInventoryMove('OUTBOUND_PICKING')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#F59E0B] px-2.5 py-1.5 text-xs font-extrabold text-slate-950"
                >
                  <PackageMinus className="w-3.5 h-3.5" />
                  {t('Pick', 'سحب')}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="theme-muted border-b border-white/10">
                  <tr>
                    <th className="py-2 text-start">SKU</th>
                    <th className="py-2 text-start">{t('Item', 'الصنف')}</th>
                    <th className="py-2 text-start">{t('Zone / Bin', 'المنطقة / الرف')}</th>
                    <th className="py-2 text-end">{t('On Hand (EA)', 'المتوفر (EA)')}</th>
                    <th className="py-2 text-end">{t('Weight (kg)', 'الوزن (كجم)')}</th>
                    <th className="py-2 text-end">{t('Value', 'القيمة')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {skus.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 font-mono font-bold text-[#F59E0B]">{s.sku}</td>
                      <td className="py-2.5">{isAr ? s.nameAr : s.nameEn}</td>
                      <td className="py-2.5 font-mono text-[11px]">{s.warehouseCode} · {s.binCode}</td>
                      <td className="py-2.5 text-end font-mono font-bold">{s.onHandEa.toLocaleString()}</td>
                      <td className="py-2.5 text-end font-mono">{(s.onHandEa * s.ladder.unit_weight_kg).toLocaleString()}</td>
                      <td className="py-2.5 text-end font-bold text-[#10B981]">{formatMoney(s.onHandEa * s.unitCostUsdCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 2: UNIVERSAL UOM CONVERTER */}
      {view === 'UOM' && (
        <div className="theme-card rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-extrabold flex items-center gap-2 text-[#F59E0B]">
            <ArrowLeftRight className="w-4 h-4" />
            {t('Universal 9-Unit UoM Converter (EA · PACK · BOX · CASE · PALLET · KG · METRIC_TON · CBM · L)', 'محول وحدات القياس الشامل (9 وحدات)')}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('SKU Profile', 'ملف الصنف')}</label>
              <select value={moveSku} onChange={(e) => setMoveSku(e.target.value)} className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono">
                {skus.map((s) => (
                  <option key={s.id} value={s.sku}>{s.sku}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('Quantity', 'الكمية')}</label>
              <input type="number" step="0.1" value={convQty} onChange={(e) => setConvQty(e.target.value)} className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('From UoM', 'من وحدة')}</label>
              <select value={convFrom} onChange={(e) => setConvFrom(e.target.value)} className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono">
                {uomCodes.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] theme-muted mb-1">{t('To UoM', 'إلى وحدة')}</label>
              <select value={convTo} onChange={(e) => setConvTo(e.target.value)} className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-mono">
                {uomCodes.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => void runConvert()}
                className="w-full rounded-xl bg-[#10B981] px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
              >
                {t('Convert', 'تحويل')}
              </button>
            </div>
          </div>

          {convResult && (
            <div className="theme-panel rounded-xl p-4 border border-[#10B981]/35 space-y-2 text-xs">
              <div className="text-base font-extrabold text-[#10B981] font-mono">
                {String(convResult.input_quantity)} {String(convResult.from_uom)} = {String(convResult.converted_quantity)} {String(convResult.to_uom)}
              </div>
              <div className="flex flex-wrap gap-4 theme-muted font-mono">
                <span>Base EA: {String(convResult.base_ea_quantity)}</span>
                <span>Weight: {String(convResult.estimated_weight_kg)} kg</span>
                <span>Volume: {String(convResult.estimated_volume_cbm)} CBM</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VIEW 3: 3D TRAILER LOAD-BUILDER */}
      {view === 'LOAD_3D' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-5 theme-card rounded-2xl p-4 space-y-4">
            <div className="space-y-2">
              <label className="block text-xs font-bold text-[#F59E0B]">
                {t('Commercial Trailer Profile', 'نوع الشاحنة / المقطورة')}
              </label>
              <select
                value={selectedTrailer}
                onChange={(e) => {
                  setSelectedTrailer(e.target.value);
                  void runLoadPlan(e.target.value, loadItems);
                }}
                className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs font-semibold"
              >
                {trailers.map((tr) => (
                  <option key={tr.profile} value={tr.profile}>
                    {isAr ? tr.name_ar : tr.name_en} ({tr.max_payload_kg.toLocaleString()} kg)
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">{t('Cargo Batches to Pack', 'دفعات الشحن للتحميل')}</span>
                <button
                  type="button"
                  onClick={() =>
                    setLoadItems((prev) => [
                      ...prev,
                      { sku: `SKU-NEW-${prev.length + 1}`, label: 'Pallet Lot', quantity: 2, length_cm: 120, width_cm: 100, height_cm: 120, weight_kg: 500, stackable: true },
                    ])
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[11px] font-bold"
                >
                  <Plus className="w-3 h-3" /> {t('Add Batch', 'إضافة دفعة')}
                </button>
              </div>
              {loadItems.map((it, idx) => (
                <div key={idx} className="theme-panel rounded-xl p-2.5 grid grid-cols-6 gap-1.5 items-center text-[11px] font-mono">
                  <input
                    value={it.sku}
                    onChange={(e) => setLoadItems((p) => p.map((r, i) => (i === idx ? { ...r, sku: e.target.value } : r)))}
                    className="col-span-2 rounded bg-slate-900 px-2 py-1 border border-white/10"
                  />
                  <input
                    type="number"
                    min={1}
                    value={it.quantity}
                    onChange={(e) => setLoadItems((p) => p.map((r, i) => (i === idx ? { ...r, quantity: Number(e.target.value || 1) } : r)))}
                    className="rounded bg-slate-900 px-2 py-1 border border-white/10"
                    title="Qty"
                  />
                  <input
                    type="number"
                    min={1}
                    value={it.weight_kg}
                    onChange={(e) => setLoadItems((p) => p.map((r, i) => (i === idx ? { ...r, weight_kg: Number(e.target.value || 100) } : r)))}
                    className="col-span-2 rounded bg-slate-900 px-2 py-1 border border-white/10"
                    title="Weight kg"
                  />
                  <button
                    type="button"
                    onClick={() => setLoadItems((p) => p.filter((_, i) => i !== idx))}
                    className="p-1 text-rose-400 hover:text-rose-300 justify-self-end"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void runLoadPlan()}
              className="w-full rounded-xl bg-[#10B981] px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
            >
              {t('Compute 3D Pack & Axle Balance', 'حساب التحميل ثلاثي الأبعاد وتوازن المحاور')}
            </button>

            {loadPlan && (
              <div className="space-y-2 pt-1 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="theme-panel rounded-xl p-2.5">
                    <div className="text-[10px] theme-muted">{t('Loaded Weight', 'الوزن المحمّل')}</div>
                    <div className="font-mono font-extrabold text-[#F59E0B]">
                      {loadPlan.summary.loaded_weight_kg.toLocaleString()} / {loadPlan.trailer.max_payload_kg.toLocaleString()} kg
                    </div>
                  </div>
                  <div className="theme-panel rounded-xl p-2.5">
                    <div className="text-[10px] theme-muted">{t('Volume Util', 'استغلال الحجم')}</div>
                    <div className="font-mono font-extrabold text-[#10B981]">
                      {loadPlan.summary.volume_utilization_pct}%
                    </div>
                  </div>
                </div>
                <div className="theme-panel rounded-xl p-3 space-y-1.5">
                  <div className="flex items-center justify-between font-bold">
                    <span className="inline-flex items-center gap-1">
                      <Scale className="w-3.5 h-3.5 text-sky-400" />
                      {t('Axle Balance (Front / Rear)', 'توازن المحاور (أمامي / خلفي)')}
                    </span>
                    <span className="font-mono">
                      {loadPlan.summary.axle_balance_pct.front_drive_axle}% / {loadPlan.summary.axle_balance_pct.rear_tandem_axle}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden flex">
                    <div
                      className="bg-sky-400"
                      style={{ width: `${loadPlan.summary.axle_balance_pct.front_drive_axle}%` }}
                    />
                    <div
                      className="bg-[#F59E0B]"
                      style={{ width: `${loadPlan.summary.axle_balance_pct.rear_tandem_axle}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 text-[#10B981]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {loadPlan.summary.dot_weight_compliant ? t('DOT Weight Compliant', 'متوافق مع الوزن القانوني') : t('Overweight', 'وزن زائد')}
                    </span>
                    {loadPlan.summary.overflow_units > 0 && (
                      <span className="inline-flex items-center gap-1 text-rose-400 font-bold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {loadPlan.summary.overflow_units} {t('Overflow', 'فائض')}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="xl:col-span-7 theme-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold">
                {t('Interactive 3D Trailer Bay Visualization', 'العرض التفاعلي ثلاثي الأبعاد للمقطورة')}
              </h3>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ['ISO_3D', t('3D Isometric', 'مجسم 3D')],
                    ['TOP_PLAN', t('Top Plan', 'منظر علوي')],
                    ['SIDE_ELEV', t('Side View', 'منظر جانبي')],
                  ] as const
                ).map(([ang, label]) => (
                  <button
                    key={ang}
                    type="button"
                    onClick={() => setRenderAngle(ang)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                      renderAngle === ang ? 'bg-[#F59E0B] text-slate-950' : 'theme-panel theme-muted'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {renderAngle === 'ISO_3D' ? renderIsometricScene() : renderPlanOrSide()}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs theme-panel rounded-xl px-3 py-2">
              {hoveredUnit ? (
                <span className="font-mono">
                  <strong className="text-[#F59E0B]">{hoveredUnit.unit_id}</strong> · {hoveredUnit.length_cm}×{hoveredUnit.width_cm}×{hoveredUnit.height_cm}cm · {hoveredUnit.weight_kg}kg · ({hoveredUnit.x_cm},{hoveredUnit.y_cm},{hoveredUnit.z_cm})
                </span>
              ) : (
                <span className="theme-muted">
                  {t('Hover any 3D cargo block to inspect coordinates, dimensions & weight.', 'مرر المؤشر على أي صندوق لعرض الإحداثيات والأبعاد والوزن.')}
                </span>
              )}
              {loadPlan && (
                <span className="font-mono font-bold text-[#10B981]">
                  {loadPlan.summary.placed_units}/{loadPlan.summary.total_requested_units} {t('packed', 'محمّل')}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {view === 'WEIGHBRIDGE' && (
        <WeighbridgeScaleTicketCard />
      )}

      {view === 'CUSTOM_FIELDS' && (
        <DynamicCustomFieldsPanel entityType="MANIFEST" />
      )}
    </div>
  );
}

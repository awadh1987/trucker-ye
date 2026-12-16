import { ImageResponse } from 'next/og';
export const alt = 'Trucker OS | تراكر أُو إس - Yemen & GCC Freight Marketplace';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', background: 'linear-gradient(135deg, #070B14 0%, #0F172A 60%, #1E1B18 100%)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '56px 64px', border: '8px solid #F59E0B' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            <div style={{ width: 84, height: 84, borderRadius: 22, background: '#F59E0B', color: '#090D16', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 52, fontWeight: 900 }}>T</div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ color: '#F8FAFC', fontSize: 40, fontWeight: 900 }}>Trucker OS</span>
              <span style={{ color: '#F59E0B', fontSize: 22, fontWeight: 700 }}>trucker-ye.online</span>
            </div>
          </div>
          <div style={{ background: 'rgba(16,185,129,0.18)', border: '2px solid #10B981', color: '#34D399', padding: '10px 22px', borderRadius: 999, fontSize: 20, fontWeight: 800 }}>YEMEN & GCC FREIGHT OS</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ color: '#FBBF24', fontSize: 50, fontWeight: 900 }}>Yemen &amp; GCC Smart Freight Marketplace</div>
          <div style={{ color: '#E2E8F0', fontSize: 32, fontWeight: 700 }}>Live GPS Truck Marketplace • Dual-Zone Escrow • Multi-Currency (16 FX)</div>
        </div>
        <div style={{ display: 'flex', color: '#94A3B8', fontSize: 22, fontWeight: 700 }}>Sana&apos;a • Aden • Al Hudaydah • Taiz • Al Wadeeah • Riyadh • Jeddah</div>
      </div>
    ),
    { ...size }
  );
}
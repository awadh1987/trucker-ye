import type { Metadata } from 'next';
import { MarketplaceBoard } from '@/components/MarketplaceBoard';

export const metadata: Metadata = {
  title: 'Public Freight Marketplace — Trucks & Loads | Trucker OS',
  description:
    'Browse available commercial trucks and open escrow-backed freight loads across Yemen & GCC corridors. Filter by equipment, hub, urgency, and submit direct tenders or bids.',
  alternates: { canonical: 'https://trucker-ye.online/market' },
  openGraph: {
    title: 'Public Freight Marketplace — Trucker OS (trucker-ye.online)',
    description:
      'Live Yemen & GCC trucks ready for rental and open shipments accepting carrier bids across 16 Yemen, GCC, and global currencies.',
    url: 'https://trucker-ye.online/market',
  },
};

export default function MarketplacePage() {
  return <MarketplaceBoard />;
}

import type { Metadata } from 'next';
import { ForShippersLanding } from '@/components/ForShippersLanding';

export const metadata: Metadata = {
  title: 'For Shippers, Traders & Brokers | Trucker OS (trucker-ye.online)',
  description:
    'Book vetted commercial trucks or publish freight loads for competitive bidding across Yemen and GCC with milestone escrow, multi-currency quoting, and ePOD verification.',
  alternates: { canonical: 'https://trucker-ye.online/for-shippers' },
  openGraph: {
    title: 'For Shippers, Traders & Brokers — Trucker OS',
    description:
      'Direct truck rentals, competitive freight bidding, cold-chain telemetry, and US GAAP escrow across Yemen & GCC.',
    url: 'https://trucker-ye.online/for-shippers',
  },
};

export default function ForShippersPage() {
  return <ForShippersLanding />;
}

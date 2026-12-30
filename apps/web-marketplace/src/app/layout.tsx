import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { IBM_Plex_Sans_Arabic, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { resolveHostContext, type ThemeMode } from '@trucker-os/shared-contracts';
import './globals.css';
import { TruckerProvider } from '../context/TruckerContext';
import { SlideMotionProvider } from '../components/SlideMotion';
import { TruckerAiConciergeWidget } from '../components/TruckerAiConciergeWidget';

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-jakarta',
  display: 'swap',
});

const ibmPlexArabic = IBM_Plex_Sans_Arabic({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-arabic',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || 'https://trucker-ye.online'),
  title: {
    default: 'Trucker OS | تراكر أُو إس — منصة الشحن والنقل لليمن والخليج',
    template: '%s | Trucker OS',
  },
  description:
    'منصة الشحن والنقل الذكية لليمن والخليج (جميع المحافظات الـ22 وموانئ ومنافذ اليمن والخليج). تتبع حي للشاحنات، ضمان مالي، وتسوية متعددة العملات.',
  applicationName: 'Trucker OS',
  alternates: {
    canonical: 'https://trucker-ye.online',
    languages: {
      'ar-YE': 'https://trucker-ye.online/?lang=ar',
      ar: 'https://trucker-ye.online/?lang=ar',
      en: 'https://trucker-ye.online/?lang=en',
      'x-default': 'https://trucker-ye.online',
    },
  },
  openGraph: {
    type: 'website',
    siteName: 'Trucker OS | تراكر أُو إس',
    title: 'Trucker OS | تراكر أُو إس — منصة الشحن والنقل لليمن والخليج',
    description:
      'انقل بضائعك أو سجّل شاحنتك عبر اليمن والخليج بتتبع حي وضمان مالي وتسعير بالدولار والريال السعودي واليمني (عدن وصنعاء).',
    url: 'https://trucker-ye.online',
    locale: 'ar_YE',
    alternateLocale: ['en_US'],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Trucker OS | تراكر أُو إس — Yemen & GCC Freight OS',
    description: 'Live GPS Truck & Load Marketplace across Yemen & the GCC with Milestone Escrow.',
  },
};

const WEB_APP_JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'Trucker OS',
  alternateName: 'تراكر أُو إس',
  url: 'https://trucker-ye.online',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'All',
  inLanguage: ['ar', 'en'],
  areaServed: ['YE', 'SA', 'AE', 'OM', 'KW', 'QA', 'BH'],
  description:
    'Bilingual Arabic/English freight marketplace, TMS, WMS, and US GAAP multi-currency settlement platform for Yemen and GCC corridors.',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const hdrs = await headers();
  const cookieStore = await cookies();
  const langHdr = (hdrs.get('x-trucker-lang') || cookieStore.get('trucker_lang')?.value || '').trim().toLowerCase();
  const initialLang: 'ar' | 'en' = langHdr.startsWith('en') ? 'en' : 'ar';
  const initialDir: 'rtl' | 'ltr' = initialLang === 'en' ? 'ltr' : 'rtl';
  const rawThemeCookie = (cookieStore.get('trucker_theme')?.value || '').trim().toLowerCase();
  const initialTheme: ThemeMode =
    rawThemeCookie === 'light' || rawThemeCookie === 'desert' || rawThemeCookie === 'dark'
      ? rawThemeCookie
      : 'dark';
  const hostModeHeader = hdrs.get('x-trucker-host-mode') || '';
  const subdomainHeader = hdrs.get('x-trucker-tenant-subdomain') || hdrs.get('x-tenant-slug') || '';
  const hostCtx = resolveHostContext(hdrs.get('x-forwarded-host') || hdrs.get('host'));
  const resolvedSubdomain = subdomainHeader || hostCtx.tenantSlug || null;
  const isStandaloneTenantHost =
    hostModeHeader === 'TENANT_WHITE_LABEL' ||
    hostModeHeader === 'CUSTOM_DOMAIN' ||
    hostCtx.kind === 'TENANT_WHITE_LABEL' ||
    hostCtx.kind === 'CUSTOM_DOMAIN' ||
    Boolean(resolvedSubdomain);

  return (
    <html
      lang={initialLang}
      dir={initialDir}
      data-theme={initialTheme}
      className={`${plusJakartaSans.variable} ${ibmPlexArabic.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body>
        {!isStandaloneTenantHost && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify(WEB_APP_JSON_LD).replace(/</g, '\\u003c'),
            }}
          />
        )}
        <SlideMotionProvider className="min-h-screen flex flex-col">
          <TruckerProvider
            initialStandaloneTenantHost={isStandaloneTenantHost}
            initialTenantSubdomain={resolvedSubdomain}
            initialTheme={initialTheme}
          >
            {children}
          </TruckerProvider>
        </SlideMotionProvider>
        <TruckerAiConciergeWidget />
      </body>
    </html>
  );
}
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SlugEntityView } from '@/components/SlugEntityView';
import {
  buildEntityJsonLd,
  buildEntityMetadata,
  isValidSlugSection,
  listFeaturedDirectorySlugs,
  resolvePublicSlug,
} from '@/lib/slugRegistry';

export const dynamic = 'force-dynamic';

type NestedPageProps = {
  params: Promise<{ slug: string; section: string }>;
};

export async function generateMetadata({ params }: NestedPageProps): Promise<Metadata> {
  const { slug, section } = await params;
  const resolved = resolvePublicSlug(slug);
  const normalizedSection = isValidSlugSection(section) ? section : 'overview';
  return buildEntityMetadata(resolved, slug, normalizedSection);
}

const RESERVED_ASSET_ROOTS = new Set(['images', 'uploads', 'downloads', '_next', 'icons', 'assets']);
const STATIC_ASSET_EXT = /\.(?:png|jpe?g|webp|svg|gif|ico|bmp|avif|css|js|map|woff2?|ttf|pdf|apk)$/i;

export default async function DynamicSlugSectionPage({ params }: NestedPageProps) {
  const { slug, section } = await params;
  if (RESERVED_ASSET_ROOTS.has(slug.toLowerCase()) || STATIC_ASSET_EXT.test(section)) {
    notFound();
  }
  const resolved = resolvePublicSlug(slug);
  const directory = listFeaturedDirectorySlugs();
  const valid = isValidSlugSection(section);

  return (
    <>
      {resolved && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(buildEntityJsonLd(resolved)) }}
        />
      )}
      <SlugEntityView
        resolved={resolved}
        rawSlug={slug}
        section={valid ? section : 'overview'}
        invalidSection={valid ? undefined : section}
        directory={directory}
      />
    </>
  );
}

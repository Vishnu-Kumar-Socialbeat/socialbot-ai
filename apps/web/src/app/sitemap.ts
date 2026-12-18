import type { MetadataRoute } from 'next';
import { PAGES } from '@/content/pages';
import { POSTS } from '@/content/posts';
import { SITE_URL } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const statics = ['/', '/pricing', '/blog', '/privacy', '/terms'];
  return [
    ...statics.map((p) => ({
      url: `${SITE_URL}${p}`,
      lastModified: now,
      changeFrequency: 'weekly' as const,
      priority: p === '/' ? 1 : 0.7,
    })),
    ...Object.keys(PAGES).map((p) => ({
      url: `${SITE_URL}${p}`,
      lastModified: now,
      changeFrequency: 'monthly' as const,
      priority: 0.8,
    })),
    ...POSTS.map((p) => ({
      url: `${SITE_URL}/blog/${p.slug}`,
      lastModified: new Date(p.date),
      changeFrequency: 'yearly' as const,
      priority: 0.6,
    })),
  ];
}

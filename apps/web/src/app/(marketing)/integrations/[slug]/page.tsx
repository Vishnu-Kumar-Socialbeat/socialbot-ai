import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { LandingTemplate } from '@/components/marketing/landing-template';
import { PAGES } from '@/content/pages';

const PREFIX = '/integrations/';
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(PAGES)
    .filter((p) => p.startsWith(PREFIX))
    .map((p) => ({ slug: p.slice(PREFIX.length) }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const page = PAGES[PREFIX + (await params).slug];
  if (!page) return {};
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
    openGraph: { url: page.path, title: page.title, description: page.description },
  };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const page = PAGES[PREFIX + (await params).slug];
  if (!page) notFound();
  return <LandingTemplate page={page} />;
}

import type { Metadata } from 'next';
import Link from 'next/link';
import { POSTS } from '@/content/posts';

export const metadata: Metadata = {
  title: 'Blog',
  description:
    'Practical notes on website AI chat, grounded answers, live chat handoff and consent-aware lead capture.',
  alternates: { canonical: '/blog' },
};

const fmt = (d: string) =>
  new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export default function BlogIndex() {
  return (
    <div className="container-x py-16 sm:py-24">
      <p className="eyebrow">Blog</p>
      <h1 className="h-display mt-4 max-w-3xl">Notes on AI chat that customers can trust</h1>
      <ul className="mt-12 grid gap-6 md:grid-cols-2">
        {POSTS.map((p) => (
          <li key={p.slug} className="card relative p-6 transition-shadow hover:shadow-panel">
            <p className="text-sm text-ink-3">
              <time dateTime={p.date}>{fmt(p.date)}</time> · {p.readMinutes} min read
            </p>
            <h2 className="mt-2 text-xl font-semibold text-ink">
              <Link href={`/blog/${p.slug}`} className="after:absolute after:inset-0 hover:text-blue">
                {p.title}
              </Link>
            </h2>
            <p className="mt-2 leading-relaxed text-ink-2">{p.description}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

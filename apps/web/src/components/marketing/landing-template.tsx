import Link from 'next/link';
import { PAGES, type LandingPage } from '@/content/pages';
import { SITE_URL } from '@/lib/site';
import { JsonLd } from './json-ld';

export function LandingTemplate({ page }: { page: LandingPage }) {
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: page.title,
          description: page.description,
          url: `${SITE_URL}${page.path}`,
          breadcrumb: {
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
              { '@type': 'ListItem', position: 2, name: page.eyebrow, item: `${SITE_URL}${page.path}` },
            ],
          },
        }}
      />
      <section className="border-b border-line bg-[linear-gradient(to_bottom,var(--bg-soft),var(--bg))]">
        <div className="container-x py-16 sm:py-24">
          <nav aria-label="Breadcrumb" className="text-sm text-ink-3">
            <ol className="flex gap-2">
              <li>
                <Link href="/" className="hover:text-ink">
                  Home
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              <li aria-current="page">{page.eyebrow}</li>
            </ol>
          </nav>
          <h1 className="h-display mt-5 max-w-3xl">{page.h1}</h1>
          <p className="lede mt-6 max-w-2xl">{page.intro}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="btn-primary">
              Get started
            </Link>
            <Link href="/#how-it-works" className="btn-secondary">
              See the interactive demo
            </Link>
          </div>
        </div>
      </section>
      <div className="container-x grid gap-12 py-16 sm:py-20 lg:grid-cols-[1fr_280px]">
        <article className="prose-sb">
          {page.sections.map((s) => (
            <section key={s.h}>
              <h2>{s.h}</h2>
              {s.p && <p>{s.p}</p>}
              {s.bullets && (
                <ul>
                  {s.bullets.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </article>
        <aside className="lg:pt-12">
          <div className="card sticky top-24 p-5">
            <p className="text-sm font-semibold text-ink">Related</p>
            <ul className="mt-3 space-y-2">
              {page.related.map((r) => (
                <li key={r}>
                  <Link href={r} className="text-sm text-blue hover:underline">
                    {PAGES[r]?.eyebrow ?? r}
                  </Link>
                </li>
              ))}
              <li>
                <Link href="/pricing" className="text-sm text-blue hover:underline">
                  Pricing
                </Link>
              </li>
            </ul>
          </div>
        </aside>
      </div>
    </>
  );
}

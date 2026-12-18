import type { Metadata } from 'next';
import Link from 'next/link';
import { HeroDemo } from '@/components/demo/hero-demo';
import { JsonLd } from '@/components/marketing/json-ld';
import { PricingTable } from '@/components/marketing/pricing';
import { Workflow } from '@/components/marketing/workflow';
import { FAQ } from '@/content/faq';
import { fetchPlans } from '@/lib/api-server';
import { SITE_NAME, SITE_URL } from '@/lib/site';

export const revalidate = 300;

export const metadata: Metadata = {
  title: { absolute: 'SocialBot AI — AI chat, live inbox and lead intelligence for your website' },
  description:
    'Answer website visitors from your own content, hand chats to your team when it matters, and capture consented leads with full transcripts and summaries. Built for Indian businesses.',
  alternates: { canonical: '/' },
  openGraph: {
    url: '/',
    title: 'SocialBot AI',
    description:
      'Grounded AI answers, live human handoff and consent-aware lead capture for business websites.',
  },
};

const PILLARS = [
  {
    title: 'Answers your customers can trust',
    body: 'Every reply is grounded in content you approved and shows its source. If the answer isn’t there, the assistant says so and brings in your team.',
    icon: 'M9 12l2 2 4-4M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  },
  {
    title: 'People step in at the right moment',
    body: 'A live inbox with assignment, presence, notes and canned replies. When an agent takes over, the AI goes quiet until the chat is released.',
    icon: 'M17 20h5v-2a3 3 0 0 0-5.4-1.8M17 20H7m10 0v-2c0-.7-.1-1.3-.4-1.8M7 20H2v-2a3 3 0 0 1 5.4-1.8M7 20v-2c0-.7.1-1.3.4-1.8m0 0a5 5 0 0 1 9.2 0M15 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  },
  {
    title: 'Leads your sales team can act on',
    body: 'Contact details, the page they came from, the full transcript, a one-line and a detailed summary, an explained intent score and separate consents.',
    icon: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  },
];

const SECURITY = [
  [
    'Isolated workspaces',
    'Database-level row security separates every customer’s data, tested with cross-tenant attack cases.',
  ],
  ['Scanned uploads', 'Files sit in quarantine and are checked before text is extracted or indexed.'],
  ['Verified domains', 'Your widget only starts chats on domains you have proved you own.'],
  ['Signed payments', 'Plans activate only after a verified payment notification, never from the browser.'],
  [
    'Consent records',
    'Follow-up and marketing permissions are stored separately, with notice version and time, and can be withdrawn.',
  ],
  ['Audit trail', 'Sign-ins, role changes, billing events and exports are logged per workspace.'],
];

export default async function HomePage() {
  const plans = await fetchPlans();
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@graph': [
            { '@type': 'Organization', name: 'Social Beat', url: SITE_URL },
            {
              '@type': 'SoftwareApplication',
              name: SITE_NAME,
              applicationCategory: 'BusinessApplication',
              operatingSystem: 'Web',
              url: SITE_URL,
              description: 'AI website chat with live human handoff and consent-aware lead capture.',
            },
            {
              '@type': 'FAQPage',
              mainEntity: FAQ.map((f) => ({
                '@type': 'Question',
                name: f.q,
                acceptedAnswer: { '@type': 'Answer', text: f.a },
              })),
            },
          ],
        }}
      />
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,var(--bg-soft),var(--bg))]"
        />
        <div className="container-x grid items-center gap-14 pt-14 pb-20 lg:grid-cols-[1fr_1.05fr] lg:pt-20 lg:pb-28">
          <div>
            <p className="eyebrow">AI chat · Live inbox · Lead bank</p>
            <h1 className="h-display mt-4">Turn website questions into qualified leads, without guessing.</h1>
            <p className="lede mt-6 max-w-xl">
              SocialBot AI answers visitors from your own content, brings in your team when a person should
              take over, and hands sales a summarised, consented lead.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/signup" className="btn-primary">
                Get started
              </Link>
              <a href="#how-it-works" className="btn-secondary">
                Try the live demo
              </a>
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-3">
              <li>Answers cite their source</li>
              <li>Replies in the visitor’s language</li>
              <li>Priced in ₹, plus GST</li>
            </ul>
          </div>
          <div className="pb-6">
            <HeroDemo />
          </div>
        </div>
      </section>

      {/* Pillars */}
      <section className="border-y border-line bg-bg-soft py-16 sm:py-20" aria-labelledby="why">
        <div className="container-x">
          <h2 id="why" className="sr-only">
            Why teams choose SocialBot AI
          </h2>
          <div className="grid gap-6 md:grid-cols-3">
            {PILLARS.map((p) => (
              <div key={p.title} className="card p-6">
                <span className="grid size-10 place-items-center rounded-xl bg-blue-soft text-blue">
                  <svg
                    aria-hidden="true"
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d={p.icon} />
                  </svg>
                </span>
                <h3 className="mt-4 text-lg font-semibold text-ink">{p.title}</h3>
                <p className="mt-2 leading-relaxed text-ink-2">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Workflow */}
      <section id="how-it-works" className="py-20 sm:py-28" aria-labelledby="how">
        <div className="container-x">
          <div className="max-w-2xl">
            <p className="eyebrow">How it works</p>
            <h2 id="how" className="h-section mt-3">
              From your documents to a qualified lead in six steps
            </h2>
            <p className="lede mt-4">
              Each step below is a working demo with fictional businesses. Click through, type a question,
              take over a chat.
            </p>
          </div>
          <div className="mt-12">
            <Workflow />
          </div>
        </div>
      </section>

      {/* Security */}
      <section className="bg-[#0B1020] py-20 text-white sm:py-24" aria-labelledby="security">
        <div className="container-x">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold tracking-wide text-[#8fb0ff]">Security and privacy</p>
            <h2
              id="security"
              className="mt-3 text-[1.75rem] leading-tight font-semibold tracking-tight sm:text-4xl"
            >
              Built for customer data from day one
            </h2>
            <p className="mt-4 text-lg leading-relaxed text-white/75">
              Your content and your customers’ details stay in your workspace. Here is what is in place.
            </p>
          </div>
          <dl className="mt-12 grid gap-px overflow-hidden rounded-2xl bg-white/10 sm:grid-cols-2 lg:grid-cols-3">
            {SECURITY.map(([t, d]) => (
              <div key={t} className="bg-[#0B1020] p-6">
                <dt className="font-semibold">{t}</dt>
                <dd className="mt-2 text-sm leading-relaxed text-white/70">{d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="py-20 sm:py-28" aria-labelledby="pricing-h">
        <div className="container-x">
          <div className="mx-auto max-w-2xl text-center">
            <p className="eyebrow">Pricing</p>
            <h2 id="pricing-h" className="h-section mt-3">
              Plans that grow with your traffic
            </h2>
            <p className="lede mt-4">
              No unlimited AI promises. Clear allowances, warnings at 80% and 100%, and upgrades when you need
              them.
            </p>
          </div>
          <div className="mt-12">
            <PricingTable plans={plans} />
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-line bg-bg-soft py-20 sm:py-24" aria-labelledby="faq">
        <div className="container-x grid gap-10 lg:grid-cols-[1fr_1.6fr]">
          <div>
            <p className="eyebrow">FAQ</p>
            <h2 id="faq" className="h-section mt-3">
              Questions teams ask before they start
            </h2>
          </div>
          <div className="divide-y divide-line rounded-2xl border border-line bg-bg">
            {FAQ.map((f) => (
              <details key={f.q} className="group p-5 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-ink">
                  {f.q}
                  <span aria-hidden="true" className="text-ink-3 transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-3 leading-relaxed text-ink-2">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="py-20 sm:py-24">
        <div className="container-x">
          <div className="relative overflow-hidden rounded-3xl bg-[linear-gradient(135deg,#2563EB,#7C3AED)] px-6 py-14 text-center text-white sm:px-12">
            <h2 className="text-[1.75rem] font-semibold tracking-tight sm:text-4xl">
              Put your best answers on every page
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-lg text-white/85">
              Create a workspace, upload a few documents and test the assistant on your own content.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/signup" className="btn bg-white text-[#1d3fb8] hover:bg-white/90">
                Create your workspace
              </Link>
              <Link href="/pricing" className="btn border border-white/40 text-white hover:bg-white/10">
                Compare plans
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

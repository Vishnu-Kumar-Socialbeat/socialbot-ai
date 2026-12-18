import type { Metadata } from 'next';
import { PricingTable } from '@/components/marketing/pricing';
import { fetchPlans } from '@/lib/api-server';

export const revalidate = 300;
export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'SocialBot AI plans in Indian rupees: websites, AI sessions, knowledge storage, agent seats and lead allowances. Monthly or annual billing, prices exclude GST.',
  alternates: { canonical: '/pricing' },
};

const POLICY = [
  [
    'What happens at my limit?',
    'You get warnings at 80% and 100% of each allowance. At the AI session limit the assistant pauses unless prepaid overage is enabled; your live inbox keeps working. Leads are never silently dropped.',
  ],
  [
    'Can I change plans?',
    'Upgrades and downgrades are handled with our team during the pilot period. The effective date and any proration are confirmed before the change.',
  ],
  [
    'What if a payment fails?',
    'Your plan stays active while the payment provider retries. If retries fail, a grace period follows, then the workspace becomes read-only so you can still export your data.',
  ],
  [
    'How do I cancel?',
    'Cancel from Billing at any time. Your plan runs to the end of the period you have paid for. Refunds follow the terms shown before checkout.',
  ],
];

export default async function PricingPage() {
  const plans = await fetchPlans();
  return (
    <>
      <section className="container-x py-16 text-center sm:py-24">
        <p className="eyebrow">Pricing</p>
        <h1 className="h-display mx-auto mt-4 max-w-3xl">Simple plans, clear limits, prices in rupees</h1>
        <p className="lede mx-auto mt-5 max-w-2xl">
          Choose the number of websites, AI sessions and seats you need. Prices exclude GST, which is added at
          checkout.
        </p>
        <div className="mt-12 text-left">
          <PricingTable plans={plans} />
        </div>
      </section>
      <section className="border-t border-line bg-bg-soft py-16">
        <div className="container-x grid gap-6 md:grid-cols-2">
          {POLICY.map(([q, a]) => (
            <div key={q} className="card p-6">
              <h2 className="font-semibold text-ink">{q}</h2>
              <p className="mt-2 leading-relaxed text-ink-2">{a}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

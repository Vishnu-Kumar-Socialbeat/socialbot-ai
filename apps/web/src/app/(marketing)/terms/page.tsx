import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/legal';

export const metadata: Metadata = {
  title: 'Terms of service',
  description:
    'Terms for using SocialBot AI, including subscriptions, acceptable use, data ownership and cancellations.',
  alternates: { canonical: '/terms' },
};

export default function Terms() {
  return (
    <LegalPage
      title="Terms of service"
      updated="18 December 2026"
      sections={[
        {
          h: 'The service',
          p: 'SocialBot AI provides a website chat widget, AI answers grounded in content you provide, a live inbox and a lead bank, on a subscription basis.',
        },
        {
          h: 'Your content and data',
          p: 'You own the content you upload and the customer records you collect. You are responsible for having the right to use the content and for the notices and consents shown to your visitors.',
        },
        {
          h: 'Plans, payments and taxes',
          p: 'Plans are billed monthly or annually in Indian rupees. Prices exclude GST, which is added at checkout. Service activates only after payment is confirmed by the payment provider.',
        },
        {
          h: 'Limits',
          p: 'Each plan has allowances for websites, AI sessions, storage, seats and leads. We warn at 80% and 100%. AI answers pause at the limit unless prepaid overage is enabled.',
        },
        {
          h: 'Failed payments and suspension',
          p: 'If renewal fails, a grace period applies, after which the workspace becomes read-only with export access, subject to the retention policy.',
        },
        {
          h: 'Cancellation and refunds',
          p: 'You can cancel at any time; the plan runs to the end of the paid period. Refund terms are shown before checkout.',
        },
        {
          h: 'Acceptable use',
          p: 'Do not use the service for unlawful content, unsolicited bulk messaging, or to collect sensitive data without a lawful basis.',
        },
        {
          h: 'AI output',
          p: 'AI answers are generated from your content and can be wrong. Review your knowledge base, and do not rely on the assistant for medical, legal or financial advice.',
        },
      ]}
    />
  );
}

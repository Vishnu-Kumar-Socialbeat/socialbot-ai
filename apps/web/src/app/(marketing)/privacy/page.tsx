import type { Metadata } from 'next';
import { LegalPage } from '@/components/marketing/legal';

export const metadata: Metadata = {
  title: 'Privacy notice',
  description:
    'How SocialBot AI collects, uses and protects personal data for customers and their website visitors.',
  alternates: { canonical: '/privacy' },
};

export default function Privacy() {
  return (
    <LegalPage
      title="Privacy notice"
      updated="18 December 2026"
      sections={[
        {
          h: 'Who this covers',
          p: 'This notice covers people who use the SocialBot AI dashboard (our customers and their team members) and visitors who chat with a SocialBot AI assistant on a customer’s website. For visitor conversations, the customer decides why and how the data is used, and we process it on their behalf under our agreement with them.',
        },
        {
          h: 'What we collect',
          p: 'Account data: name, work email, phone if provided, company details and billing details needed for invoices. Conversation data: messages, the page the visitor was on, and contact details a visitor chooses to share, for example for a callback. Technical data: hashed IP address and browser information used for security and abuse prevention. We do not collect card numbers; payments are handled by our payment provider.',
        },
        {
          h: 'How we use it',
          p: 'To provide the service, secure accounts, bill subscriptions, prevent abuse, and support customers. Visitor contact details are used for the purpose the visitor agreed to. Marketing messages to visitors require separate consent, which can be withdrawn.',
        },
        {
          h: 'AI processing',
          p: 'Messages are processed by AI providers to generate answers and summaries. Customer content and conversations are not used to train AI models without the customer’s separate written authorisation.',
        },
        {
          h: 'Retention and deletion',
          p: 'Transcripts are kept for the retention period of the customer’s plan, then deleted. Customers can export and delete data. Backups expire on a documented schedule.',
        },
        {
          h: 'Your choices',
          p: 'You can ask the business you chatted with, or us for account data, to access, correct or delete your personal data, and you can withdraw marketing consent at any time.',
        },
        {
          h: 'Contact',
          p: 'Contact details for privacy requests and the grievance officer will be published here before launch.',
        },
      ]}
    />
  );
}

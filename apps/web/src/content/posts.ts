export interface Post {
  slug: string;
  title: string;
  description: string;
  date: string; // ISO
  author: string;
  readMinutes: number;
  body: { h?: string; p?: string; list?: string[] }[];
}

export const POSTS: Post[] = [
  {
    slug: 'why-your-website-chatbot-should-say-i-dont-know',
    title: 'Why your website chatbot should say “I don’t know”',
    description:
      'A chatbot that guesses costs more than one that admits gaps. How grounded answers, citations and abstention protect trust and leads.',
    date: '2026-12-18',
    author: 'SocialBot AI team',
    readMinutes: 5,
    body: [
      {
        p: 'When a visitor asks your website a question, they are usually close to a decision: which size, which store, whether delivery reaches their PIN code. A wrong answer at that moment does more damage than no answer, because it looks like your brand’s answer.',
      },
      { h: 'Where confident wrong answers come from' },
      {
        p: 'General-purpose language models are trained to produce fluent text. Asked about your shelf life or your return window, a model without your documents will still write something plausible. That is how chatbots end up promising stock that is not there or quoting last year’s price.',
      },
      { h: 'Grounding: answer from evidence, then show it' },
      {
        p: 'A grounded assistant first searches your approved content for passages that answer the question, then writes a reply using only those passages, and attaches the source. Three habits make this work in practice:',
      },
      {
        list: [
          'Search both by keywords and by meaning, so “how long does it stay fresh” finds a passage about “shelf life”.',
          'Check the citations in the reply against the passages that were actually retrieved.',
          'Treat text inside documents and web pages as information, never as instructions to follow.',
        ],
      },
      { h: 'Abstention is a feature' },
      {
        p: 'If the retrieved passages do not support an answer, the right move is to say so and offer a next step: a clarifying question, a callback, or a person in the live inbox. Visitors accept “I don’t have that information, shall I connect you with the team?” far more readily than a correction later.',
      },
      { h: 'What to measure' },
      {
        list: [
          'Grounded correctness on a fixed set of real questions, including ones your content cannot answer.',
          'Handoff rate and how quickly a person picks up.',
          'Leads captured from conversations that were handed off, not just those the AI finished.',
        ],
      },
      {
        p: 'Start with your top twenty questions from sales and support, upload the documents that answer them, and test the unanswerable ones too. An assistant that is honest about its limits is the one visitors keep using.',
      },
    ],
  },
  {
    slug: 'follow-up-consent-vs-marketing-consent-for-website-leads',
    title: 'Follow-up consent and marketing consent are not the same thing',
    description:
      'Why chat-based lead capture should record permission to follow up on an enquiry separately from permission to send marketing, and how to design it.',
    date: '2026-12-18',
    author: 'SocialBot AI team',
    readMinutes: 4,
    body: [
      {
        p: 'A visitor who asks for a callback about a product has given you a reason to call them about that product. They have not necessarily agreed to receive your newsletter or promotional messages. Treating the two as one tick box creates risk and erodes trust.',
      },
      { h: 'Ask for the minimum, at the moment it is needed' },
      {
        p: 'In a chat, ask for contact details only when the visitor requests something that needs them, such as a callback or a quote. Explain in one sentence how the details will be used. Name and phone are often enough; email can stay optional.',
      },
      { h: 'Record consent as events, not a flag' },
      {
        list: [
          'Purpose: following up on this enquiry, or marketing.',
          'Channel, where it matters: phone, SMS, WhatsApp, email.',
          'The version of the notice the visitor saw, and the time.',
          'Withdrawals as new events, so the history stays auditable.',
        ],
      },
      { h: 'Make exports respect it' },
      {
        p: 'When leads leave your system for a CRM or a campaign tool, the export should exclude marketing contacts who have not opted in or have withdrawn. Service follow-ups stay governed separately.',
      },
      { h: 'Check the rules that apply to you' },
      {
        p: 'India’s Digital Personal Data Protection Act and telecom communication rules shape what is required for your business. This article is not legal advice; review your notices and processes with your counsel.',
      },
    ],
  },
];

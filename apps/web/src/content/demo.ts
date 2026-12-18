/**
 * PUBLIC DEMO DATA — fictional businesses, people and numbers used only by the interactive demos on the
 * marketing site. Demos run entirely in the browser and never call write APIs or touch tenant data.
 */

export type Industry = 'dairy' | 'realestate' | 'ecommerce';

export interface DemoKnowledge {
  id: string;
  title: string;
  text: string;
  keywords: string[];
}

export interface DemoIndustry {
  id: Industry;
  label: string;
  brand: string;
  page: { url: string; title: string };
  proactive: string;
  suggestions: string[];
  knowledge: DemoKnowledge[];
  dealers?: { name: string; area: string; pin: string; updated: string }[];
}

export const INDUSTRIES: Record<Industry, DemoIndustry> = {
  dairy: {
    id: 'dairy',
    label: 'Dairy & FMCG',
    brand: 'Meadowfresh (fictional)',
    page: { url: 'meadowfresh.example/products/toned-milk', title: 'Toned Milk 500 ml' },
    proactive: 'Looking for Meadowfresh milk near you? I can check stores by PIN code.',
    suggestions: [
      'Where can I buy toned milk near 600020?',
      'What is the shelf life of toned milk?',
      'Is the paneer made with vegetarian rennet?',
    ],
    knowledge: [
      {
        id: 'faq-shelf',
        title: 'Product FAQ.pdf · p.2',
        text: 'Toned Milk 500 ml stays fresh for 2 days when refrigerated below 4°C. Once opened, use within 24 hours.',
        keywords: ['shelf', 'life', 'fresh', 'expiry', 'last', 'store', 'refrigerat'],
      },
      {
        id: 'faq-fat',
        title: 'Nutrition sheet.docx',
        text: 'Toned Milk contains 3.0% fat and 8.5% SNF per 100 ml.',
        keywords: ['fat', 'snf', 'nutrition', 'calorie', 'protein'],
      },
    ],
    dealers: [
      { name: 'Example Mart, Adyar', area: 'Adyar, Chennai', pin: '600020', updated: 'Updated 2 days ago' },
      {
        name: 'Sample Stores, T Nagar',
        area: 'T Nagar, Chennai',
        pin: '600017',
        updated: 'Updated 5 days ago',
      },
    ],
  },
  realestate: {
    id: 'realestate',
    label: 'Real estate',
    brand: 'Northwind Homes (fictional)',
    page: { url: 'northwind.example/projects/tower-a', title: 'Tower A · 2 & 3 BHK' },
    proactive: 'Have questions about Tower A? I can share floor plans or book a site visit.',
    suggestions: [
      'What sizes are the 2 BHK units?',
      'Is Tower A RERA registered?',
      'Can I book a site visit this Saturday?',
    ],
    knowledge: [
      {
        id: 'brochure-size',
        title: 'Tower A brochure.pdf · p.4',
        text: '2 BHK units in Tower A range from 1,050 to 1,180 sq ft carpet area. 3 BHK units range from 1,420 to 1,560 sq ft.',
        keywords: ['size', 'sq', 'area', 'carpet', 'bhk', 'big'],
      },
      {
        id: 'brochure-amen',
        title: 'Tower A brochure.pdf · p.7',
        text: 'Amenities include a clubhouse, 25 m pool, children’s play area and covered parking for every unit.',
        keywords: ['amenit', 'pool', 'club', 'parking', 'gym'],
      },
    ],
  },
  ecommerce: {
    id: 'ecommerce',
    label: 'E-commerce & D2C',
    brand: 'Kitebird Apparel (fictional)',
    page: { url: 'kitebird.example/products/linen-shirt', title: 'Linen Shirt — Sage' },
    proactive: 'Not sure about the fit? I can help you pick a size.',
    suggestions: ['What is your return policy?', 'How do I pick my size?', 'Do you deliver to Kochi?'],
    knowledge: [
      {
        id: 'policy-returns',
        title: 'Returns policy (website page)',
        text: 'Unworn items with tags can be returned within 15 days of delivery. Refunds go to the original payment method within 5–7 working days.',
        keywords: ['return', 'refund', 'exchange'],
      },
      {
        id: 'guide-size',
        title: 'Size guide.md',
        text: 'Measure your chest at the fullest point. 38–40 in is M, 40–42 in is L, 42–44 in is XL. Linen shirts have a relaxed fit.',
        keywords: ['size', 'fit', 'measure', 'chest'],
      },
    ],
  },
};

export interface DemoLead {
  id: string;
  name: string;
  city: string;
  product: string;
  source: string;
  score: number;
  signals: { signal: string; points: number }[];
  status: 'new' | 'contacted' | 'qualified';
  short: string;
  detailed: { needs: string; questions: string; next: string; open: string };
  consent: { followup: boolean; marketing: boolean };
  when: string;
}

export const DEMO_LEADS: DemoLead[] = [
  {
    id: 'L-1042',
    name: 'Priya S. (fictional)',
    city: 'Chennai 600020',
    product: 'Toned Milk 500 ml',
    source: '/products/toned-milk',
    score: 100,
    signals: [
      { signal: 'Callback requested', points: 40 },
      { signal: 'Purchase intent', points: 30 },
      { signal: 'Product specified', points: 15 },
      { signal: 'Contact provided', points: 15 },
    ],
    status: 'new',
    short: 'Wants a daily 2-litre supply in Adyar; asked for a callback about subscriptions.',
    detailed: {
      needs: 'Daily home delivery of toned milk, about 2 litres, for a family of five.',
      questions: 'Asked whether subscriptions can be paused during travel.',
      next: 'Call back after 6 pm to explain subscription options.',
      open: 'Subscription pause policy is not in the knowledge base.',
    },
    consent: { followup: true, marketing: false },
    when: '2 min ago',
  },
  {
    id: 'L-1041',
    name: 'Arjun M. (fictional)',
    city: 'Bengaluru',
    product: 'Tower A · 3 BHK',
    source: '/projects/tower-a',
    score: 70,
    signals: [
      { signal: 'Purchase intent', points: 30 },
      { signal: 'Product specified', points: 15 },
      { signal: 'Contact provided', points: 15 },
      { signal: 'Callback requested', points: 0 },
    ],
    status: 'contacted',
    short: 'Comparing 3 BHK sizes; wants the floor plan by email.',
    detailed: {
      needs: '3 BHK for a family moving in within 6 months.',
      questions: 'Carpet area, parking, distance to the metro.',
      next: 'Send the floor plan PDF and offer a Saturday site visit.',
      open: 'Metro distance was not answered (not in approved content).',
    },
    consent: { followup: true, marketing: true },
    when: '18 min ago',
  },
  {
    id: 'L-1040',
    name: 'Fatima K. (fictional)',
    city: 'Kochi',
    product: 'Linen Shirt — Sage',
    source: '/products/linen-shirt',
    score: 30,
    signals: [
      { signal: 'Product specified', points: 15 },
      { signal: 'Contact provided', points: 15 },
    ],
    status: 'new',
    short: 'Asked about delivery to Kochi and size L; left an email for restock alerts.',
    detailed: {
      needs: 'Size L in Sage colour.',
      questions: 'Delivery time to Kochi.',
      next: 'Notify when size L is back in stock.',
      open: 'None.',
    },
    consent: { followup: true, marketing: false },
    when: '1 h ago',
  },
];

export const DEMO_FILES = [
  { name: 'Product FAQ.pdf', size: '1.2 MB', kind: 'PDF', chunks: 38 },
  { name: 'Nutrition sheet.docx', size: '240 KB', kind: 'DOCX', chunks: 12 },
  { name: 'Store list scan.jpg', size: '860 KB', kind: 'Image · OCR', chunks: 9 },
  { name: 'Returns & delivery', size: 'Web page', kind: 'URL', chunks: 6 },
];

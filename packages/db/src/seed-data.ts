/**
 * Seed data. Plans mirror BRD v2.0 §4 and are flagged as PROPOSED (D-008).
 * Demo tenants are fictional and clearly labelled; they are never shown as customers or testimonials.
 */
const MB = 1024 * 1024;
const GB = 1024 * MB;
const annual = (monthlyRupees: number) => Math.round(monthlyRupees * 12 * 0.85) * 100; // 15% proposed annual discount

export const PLAN_SEED = [
  {
    id: 'starter',
    name: 'Starter',
    description: 'One website, grounded AI answers, live inbox and a lead bank.',
    priceMonthlyPaise: 4_999_00,
    priceAnnualPaise: annual(4_999),
    isContactSales: false,
    sortOrder: 1,
    features: ['Branding, FAQs, knowledge base and live inbox', 'Basic OCR', 'CSV lead export'],
    entitlements: {
      websites: 1,
      ai_sessions: 1_000,
      storage_bytes: 100 * MB,
      seats: 2,
      leads: 500,
      retention_days: 90,
      'feature.ocr': 1,
      'feature.ocr_advanced': 0,
      'feature.advanced_triggers': 0,
      'feature.routing': 0,
      'feature.crm_webhooks': 0,
      'feature.white_label': 0,
      'feature.sso': 0,
    },
  },
  {
    id: 'growth',
    name: 'Growth',
    description: 'Up to three websites, advanced triggers and routing.',
    priceMonthlyPaise: 14_999_00,
    priceAnnualPaise: annual(14_999),
    isContactSales: false,
    sortOrder: 2,
    features: ['Everything in Starter', 'Advanced OCR, triggers and routing', 'Selected CRM / webhooks'],
    entitlements: {
      websites: 3,
      ai_sessions: 5_000,
      storage_bytes: 1 * GB,
      seats: 10,
      leads: 5_000,
      retention_days: 180,
      'feature.ocr': 1,
      'feature.ocr_advanced': 1,
      'feature.advanced_triggers': 1,
      'feature.routing': 1,
      'feature.crm_webhooks': 1,
      'feature.white_label': 0,
      'feature.sso': 0,
    },
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    description: 'Ten websites, higher limits, custom integrations. Starting price.',
    priceMonthlyPaise: 39_999_00,
    priceAnnualPaise: annual(39_999),
    isContactSales: true,
    sortOrder: 3,
    features: ['Everything in Growth', 'Custom CRM integrations', 'Optional white label and SSO'],
    entitlements: {
      websites: 10,
      ai_sessions: 20_000,
      storage_bytes: 10 * GB,
      seats: 30,
      leads: null, // fair use, contractual
      retention_days: 365,
      'feature.ocr': 1,
      'feature.ocr_advanced': 1,
      'feature.advanced_triggers': 1,
      'feature.routing': 1,
      'feature.crm_webhooks': 1,
      'feature.white_label': 1,
      'feature.sso': 1,
    },
  },
] as const;

export const DEMO_TENANTS = [
  {
    id: '00000000-0000-4000-8000-00000000d001',
    name: 'Meadowfresh Dairy (fictional demo)',
    slug: 'demo-meadowfresh',
    industry: 'FMCG / Dairy',
    website: 'https://meadowfresh.example',
    ownerEmail: 'owner@meadowfresh.example',
    ownerName: 'Demo Owner (Meadowfresh)',
    botPublicId: 'bot_demo_meadowfresh',
    botName: 'Meadow Assistant',
    products: [
      { sku: 'MF-TM-500', name: 'Toned Milk 500 ml', category: 'Milk' },
      { sku: 'MF-CURD-400', name: 'Fresh Curd 400 g', category: 'Curd' },
      { sku: 'MF-PANEER-200', name: 'Malai Paneer 200 g', category: 'Paneer' },
    ],
    dealers: [
      {
        name: 'Example Mart Adyar (fictional)',
        address: '12 Example Street, Adyar',
        city: 'Chennai',
        pinCode: '600020',
        skus: ['MF-TM-500', 'MF-CURD-400'],
      },
      {
        name: 'Sample Stores T Nagar (fictional)',
        address: '4 Sample Road, T Nagar',
        city: 'Chennai',
        pinCode: '600017',
        skus: ['MF-TM-500', 'MF-PANEER-200'],
      },
    ],
  },
  {
    id: '00000000-0000-4000-8000-00000000d002',
    name: 'Northwind Realty (fictional demo)',
    slug: 'demo-northwind',
    industry: 'Real estate',
    website: 'https://northwind-realty.example',
    ownerEmail: 'owner@northwind.example',
    ownerName: 'Demo Owner (Northwind)',
    botPublicId: 'bot_demo_northwind',
    botName: 'Northwind Homes Assistant',
    products: [{ sku: 'NW-2BHK-A', name: '2 BHK, Tower A', category: 'Apartment' }],
    dealers: [],
  },
] as const;

/** Original marketing copy for SEO landing pages. Claims must match R1 scope (see docs/STATUS.md launch review). */
export interface Section {
  h: string;
  p?: string;
  bullets?: string[];
}
export interface LandingPage {
  path: string;
  eyebrow: string;
  title: string; // <title>
  description: string; // meta description
  h1: string;
  intro: string;
  sections: Section[];
  related: string[];
}

export const PAGES: Record<string, LandingPage> = {
  '/features/ai-chatbot': {
    path: '/features/ai-chatbot',
    eyebrow: 'AI chatbot',
    title: 'AI Chatbot That Answers From Your Own Content',
    description:
      'A website AI chatbot that answers only from documents, FAQs and pages you approve, shows its sources, and hands off to your team when it is unsure.',
    h1: 'An AI chatbot that answers from your content, and admits when it can’t',
    intro:
      'Most chatbot complaints come from confident wrong answers. SocialBot AI retrieves passages from the knowledge you approve, writes a reply from those passages only, and attaches the source. If the evidence is thin, it asks a clarifying question or offers a person.',
    sections: [
      {
        h: 'How a reply is produced',
        bullets: [
          'The visitor’s message and the current page title and category are checked.',
          'Your knowledge base is searched with both keyword and meaning-based search, limited to your workspace and bot.',
          'The best passages are passed to the language model with instructions to use nothing else.',
          'Citations in the reply are checked against the passages before the answer is shown.',
          'The reply streams to the visitor and is saved to the transcript with its sources.',
        ],
      },
      {
        h: 'Guardrails that matter for business',
        bullets: [
          'No invented prices, stock levels or medical claims.',
          'Text inside uploaded files and web pages is treated as information, never as instructions.',
          'Store and dealer lookups use only records you mark as approved, with their last-updated date.',
          'The assistant tells visitors it is an AI.',
        ],
      },
      {
        h: 'Page-aware, not intrusive',
        p: 'You can set prompts for specific pages or product categories, with delays, scroll depth, business hours and cooldowns. A dismissed prompt stays dismissed, and prompts never cover key mobile buttons.',
      },
      {
        h: 'Languages',
        p: 'The assistant replies in the language the visitor writes in. Before launch we test English, Hindi and Tamil against a set of answerable and unanswerable questions; results for other languages depend on your content and the AI provider.',
      },
    ],
    related: ['/features/knowledge-base', '/features/live-chat', '/features/lead-generation'],
  },
  '/features/live-chat': {
    path: '/features/live-chat',
    eyebrow: 'Live chat',
    title: 'Live Chat Inbox With AI-to-Human Handoff',
    description:
      'A live chat inbox for sales and support teams: assignment, presence, internal notes, canned replies and a clean handoff from AI to a person.',
    h1: 'Live chat for the moments a person should answer',
    intro:
      'AI handles the routine questions. Your team gets the conversations that need judgement: a large order, a complaint, a site visit. The inbox shows who is talking to whom, and the AI never talks over your agent.',
    sections: [
      {
        h: 'What agents get',
        bullets: [
          'Real-time conversations with typing indicators and unread counts',
          'Assignment, queues and presence so chats reach someone who is online',
          'Internal notes that visitors never see',
          'Tags and canned replies for common answers',
          'Full transcript, including what the AI said and the sources it used',
        ],
      },
      {
        h: 'Handoff without double replies',
        p: 'Conversations move through clear states: new, AI active, waiting for a human, human active, resolved and reopened. Taking over is a single, recorded step. While a person owns the chat, the AI does not send messages until the agent releases it.',
      },
      {
        h: 'When nobody is online',
        p: 'Outside business hours the widget does not promise an instant reply. Visitors can leave a callback request with only the details needed, and it arrives in the lead bank with the conversation attached.',
      },
    ],
    related: ['/features/ai-chatbot', '/features/lead-generation', '/solutions/real-estate'],
  },
  '/features/lead-generation': {
    path: '/features/lead-generation',
    eyebrow: 'Lead generation',
    title: 'Website Lead Generation With Summaries and Consent',
    description:
      'Capture leads from website chat with full transcripts, short and detailed summaries, an explained intent score and separate consent for follow-up and marketing.',
    h1: 'Leads that arrive with context, not just a phone number',
    intro:
      'A name and number tell sales very little. Each SocialBot AI lead carries the page the visitor came from, what they asked, what was answered, what is still open, and what they agreed to.',
    sections: [
      {
        h: 'What every lead includes',
        bullets: [
          'Name, phone, email, city, area or PIN code, when the visitor provides them',
          'Product or service of interest and the source page, with campaign tags',
          'The complete transcript',
          'A one-line summary for list views and a detailed summary: needs, questions, next step and unresolved items',
          'Status, owner and timestamps',
        ],
      },
      {
        h: 'An intent score you can explain',
        p: 'Scores start from simple, published rules: a callback request, explicit purchase intent, a named product and provided contact details each add points, capped at 100. Every score shows which signals produced it. Scores never use sensitive personal traits.',
      },
      {
        h: 'Consent kept separate',
        p: 'Permission to follow up on an enquiry and permission to receive marketing are different things, and they are stored separately with the notice version and time. Withdrawn or missing marketing consent blocks that contact from marketing exports.',
      },
      {
        h: 'Exports your team can trust',
        p: 'Permitted roles can export leads to CSV. Exports are logged, delivered through short-lived links, and protected against spreadsheet formula injection.',
      },
    ],
    related: ['/features/live-chat', '/solutions/ecommerce', '/solutions/real-estate'],
  },
  '/features/knowledge-base': {
    path: '/features/knowledge-base',
    eyebrow: 'Knowledge base',
    title: 'AI Knowledge Base From PDFs, Docs, FAQs and Web Pages',
    description:
      'Build your chatbot’s knowledge from PDF, DOCX, Markdown, images with OCR, FAQs and approved web pages. Versioned, scanned and searchable with citations.',
    h1: 'Your documents, turned into answers you can check',
    intro:
      'Upload what your team already uses: brochures, product sheets, policies, store lists and FAQs. SocialBot AI scans each file, extracts the text, splits it into passages and indexes them for search. You can see and correct what was extracted.',
    sections: [
      {
        h: 'Supported sources',
        bullets: [
          'PDF and Word (DOCX) documents',
          'Markdown files',
          'PNG, JPG and WebP images, read with OCR',
          'FAQ entries written in the dashboard',
          'Web pages you approve, crawled within the scope you set',
        ],
      },
      {
        h: 'Safe by default',
        p: 'Uploads go to a quarantine area first. File types are checked by their content, not just the extension, sizes and page counts are limited, and files are scanned for malware before extraction. URL crawling refuses private network addresses and unsafe redirects.',
      },
      {
        h: 'Versioned and reversible',
        p: 'Each upload creates a new version. A source only goes live when its index is complete, so visitors never see a half-processed document. Deleting a source removes it from answers immediately.',
      },
      {
        h: 'Test before you publish',
        p: 'Ask questions in the test console and see exactly which passages were used. Edit extracted text where OCR or formatting got something wrong.',
      },
    ],
    related: ['/features/ai-chatbot', '/features/customization', '/integrations/wordpress'],
  },
  '/features/customization': {
    path: '/features/customization',
    eyebrow: 'Customization',
    title: 'Customizable Chat Widget: Brand, Colours, Themes',
    description:
      'Make the chat widget look like your brand: logo, avatar, fonts, colours, light and dark themes, launcher position and size, with live previews.',
    h1: 'A chat widget that looks like it belongs on your site',
    intro:
      'Visitors trust what looks familiar. Set the assistant’s name, tone, logo, avatar, colours and typography, preview them on desktop, tablet and mobile, and publish when you are happy.',
    sections: [
      {
        h: 'What you can change',
        bullets: [
          'Logo and avatar (PNG, JPG, WebP or sanitised SVG)',
          'Assistant name, welcome message and tone',
          'Font family, size, weight and line height',
          'Primary, header, background, text, bubble, button and border colours',
          'Light, dark, automatic or custom themes',
          'Corner radius, shadow, launcher position and size',
        ],
      },
      {
        h: 'Readable for everyone',
        p: 'The studio warns you when a colour combination is hard to read. The widget supports keyboard navigation, screen readers, reduced motion and a full-screen mobile layout that respects safe areas and the on-screen keyboard.',
      },
      {
        h: 'Draft, publish, roll back',
        p: 'Changes are saved as drafts. Publishing updates every page where the widget is installed, without touching your code. If something looks wrong, roll back to the previous version.',
      },
    ],
    related: ['/features/ai-chatbot', '/integrations/shopify', '/integrations/wordpress'],
  },
  '/integrations/wordpress': {
    path: '/integrations/wordpress',
    eyebrow: 'WordPress',
    title: 'Add an AI Chatbot to WordPress',
    description:
      'Install SocialBot AI on a WordPress site with one script. Works with any theme, loads asynchronously and does not slow down page rendering.',
    h1: 'Add SocialBot AI to your WordPress site',
    intro:
      'WordPress sites only need one script tag. The loader is small, asynchronous and cached, so it does not block your page from rendering.',
    sections: [
      {
        h: 'Install in three steps',
        bullets: [
          'In your SocialBot AI dashboard, add and verify your domain, then copy the install snippet.',
          'In WordPress, add the snippet before the closing body tag, through your theme’s footer template or a header-and-footer code plugin you already trust.',
          'Open your site and check the dashboard: installation is confirmed automatically when the widget connects.',
        ],
      },
      {
        h: 'Use your WordPress content',
        p: 'Add your important pages to the knowledge base as approved URLs, or upload the PDFs and brochures you link from them. The assistant only uses pages you approve.',
      },
      {
        h: 'Caching and security plugins',
        p: 'If you use a content security policy, allow the widget’s script and frame origins listed in the install guide. Page-caching plugins do not need special settings because the widget loads its configuration separately.',
      },
    ],
    related: ['/features/knowledge-base', '/integrations/shopify', '/features/customization'],
  },
  '/integrations/shopify': {
    path: '/integrations/shopify',
    eyebrow: 'Shopify',
    title: 'Add an AI Chatbot to Shopify',
    description:
      'Add SocialBot AI to your Shopify theme to answer product, sizing and delivery questions and capture leads from shoppers.',
    h1: 'Answer shopper questions on your Shopify store',
    intro:
      'Shoppers ask the same questions before they buy: sizing, delivery, returns. SocialBot AI answers from your policies and product content, and passes buying signals to your team.',
    sections: [
      {
        h: 'Install',
        bullets: [
          'Verify your store domain in the dashboard and copy the snippet.',
          'In Shopify admin, open Online Store, Themes, Edit code, and add the snippet to theme.liquid before the closing body tag.',
          'Optionally pass the template or product type so prompts can target product pages.',
        ],
      },
      {
        h: 'What to add to the knowledge base',
        bullets: [
          'Shipping, returns and exchange policies',
          'Size guides and care instructions',
          'Product FAQs and launch notes',
        ],
      },
      {
        h: 'Product context, not cart scraping',
        p: 'The widget can read the page title and product category you expose. It does not read form fields or checkout data.',
      },
    ],
    related: ['/solutions/ecommerce', '/features/lead-generation', '/integrations/wordpress'],
  },
  '/solutions/ecommerce': {
    path: '/solutions/ecommerce',
    eyebrow: 'E-commerce & D2C',
    title: 'AI Chat for E-commerce and D2C Brands',
    description:
      'Reduce pre-purchase drop-offs with grounded answers on sizing, delivery and returns, find stockists from approved lists, and capture shopper intent.',
    h1: 'Answer the questions that stand between a shopper and checkout',
    intro:
      'D2C and FMCG brands get the same questions every day, across product pages and campaigns. Grounded answers reduce the back-and-forth; stockist lookups send offline buyers to the right store.',
    sections: [
      {
        h: 'Typical uses',
        bullets: [
          'Sizing, ingredients, shelf life and usage questions answered from your product sheets',
          'Delivery and returns answered from your policy pages',
          'Where-to-buy lookups by city or PIN code from your approved dealer list',
          'Bulk or subscription enquiries handed to sales with a summary',
        ],
      },
      {
        h: 'No promises you can’t keep',
        p: 'The assistant does not invent stock or prices. Store results show when the record was last updated and encourage visitors to call ahead. If the directory has no match, the visitor can request a callback.',
      },
      {
        h: 'Measure what matters',
        p: 'Track conversations, AI versus human handling, leads by product and source page, and lead conversion defined as captured leads over eligible sessions. Sales outcomes come from your CRM, not from guesses.',
      },
    ],
    related: ['/integrations/shopify', '/features/lead-generation', '/features/ai-chatbot'],
  },
  '/solutions/real-estate': {
    path: '/solutions/real-estate',
    eyebrow: 'Real estate',
    title: 'AI Chat and Lead Capture for Real Estate',
    description:
      'Answer project questions from brochures, qualify buyers with explained intent scores, and route site-visit requests to your sales team.',
    h1: 'Qualify home buyers while they browse your projects',
    intro:
      'Buyers compare projects late at night and on weekends. SocialBot AI answers from your brochures and approved documents, and gives your sales team a clear picture of who is ready for a site visit.',
    sections: [
      {
        h: 'Typical uses',
        bullets: [
          'Unit sizes, amenities and specifications answered from brochures',
          'Site-visit and callback requests captured with consent',
          'Leads scored on explicit signals and summarised for the sales team',
          'Hand-offs to the right sales person during business hours',
        ],
      },
      {
        h: 'Accuracy for regulated details',
        p: 'Approvals, prices and possession dates change. The assistant only states what is in your current approved documents and points visitors to your team for anything else.',
      },
    ],
    related: ['/features/live-chat', '/features/lead-generation', '/features/knowledge-base'],
  },
};

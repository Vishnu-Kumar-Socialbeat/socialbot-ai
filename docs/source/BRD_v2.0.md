# SocialBot AI | Business Requirements Document
Version 2.0 • Production implementation • Draft for approval
Product owner: Social Beat Technology (proposed)

## 1. Vision and scope
A multi-tenant B2B SaaS platform that combines website live chat, proactive AI sales and support, business knowledge retrieval and consent-aware lead intelligence. Businesses register, pay, configure and deploy a branded agent without custom development. Human agents can take over conversations. The public marketing site explains the workflow interactively. No claim of affiliation with tawk.to; familiar live-chat capabilities are a design benchmark, not verified feature parity.

## 2. Stakeholders and outcomes
Platform owner approves commercial policy; product owner prioritizes requirements; engineering owns reliability and security; finance reconciles subscriptions and refunds; client owner manages data and billing; client supervisors manage agents; sales users follow up leads; visitors receive assistance and control personal information. Success: activation, first successful grounded answer, qualified lead rate, resolution rate, human handoff SLA, MRR, churn and gross margin. Establish baselines in pilot; no guaranteed conversion uplift.

## 3. Customer lifecycle
Discover via SEO landing page → register company and verify email → choose plan → complete payment → provision isolated workspace → upload knowledge/FAQs → configure brand and behavior → verify domain → preview and publish → install snippet → receive chats and leads → review analytics → renew, upgrade or cancel. Failed payments do not activate service. Allow a configurable grace period and read-only export access after expiry, subject to retention policy. Provide clear cancellation and refund terms before checkout.

## 4. Commercial model (proposed, INR excluding GST)
| Allowance | Starter | Growth | Enterprise |
|---|---:|---:|---:|
| Monthly price | 4,999 | 14,999 | 39,999 starting |
| Websites | 1 | 3 | 10 |
| AI sessions/month | 1,000 | 5,000 | 20,000 |
| Knowledge storage | 100 MB | 1 GB | 10 GB |
| Human agent seats | 2 | 10 | 30 |
| Leads/month | 500 | 5,000 | Fair use, contractual |
| Transcript retention | 90 days | 180 days | 365 days configurable |
| Branding, FAQs, RAG, live inbox | Yes | Yes | Yes |
| OCR, advanced triggers, routing | Basic OCR | Advanced | Advanced |
| CRM/webhooks | CSV only | Selected | Custom |
| White label/SSO | No | No | Optional |

Annual discount proposed at 15%; monthly equivalent must be displayed alongside actual annual charge. Define billable AI session as first successful AI answer in a visitor session with 30-minute inactivity timeout, capped at 24 hours and 30 AI replies; further replies start a new billable session after clear notice. Human-only chats do not consume AI sessions. Enforce token, OCR and storage budgets separately; warn at 80/100%, stop AI at limit unless prepaid overage is enabled. Do not silently drop leads: warn before cap and offer upgrade or minimal consented callback fallback within policy. Overage pricing requires measured costs. No unlimited AI usage. Payment gateway fees, taxes, refunds and chargebacks must be reconciled. WhatsApp, premium models and bespoke integrations are separately priced.

## 5. Business requirements and release priorities
| ID | Requirement | Release |
|---|---|---|
| B01 | SEO marketing website, demo, signup and billing | R1 |
| B02 | Tenant isolation, roles, audit and subscription enforcement | R1 |
| B03 | PDF, DOCX, Markdown, images/OCR, FAQ and approved URL ingestion | R1 |
| B04 | Grounded multilingual AI, page-aware proactive engagement | R1 |
| B05 | Brand logo/avatar, typography, custom colors, themes and responsive widget | R1 |
| B06 | Live inbox, presence, assignment, handoff, offline callback | R1 |
| B07 | Lead bank, full transcript, short and detailed summary, CSV | R1 |
| B08 | Product and dealer lookup from approved data | R1 |
| B09 | Analytics, cost controls, billing and platform operations | R1 |
| B10 | CRM webhooks, routing, segmentation and consented exports | R2 |
| B11 | WhatsApp, SSO, white label, advanced scoring | R3 |

## 6. Example: dairy brand pilot
A visitor opens a milk page. The widget offers help finding milk nearby. Visitor supplies city or PIN code; agent queries approved dealer directory, shows verified matches and last update, and never invents stock. Visitor requests callback; bot asks for minimum contact details and explains use. Lead bank stores name, phone, email if supplied, location, product interest, source URL, full conversation, one-line summary, detailed summary, intent signals, consent and assigned owner. Marketing opt-in is separate from enquiry follow-up. A missing directory triggers human escalation. Hudson is an illustrative pilot candidate, not an approved deployment.

## 7. Data and governance
Clients own their business content and customer records under contract. Define controller/processor roles, subprocessors, data residency, retention, deletion, breach response and export rights before launch. Review applicable Indian DPDP requirements and communications rules with counsel; do not claim certification. Marketing consent must be channel-specific where needed, revocable and auditable. No unsolicited campaign automation by default. Sensitive industries require restricted knowledge, disclaimers and escalation. No AI training on customer data without separate authorization. Platform support access is time-limited, approved and audited.

## 8. Revenue and cost planning
Illustrative 20 Starter + 10 Growth + 3 Enterprise customers yields INR 369,967 MRR and INR 4,439,604 annualized gross revenue, before discounts and costs. Model unit economics per tenant: net subscription revenue minus model tokens, embeddings, OCR, storage, bandwidth, payment fees and direct support. Proposed gross margin target 65% after direct costs, to validate in pilot. Track CAC payback and churn after launch. Budget and staffing require estimation from PRD; earlier 12-week MVP is not a production commitment.

## 9. Launch and approval gates
R1: paid pilot with real billing sandbox validation, production security review, tested restore, AI evaluation and monitored support. R2: integration expansion after pilot acceptance. R3: enterprise and channels after demand and compliance review. Proposed staffing: product owner, designer, two full-stack engineers, AI/backend engineer, QA and DevOps shared. Estimate 14–20 weeks for R1 subject to capacity and scope. No live rollout until business, security, finance and client approvals are recorded.

## 10. Risks and decisions
Hallucination → grounded retrieval, abstention and escalation; runaway AI cost → budgets and rate limits; cross-tenant exposure → RLS and adversarial tests; poor widget performance → isolated lazy loader; billing drift → signed webhooks and reconciliation; marketing misuse → consent gates; vendor lock-in → provider adapters; low adoption → assisted pilot. Open decisions: final product name/domain, pricing, payment provider, AI/embedding provider, cloud region, data retention, SLA, pilot client and budget. All commercial numbers, timelines and stack selections are proposals.

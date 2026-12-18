/** Public site configuration. Values come from env; nothing here is a secret. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
export const WIDGET_ORIGIN = (
  process.env.NEXT_PUBLIC_WIDGET_ORIGIN ?? 'https://widget.socialbot.example'
).replace(/\/$/, '');
export const SITE_NAME = 'SocialBot AI';
export const SITE_TAGLINE = 'AI chat, live inbox and lead intelligence for your website';
export const API_INTERNAL = (process.env.API_INTERNAL_ORIGIN ?? 'http://localhost:4000').replace(/\/$/, '');
/** Sales contact for Enterprise enquiries. Unset = no sales CTA is shown (we never invent an address). */
/** True only when the deployment configured where the widget loader is hosted. */
export const WIDGET_ORIGIN_CONFIGURED = !!process.env.NEXT_PUBLIC_WIDGET_ORIGIN;
export const SALES_EMAIL = process.env.NEXT_PUBLIC_SALES_EMAIL?.trim() || null;

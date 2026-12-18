# Website widget

## How it works

1. The customer adds one script tag. The loader (`loader.js`, ~2.4 KB gzipped) calls `POST /v1/widget/session` from their page. The browser sets the `Origin` header; the API answers only if that exact host is a **verified domain** of a **live** assistant on an **active** plan.
2. The API returns a 15-minute signed token scoped to the tenant, assistant, visitor session and origin.
3. The launcher is drawn in a shadow root (no CSS clashes). The chat opens in a sandboxed iframe on the widget origin (`frame.html`). Only the token, the public appearance and the page URL/title cross the `postMessage` bridge; both sides validate origin, source and message schema.
4. The frame calls the API with the token (`Authorization: Bearer`). Answers stream as Server-Sent Events and are stored with sequence numbers; a reload in the same tab restores the conversation.

Visitor and conversation ids are kept in `sessionStorage` (per tab, cleared when the tab closes), so no consent banner is needed for them. Page URLs are stripped of query values except `utm_*` and of fragments before storage.

## Install snippet

```html
<script async src="https://WIDGET_ORIGIN/loader.js" data-bot="bot_XXXXXXXX"></script>
```

Next.js: `<Script src="https://WIDGET_ORIGIN/loader.js" data-bot="bot_…" strategy="afterInteractive" />`. The portal will generate per-platform snippets (M3 studio).

JavaScript API (optional): `SocialBot.open()`, `SocialBot.close()`, `SocialBot.setPageContext({ url, title })`, `SocialBot.destroy()`. Route changes made with `history.pushState`/`replaceState` are reported automatically.

## Customer Content-Security-Policy

If the customer site sends a CSP, add:

```
script-src  https://WIDGET_ORIGIN;
frame-src   https://WIDGET_ORIGIN;
connect-src https://API_ORIGIN;
img-src     https://API_ORIGIN;   # uploaded avatar on the chat button
```

## Logo and avatar images

Uploaded in the portal (PNG, JPG or WebP, 2 MB max; SVG refused). The API scans the file, decodes it, auto-rotates, resizes (avatar 256 × 256 crop, logo within 480 × 128) and re-encodes to WebP, which drops EXIF/GPS and any non-pixel content. Public URL: `GET /v1/widget/assets/<public bot id>/<asset id>`, served only while the assistant is live, with `nosniff`, `cross-origin-resource-policy: cross-origin` and a one-year immutable cache (a new upload gets a new id).

## Hosting the widget (CDN)

Build: `WIDGET_API_ORIGIN=https://API_ORIGIN NODE_ENV=production pnpm --filter @socialbot/widget build` → `apps/widget/dist/`. The CDN must send the same headers as `apps/widget/scripts/serve.mjs`:

| File                    | Headers                                                                                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loader.js`             | `content-type: text/javascript`, `cache-control: public, max-age=300`, `access-control-allow-origin: *`, `x-content-type-options: nosniff`                                                                                                               |
| `frame.html`            | `content-security-policy: default-src 'none'; script-src 'self'; style-src 'self'; connect-src https://API_ORIGIN; img-src 'self' data: https://API_ORIGIN; base-uri 'none'; form-action 'none'; frame-ancestors https:`, `referrer-policy: no-referrer` |
| `frame.js`, `frame.css` | `cache-control: public, max-age=3600`, `x-content-type-options: nosniff`                                                                                                                                                                                 |

Short cache on `loader.js` lets fixes reach every site without a reinstall; appearance changes never need a rebuild because they come from the API on each session.

## Local run

```
pnpm --filter @socialbot/widget dev      # builds and serves on :4100 (WIDGET_ORIGIN)
```

Local/CI allow `http://` and ports for verified hosts (e.g. `127.0.0.1`); staging and production require HTTPS on the default port and refuse IP addresses as domains.

'use client';
import { useState } from 'react';
import { WIDGET_ORIGIN } from '@/lib/site';

const BOT = 'bot_demo_meadowfresh';

const SNIPPETS: Record<string, { label: string; lang: string; code: string; note: string }> = {
  html: {
    label: 'HTML / PHP',
    lang: 'html',
    note: 'Paste before the closing </body> tag on every page.',
    code: `<script async src="${WIDGET_ORIGIN}/loader.js"\n  data-bot="${BOT}"></script>`,
  },
  wordpress: {
    label: 'WordPress',
    lang: 'html',
    note: 'Add via your theme footer or a header/footer code plugin. The loader is async and does not block rendering.',
    code: `<!-- Appearance → Theme File Editor → footer.php, before </body> -->\n<script async src="${WIDGET_ORIGIN}/loader.js"\n  data-bot="${BOT}"></script>`,
  },
  shopify: {
    label: 'Shopify',
    lang: 'liquid',
    note: 'Online Store → Themes → Edit code → layout/theme.liquid, before </body>.',
    code: `<script async src="${WIDGET_ORIGIN}/loader.js"\n  data-bot="${BOT}"\n  data-page-category="{{ template.name }}"></script>`,
  },
  nextjs: {
    label: 'Next.js',
    lang: 'tsx',
    note: 'In app/layout.tsx. Route changes are picked up automatically; call setPageContext for product metadata.',
    code: `import Script from 'next/script';\n\n<Script\n  src="${WIDGET_ORIGIN}/loader.js"\n  data-bot="${BOT}"\n  strategy="lazyOnload"\n/>`,
  },
  react: {
    label: 'React SPA',
    lang: 'ts',
    note: 'Load once at app start; update page context on route change.',
    code: `const s = document.createElement('script');\ns.async = true;\ns.src = '${WIDGET_ORIGIN}/loader.js';\ns.dataset.bot = '${BOT}';\ndocument.body.appendChild(s);\n\n// on route change\nwindow.SocialBot?.setPageContext({ title: document.title });`,
  },
};

export function InstallDemo() {
  const [tab, setTab] = useState('html');
  const [copied, setCopied] = useState(false);
  const s = SNIPPETS[tab]!;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(s.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div>
      <div role="tablist" aria-label="Platform" className="flex flex-wrap gap-2">
        {Object.entries(SNIPPETS).map(([k, v]) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${tab === k ? 'border-blue bg-blue-soft text-blue' : 'border-line text-ink-2 hover:text-ink'}`}
          >
            {v.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="mt-4 overflow-hidden rounded-xl border border-[#1f2742] bg-[#0B1020]">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
          <span className="font-mono text-xs text-white/60">{s.lang}</span>
          <button
            type="button"
            onClick={copy}
            className="rounded-md px-2 py-1 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white"
          >
            {copied ? 'Copied ✓' : 'Copy'}
          </button>
        </div>
        <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-[#dbe4ff]">
          <code>{s.code}</code>
        </pre>
      </div>
      <p className="mt-3 text-sm text-ink-3">
        {s.note} The bot ID is public; only verified domains can start chats.
      </p>
      <span className="sr-only" aria-live="polite">
        {copied ? 'Snippet copied to clipboard' : ''}
      </span>
    </div>
  );
}

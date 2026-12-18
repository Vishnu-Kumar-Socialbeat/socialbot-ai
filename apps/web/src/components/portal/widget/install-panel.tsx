'use client';
import { useState } from 'react';
import { Alert } from '@/components/ui/form';
import { CopyButton } from './copy-button';

type Platform = 'html' | 'wordpress' | 'shopify' | 'nextjs' | 'react' | 'builders';

export function InstallPanel({
  publicId,
  widgetOrigin,
  published,
}: {
  publicId: string;
  widgetOrigin: string | null;
  published: boolean;
}) {
  const [platform, setPlatform] = useState<Platform>('html');
  if (!widgetOrigin)
    return (
      <Alert tone="info">
        Install snippets are not available on this environment yet: the widget hosting address
        (NEXT_PUBLIC_WIDGET_ORIGIN) is not configured.
      </Alert>
    );

  const tag = `<script async src="${widgetOrigin}/loader.js" data-bot="${publicId}"></script>`;
  const guides: Record<Platform, { label: string; steps: string[]; code: string }> = {
    html: {
      label: 'HTML / PHP',
      steps: [
        'Paste this just before the closing </body> tag on every page (or in your shared footer template).',
      ],
      code: tag,
    },
    wordpress: {
      label: 'WordPress',
      steps: [
        "Use your theme's footer scripts setting, or a header-and-footer code plugin you already trust.",
        'Paste the snippet into the footer (body end) section and save. Clear any page cache plugin.',
      ],
      code: tag,
    },
    shopify: {
      label: 'Shopify',
      steps: [
        'Online Store → Themes → … → Edit code → layout/theme.liquid.',
        'Paste the snippet just before </body> and save.',
      ],
      code: tag,
    },
    nextjs: {
      label: 'Next.js',
      steps: ['Add this to your root layout (app/layout.tsx), inside <body>.'],
      code: `import Script from 'next/script';\n\n<Script\n  src="${widgetOrigin}/loader.js"\n  data-bot="${publicId}"\n  strategy="afterInteractive"\n/>`,
    },
    react: {
      label: 'React / Vue / Angular',
      steps: [
        'Paste the snippet into public/index.html (or index.html) before </body>.',
        'Route changes are detected automatically. You can also call window.SocialBot.setPageContext().',
      ],
      code: tag,
    },
    builders: {
      label: 'Webflow / Wix',
      steps: [
        'Webflow: Project settings → Custom code → Footer code. Wix: Settings → Custom code → Body - end.',
        'Paste the snippet, apply it to all pages and publish your site.',
      ],
      code: tag,
    },
  };
  const g = guides[platform];

  return (
    <div className="max-w-3xl space-y-6">
      {!published && (
        <Alert tone="info">
          Publish the widget first. Until then the snippet loads nothing on your site.
        </Alert>
      )}
      <p className="text-sm text-ink-3">
        The chat appears only on verified domains. Design changes go live when you publish, without
        reinstalling.
      </p>
      <div role="group" aria-label="Platform" className="flex flex-wrap gap-2">
        {(Object.keys(guides) as Platform[]).map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={platform === p}
            onClick={() => setPlatform(p)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${platform === p ? 'border-blue bg-blue-soft text-blue' : 'border-line text-ink-2 hover:bg-bg-soft'}`}
          >
            {guides[p].label}
          </button>
        ))}
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
        {g.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <div className="card overflow-hidden">
        <pre className="overflow-x-auto bg-ink p-4 text-xs leading-relaxed text-white">
          <code>{g.code}</code>
        </pre>
        <div className="flex justify-end p-2">
          <CopyButton text={g.code} label="Copy install snippet" />
        </div>
      </div>
      <details className="rounded-xl border border-line p-4 text-sm">
        <summary className="cursor-pointer font-medium text-ink">
          My site uses a Content-Security-Policy
        </summary>
        <p className="mt-2 text-ink-2">Allow these sources in your policy:</p>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-bg-soft p-3 text-xs">
          {`script-src  ${widgetOrigin};\nframe-src   ${widgetOrigin};\nconnect-src ${process.env.NEXT_PUBLIC_API_ORIGIN ?? '(your SocialBot API address)'};\nimg-src     ${process.env.NEXT_PUBLIC_API_ORIGIN ?? '(your SocialBot API address)'};`}
        </pre>
      </details>
    </div>
  );
}

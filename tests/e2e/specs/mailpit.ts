const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://localhost:8025';

/** Polls Mailpit for the newest message to `to` and returns the first link that contains `pathPart`. */
export async function linkFromMail(to: string, pathPart: string, timeoutMs = 10_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const list = (await r.json()) as { messages: { ID: string }[] };
    const first = list.messages?.[0];
    if (first) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${first.ID}`)).json()) as {
        Text: string;
        HTML: string;
      };
      const m = (msg.Text + msg.HTML).match(new RegExp(`https?://[^\\s"'<>]*${pathPart}[^\\s"'<>]*`));
      if (m) return m[0].replace(/&amp;/g, '&');
    }
    await new Promise((res) => setTimeout(res, 300));
  }
  throw new Error(`No mail with ${pathPart} for ${to}`);
}

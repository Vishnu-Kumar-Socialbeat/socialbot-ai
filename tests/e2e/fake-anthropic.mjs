// TEST DOUBLE ONLY. A local stand-in for the Anthropic Messages streaming endpoint so browser tests can
// exercise the real SDK + SSE path without a paid key. It answers with the first sentence of source 1,
// and lead-summary requests with the customer's first line as JSON.
// Usage: node fake-anthropic.mjs 4500, then run the API with ANTHROPIC_BASE_URL=http://127.0.0.1:4500
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 4500);
createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) return res.writeHead(404).end();
    const r = JSON.parse(body);
    const system = (r.system ?? []).map((b) => b.text ?? '').join('\n');
    const m = system.match(/<source id="1"[^>]*>\n([\s\S]*?)\n<\/source>/);
    const first = m ? m[1].replace(/^Q:.*\n?A: /, '').split(/(?<=[.!?])\s/)[0] : null;
    let text = first ? `${first} [1]` : 'NO_ANSWER';
    // Lead summaries: echo the customer's first line back as fixed-shape JSON (no invented facts).
    if (system.startsWith('You summarise a customer chat')) {
      const c = r.messages?.[0]?.content ?? '';
      const user = Array.isArray(c) ? c.map((b) => b.text ?? '').join('\n') : String(c);
      const said = user.match(/^Customer: (.+)$/m)?.[1]?.slice(0, 120) ?? 'Customer chat';
      text = JSON.stringify({
        short: `Customer said: ${said}`,
        needs: [said],
        questions: [],
        nextStep: '',
        unresolved: [],
      });
    }
    const ev = (e, d) => res.write(`event: ${e}\ndata: ${JSON.stringify(d)}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    ev('message_start', {
      type: 'message_start',
      message: {
        id: 'msg_fake',
        type: 'message',
        role: 'assistant',
        model: r.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 50, output_tokens: 1 },
      },
    });
    ev('content_block_start', {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'text', text: '' },
    });
    for (const part of text.match(/.{1,8}/gs))
      ev('content_block_delta', {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: part },
      });
    ev('content_block_stop', { type: 'content_block_stop', index: 0 });
    ev('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 20 },
    });
    ev('message_stop', { type: 'message_stop' });
    res.end();
  });
}).listen(port, '127.0.0.1', () => console.log(`fake anthropic on ${port}`));

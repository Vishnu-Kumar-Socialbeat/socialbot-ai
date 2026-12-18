/**
 * Chat window, served from the widget origin inside a sandboxed iframe. It only trusts messages from
 * its direct parent whose origin matches the origin claim in the session token the parent supplied.
 */
import {
  contrast,
  FONT_STACKS,
  palette,
  parseParentMessage,
  tokenOrigin,
  assetUrl,
  CONSENT_NOTICE,
  type Appearance,
  type FrameToParent,
  type PageInfo,
} from './protocol.js';

interface Citation {
  n: number;
  title: string;
  url: string | null;
}
interface StoredMessage {
  seq: number;
  author: 'visitor' | 'ai' | 'agent' | 'system';
  body: string;
  citations: Citation[] | null;
  clientId: string | null;
}

const state = {
  parentOrigin: '' as string,
  token: '',
  apiOrigin: '',
  bot: '',
  appearance: null as Appearance | null,
  conversationId: null as string | null,
  convState: 'new',
  dealerProducts: null as string[] | null,
  lastSeq: 0,
  rendered: new Set<number>(),
  streaming: false,
  lastTypingSent: 0,
  busy: false,
  refreshWaiters: [] as ((ok: boolean) => void)[],
};

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const log = () => $<HTMLDivElement>('#log');
const input = () => $<HTMLTextAreaElement>('#input');
const sendBtn = () => $<HTMLButtonElement>('#send');
const status = () => $<HTMLDivElement>('#status');

function toParent(m: FrameToParent) {
  if (state.parentOrigin) window.parent.postMessage(m, state.parentOrigin);
}

/* ------------------------------------------------------------------ messages from the parent */

window.addEventListener('message', (e) => {
  if (e.source !== window.parent) return;
  const m = parseParentMessage(e.data);
  if (!m) return;
  if (m.type === 'init') {
    // First contact fixes the parent origin; it must match the origin the API signed into the token.
    if (state.parentOrigin || tokenOrigin(m.token) !== e.origin) return;
    state.parentOrigin = e.origin;
    state.token = m.token;
    state.apiOrigin = m.apiOrigin;
    state.bot = m.bot;
    state.appearance = m.appearance;
    state.conversationId = m.conversationId;
    state.dealerProducts = m.dealerProducts ?? null;
    $('#dealers').hidden = !state.dealerProducts;
    applyAppearance(m.appearance);
    void restore().then(() => sendContext(m.page));
    return;
  }
  if (e.origin !== state.parentOrigin) return;
  if (m.type === 'token') {
    if (tokenOrigin(m.token) !== state.parentOrigin) return;
    state.token = m.token;
    state.refreshWaiters.splice(0).forEach((w) => w(true));
  } else if (m.type === 'page') void sendContext(m.page);
  else if (m.type === 'opened') input().focus();
});

/* ------------------------------------------------------------------ appearance */

function applyAppearance(a: Appearance) {
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const paint = () => {
    const p = palette(a, dark.matches);
    const r = document.documentElement.style;
    r.setProperty('--primary', p.primary);
    r.setProperty('--primary-text', p.primaryText);
    r.setProperty('--bg', p.background);
    r.setProperty('--text', p.text);
    r.setProperty('--bot', p.botBubble);
    r.setProperty('--bot-text', p.botBubbleText);
    r.setProperty('--radius', `${a.radius}px`);
    r.setProperty('--font', FONT_STACKS[a.fontFamily]);
    r.setProperty('--size', `${a.fontSize}px`);
    // Keep text readable even if the brand colours are low-contrast.
    if (contrast(p.primary, p.primaryText) < 4.5)
      r.setProperty(
        '--primary-text',
        contrast(p.primary, '#ffffff') >= contrast(p.primary, '#000000') ? '#ffffff' : '#000000',
      );
  };
  paint();
  if (a.theme === 'auto') dark.addEventListener('change', paint);
  $('#title').textContent = a.displayName;
  const logo = assetUrl(state.apiOrigin, state.bot, a.logoAssetId);
  if (logo) {
    const img = document.createElement('img');
    img.src = logo;
    img.alt = ''; // decorative: the assistant's name is the heading next to it
    img.className = 'logo';
    img.decoding = 'async';
    img.addEventListener('error', () => img.remove());
    $('#title').parentElement!.before(img);
  }
  $('#disclosure').textContent = a.aiDisclosure;
  document.title = `Chat with ${a.displayName}`;
  $('#app').hidden = false;
  addBubble('ai', a.welcome, null, { welcome: true });
}

/* ------------------------------------------------------------------ rendering */

function addBubble(
  author: StoredMessage['author'],
  text: string,
  citations: Citation[] | null,
  opts: { welcome?: boolean; pending?: boolean } = {},
) {
  const row = document.createElement('div');
  row.className = `msg ${author === 'visitor' ? 'me' : author}`;
  const who = document.createElement('span');
  who.className = 'sr-only';
  who.textContent =
    author === 'visitor'
      ? 'You: '
      : author === 'agent'
        ? 'Team member: '
        : author === 'system'
          ? 'Notice: '
          : `${state.appearance?.displayName ?? 'Assistant'}: `;
  const body = document.createElement('div');
  body.className = 'bubble';
  body.textContent = text;
  if (opts.pending) {
    body.setAttribute('aria-busy', 'true');
    body.classList.add('typing');
  }
  row.append(who, body);
  if (citations?.length) row.append(renderCitations(citations));
  if (opts.welcome) row.dataset.welcome = '1';
  log().append(row);
  log().scrollTop = log().scrollHeight;
  return { row, body };
}

function renderCitations(c: Citation[]) {
  const box = document.createElement('div');
  box.className = 'sources';
  const label = document.createElement('span');
  label.textContent = 'Sources: ';
  box.append(label);
  c.forEach((s, i) => {
    let el: HTMLElement;
    const safe = s.url && /^https?:\/\//i.test(s.url) ? s.url : null;
    if (safe) {
      const a = document.createElement('a');
      a.href = safe;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      el = a;
    } else el = document.createElement('span');
    el.textContent = `[${s.n}] ${s.title}`;
    box.append(el);
    if (i < c.length - 1) box.append(document.createTextNode(' · '));
  });
  return box;
}

function setBusy(b: boolean) {
  state.busy = b;
  sendBtn().disabled = b;
  input().setAttribute('aria-disabled', String(b));
}

function announce(text: string) {
  status().textContent = '';
  setTimeout(() => (status().textContent = text), 30);
}

/* ------------------------------------------------------------------ API */

function refreshToken(): Promise<boolean> {
  return new Promise((resolve) => {
    state.refreshWaiters.push(resolve);
    toParent({ sb: 1, type: 'refresh' });
    setTimeout(() => resolve(false), 8000);
  });
}

async function api(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const res = await fetch(`${state.apiOrigin}${path}`, {
    ...init,
    credentials: 'omit',
    headers: { ...(init.headers ?? {}), authorization: `Bearer ${state.token}` },
  });
  if (res.status === 401 && retry && (await refreshToken())) return api(path, init, false);
  return res;
}

async function restore() {
  if (!state.conversationId) return;
  try {
    const res = await api(`/v1/widget/conversations/${state.conversationId}/messages?after=${state.lastSeq}`);
    if (!res.ok) {
      state.conversationId = null; // conversation belongs to an older visit; start fresh
      return;
    }
    const data = (await res.json()) as { state: string; messages: StoredMessage[] };
    renderNew(data.messages);
    setConvState(data.state);
    startStream();
  } catch {
    /* offline: the visitor can still type; sending will retry */
  }
}

function track(seq: number | undefined) {
  if (!seq) return;
  state.rendered.add(seq);
  state.lastSeq = Math.max(state.lastSeq, seq);
}

function renderNew(messages: StoredMessage[]) {
  for (const m of messages) {
    if (state.rendered.has(m.seq)) continue;
    if (m.author === 'agent') showAgentTyping(false);
    addBubble(m.author, m.body, m.citations);
    if (m.author !== 'visitor') announce(m.body);
    track(m.seq);
  }
}

/** Fetch anything newer than what is on screen (agent replies, notices, other tabs). */
async function catchUp() {
  if (!state.conversationId || state.busy) return;
  try {
    const res = await api(`/v1/widget/conversations/${state.conversationId}/messages?after=${state.lastSeq}`);
    if (!res.ok) return;
    const data = (await res.json()) as { state: string; messages: StoredMessage[] };
    renderNew(data.messages);
    setConvState(data.state);
  } catch {
    /* next event or send will catch up */
  }
}

const HUMAN_STATES = ['waiting_human', 'human_active'];
function setConvState(s: string) {
  state.convState = s;
  const human = HUMAN_STATES.includes(s);
  $('#handoff').hidden = human;
  $('#who').textContent =
    s === 'human_active'
      ? 'You’re chatting with the team'
      : s === 'waiting_human'
        ? 'Waiting for a team member…'
        : '';
}

let typingRow: HTMLElement | null = null;
let typingTimer: ReturnType<typeof setTimeout> | undefined;
function showAgentTyping(on: boolean) {
  clearTimeout(typingTimer);
  if (!on) {
    typingRow?.remove();
    typingRow = null;
    return;
  }
  if (!typingRow) {
    const t = addBubble('agent', '', null, { pending: true });
    t.body.setAttribute('aria-label', 'A team member is typing');
    typingRow = t.row;
  }
  typingTimer = setTimeout(() => showAgentTyping(false), 8000);
}

/** Live updates for this chat. Reconnects with backoff; the server ends the stream when the token expires. */
function startStream() {
  if (state.streaming || !state.conversationId) return;
  state.streaming = true;
  const id = state.conversationId;
  void (async () => {
    let delay = 1000;
    while (state.conversationId === id) {
      try {
        const res = await api(`/v1/widget/conversations/${id}/events`, {
          headers: { accept: 'text/event-stream' },
        });
        if (res.status === 404 || res.status === 403) break;
        if (res.ok && res.body) {
          delay = 1000;
          for await (const ev of readSse(res.body)) {
            const d = ev.data as { state?: string; seq?: number; on?: boolean; lastSeq?: number };
            if (ev.event === 'state' && d.state) {
              setConvState(d.state);
              if ((d.lastSeq ?? 0) > state.lastSeq) void catchUp();
            } else if (ev.event === 'message' && (d.seq ?? 0) > state.lastSeq) void catchUp();
            else if (ev.event === 'typing') showAgentTyping(!!d.on);
          }
        }
      } catch {
        /* network drop: retry below */
      }
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 30_000);
    }
    state.streaming = false;
  })();
}

async function requestHuman() {
  const btn = $<HTMLButtonElement>('#handoff');
  btn.disabled = true;
  try {
    const res = await api('/v1/widget/handoff', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId: state.conversationId ?? undefined }),
    });
    if (!res.ok) {
      announce('Could not reach the team. Please try again.');
      return;
    }
    const d = (await res.json()) as { conversationId: string | null; available: boolean; state: string };
    if (d.conversationId && d.conversationId !== state.conversationId) {
      state.conversationId = d.conversationId;
      toParent({ sb: 1, type: 'conversation', id: d.conversationId });
    }
    if (d.available) {
      setConvState(d.state);
      await catchUp();
      startStream();
    } else
      showContactForm(
        'Nobody from the team is available right now. Leave your details and we’ll get back to you.',
      );
  } finally {
    btn.disabled = false;
  }
}

function field(label: string, type: string, name: string, attrs: Record<string, string> = {}) {
  const l = document.createElement('label');
  l.textContent = label;
  const i = document.createElement(type === 'textarea' ? 'textarea' : 'input') as HTMLInputElement;
  if (type !== 'textarea') i.type = type;
  i.name = name;
  for (const [k, v] of Object.entries(attrs)) i.setAttribute(k, v);
  l.append(i);
  return l;
}
function check(label: string, name: string, checked: boolean) {
  const l = document.createElement('label');
  l.className = 'check';
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.name = name;
  i.checked = checked;
  const t = document.createElement('span');
  t.textContent = label;
  l.append(i, t);
  return l;
}

/** Callback request. Contact consent and marketing consent are separate, and marketing is never pre-ticked. */
function showContactForm(intro: string) {
  if (log().querySelector('form.card')) return;
  const f = document.createElement('form');
  f.className = 'card';
  f.setAttribute('aria-label', 'Request a callback');
  f.noValidate = true;
  const p = document.createElement('p');
  p.textContent = intro;
  const err = document.createElement('p');
  err.className = 'error';
  err.setAttribute('role', 'alert');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary';
  submit.textContent = 'Request a callback';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'linkbtn';
  cancel.textContent = 'Not now';
  cancel.addEventListener('click', () => f.remove());
  const row = document.createElement('div');
  row.className = 'row';
  row.append(submit, cancel);
  f.append(
    p,
    field('Name (optional)', 'text', 'name', { autocomplete: 'name', maxlength: '80' }),
    field('Phone', 'tel', 'phone', { autocomplete: 'tel', inputmode: 'tel', maxlength: '20' }),
    field('Email', 'email', 'email', { autocomplete: 'email', maxlength: '254' }),
    field('How can we help? (optional)', 'textarea', 'message', { maxlength: '500', rows: '2' }),
    check(CONSENT_NOTICE.serviceFollowup, 'service', true),
    check(CONSENT_NOTICE.marketing, 'marketing', false),
    err,
    row,
  );
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    void submitContact(f, err, submit);
  });
  log().append(f);
  log().scrollTop = log().scrollHeight;
  (f.querySelector('input[name="phone"]') as HTMLInputElement).focus();
}

async function submitContact(f: HTMLFormElement, err: HTMLElement, submit: HTMLButtonElement) {
  const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
  const c = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).checked;
  err.textContent = '';
  if (!v('phone') && !v('email')) {
    err.textContent = 'Add a phone number or email so we can reach you.';
    return;
  }
  if (!c('service')) {
    err.textContent = 'Please allow us to contact you about this request.';
    return;
  }
  submit.disabled = true;
  try {
    const res = await api('/v1/widget/lead', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        conversationId: state.conversationId ?? undefined,
        name: v('name'),
        phone: v('phone'),
        email: v('email'),
        message: v('message'),
        callback: true,
        consent: { serviceFollowup: c('service'), marketing: c('marketing') },
        noticeVersion: CONSENT_NOTICE.version,
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      conversationId?: string;
      error?: { message?: string; details?: { message: string }[] };
    } | null;
    if (!res.ok) {
      err.textContent =
        body?.error?.details?.map((d) => d.message).join(' ') ||
        body?.error?.message ||
        'Could not send. Please try again.';
      return;
    }
    if (body?.conversationId && body.conversationId !== state.conversationId) {
      state.conversationId = body.conversationId;
      toParent({ sb: 1, type: 'conversation', id: body.conversationId });
    }
    f.remove();
    await catchUp();
    startStream();
  } catch {
    err.textContent = 'Could not send. Check your connection and try again.';
  } finally {
    submit.disabled = false;
  }
}

const AVAILABILITY: Record<string, string> = {
  in_stock: 'In stock',
  limited: 'Limited stock',
  out_of_stock: 'Out of stock',
};
interface DealerHit {
  name: string;
  address: string;
  city: string;
  pinCode: string | null;
  phone: string | null;
  availability: string | null;
  lastConfirmed: string;
}

/** Dealer lookup: the visitor types a city or PIN. Their location is never requested. */
function showDealerForm() {
  if (log().querySelector('form.dealer')) return;
  const f = document.createElement('form');
  f.className = 'card dealer';
  f.setAttribute('aria-label', 'Find a dealer');
  f.noValidate = true;
  const p = document.createElement('p');
  p.textContent = 'Type your city or PIN code. We don’t use your location.';
  const where = field('City or PIN code', 'text', 'where', { autocomplete: 'postal-code', maxlength: '80' });
  const products = state.dealerProducts ?? [];
  let productSel: HTMLSelectElement | null = null;
  const parts: Node[] = [p, where];
  if (products.length) {
    const l = document.createElement('label');
    l.textContent = 'Product';
    productSel = document.createElement('select');
    productSel.name = 'product';
    for (const [v, t] of [['', 'Any product'], ...products.map((x) => [x, x])] as [string, string][]) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      productSel.append(o);
    }
    l.append(productSel);
    parts.push(l);
  }
  const err = document.createElement('p');
  err.className = 'error';
  err.setAttribute('role', 'alert');
  const results = document.createElement('ul');
  results.className = 'results';
  results.setAttribute('aria-live', 'polite');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary';
  submit.textContent = 'Search';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'linkbtn';
  cancel.textContent = 'Close';
  cancel.addEventListener('click', () => f.remove());
  const row = document.createElement('div');
  row.className = 'row';
  row.append(submit, cancel);
  f.append(...parts, err, row, results);
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = (f.elements.namedItem('where') as HTMLInputElement).value.trim();
    err.textContent = '';
    if (raw.length < 2) {
      err.textContent = 'Enter a city or a 6-digit PIN code.';
      return;
    }
    const q = new URLSearchParams(/^\d{6}$/.test(raw) ? { pin: raw } : { city: raw });
    if (productSel?.value) q.set('product', productSel.value);
    submit.disabled = true;
    void api(`/v1/widget/dealers?${q}`)
      .then(async (res) => {
        if (!res.ok) {
          err.textContent =
            res.status === 422 ? 'Enter a city or a 6-digit PIN code.' : 'Search failed. Please try again.';
          return;
        }
        const { dealers } = (await res.json()) as { dealers: DealerHit[] };
        results.replaceChildren();
        if (!dealers.length) {
          const li = document.createElement('li');
          li.textContent = `No dealers found for ${raw}. Try a nearby city or another PIN code.`;
          results.append(li);
          return;
        }
        for (const d of dealers) {
          const li = document.createElement('li');
          const name = document.createElement('strong');
          name.textContent = d.name;
          const addr = document.createElement('span');
          addr.textContent = [d.address, d.city, d.pinCode].filter(Boolean).join(', ');
          li.append(name, addr);
          if (d.phone) {
            const a = document.createElement('a');
            a.href = `tel:${d.phone.replace(/[^+\d]/g, '')}`;
            a.textContent = d.phone;
            li.append(a);
          }
          const meta = document.createElement('small');
          meta.textContent = [
            d.availability ? (AVAILABILITY[d.availability] ?? null) : null,
            `Details confirmed ${new Date(`${d.lastConfirmed}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`,
          ]
            .filter(Boolean)
            .join(' · ');
          li.append(meta);
          results.append(li);
        }
        announce(`${dealers.length} dealer${dealers.length === 1 ? '' : 's'} found.`);
      })
      .catch(() => (err.textContent = 'Search failed. Check your connection and try again.'))
      .finally(() => (submit.disabled = false));
  });
  log().append(f);
  log().scrollTop = log().scrollHeight;
  (where.querySelector('input') as HTMLInputElement).focus();
}

function visitorTyping() {
  if (state.convState !== 'human_active' || !state.conversationId) return;
  const now = Date.now();
  if (now - state.lastTypingSent < 4000) return;
  state.lastTypingSent = now;
  void api('/v1/widget/typing', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ conversationId: state.conversationId, on: true }),
  }).catch(() => undefined);
}

async function sendContext(page: PageInfo) {
  if (!state.token) return;
  try {
    await api('/v1/widget/context', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page }),
    });
  } catch {
    /* context is best effort */
  }
}

const clientId = () => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `c${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
};

async function send(text: string) {
  if (state.busy || !state.token) return;
  setBusy(true);
  addBubble('visitor', text, null);
  const pending = addBubble('ai', '', null, { pending: true });
  const id = clientId();
  let answer = '';
  let finished = false;
  const body = JSON.stringify({
    conversationId: state.conversationId ?? undefined,
    clientId: id,
    message: text,
  });

  for (let attempt = 0; attempt < 2 && !finished; attempt++) {
    try {
      const res = await api('/v1/widget/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body,
      });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        pending.body.textContent =
          res.status === 429
            ? 'You are sending messages quickly. Please wait a moment and try again.'
            : (err?.error?.message ?? 'Message not sent. Please try again.');
        pending.row.className = 'msg system';
        finished = true;
        break;
      }
      for await (const ev of readSse(res.body)) {
        if (ev.event === 'accepted' || ev.event === 'duplicate') {
          const cid = (ev.data as { conversationId: string }).conversationId;
          if (cid !== state.conversationId) {
            state.conversationId = cid;
            toParent({ sb: 1, type: 'conversation', id: cid });
          }
          if (ev.event === 'duplicate') {
            pending.row.remove();
            log().lastElementChild?.remove(); // the visitor bubble is re-rendered by the replay
            await restore();
            finished = true;
          } else track((ev.data as { seq: number }).seq);
        } else if (ev.event === 'delta') {
          answer += (ev.data as { text: string }).text;
          pending.body.textContent = answer;
          pending.body.classList.remove('typing');
          log().scrollTop = log().scrollHeight;
        } else if (ev.event === 'done') {
          const d = ev.data as { seq?: number; citations?: Citation[]; handledByTeam?: boolean };
          pending.body.removeAttribute('aria-busy');
          pending.body.classList.remove('typing');
          if (d.handledByTeam) {
            pending.row.remove();
            announce(state.convState === 'human_active' ? 'Message sent to the team.' : 'Message sent.');
          } else {
            if (d.citations?.length) pending.row.append(renderCitations(d.citations));
            announce(answer);
          }
          track(d.seq);
          finished = true;
        } else if (ev.event === 'error') {
          pending.body.textContent = (ev.data as { message?: string }).message ?? 'Something went wrong.';
          pending.row.className = 'msg system';
          finished = true;
        }
      }
    } catch {
      // Network drop: retry once with the same clientId; the server dedupes and we replay.
    }
  }
  if (!finished) {
    pending.body.textContent = 'Connection lost. Please check your internet and try again.';
    pending.body.classList.remove('typing');
    pending.row.className = 'msg system';
  }
  setBusy(false);
  input().focus();
  void catchUp();
  startStream();
}

async function* readSse(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = /^event: (.+)$/m.exec(block)?.[1];
      const data = /^data: (.+)$/m.exec(block)?.[1];
      if (event && data) yield { event, data: JSON.parse(data) as unknown };
    }
  }
}

/* ------------------------------------------------------------------ wiring */

function wire() {
  const form = $<HTMLFormElement>('#composer');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input().value.trim();
    if (!text || state.busy) return;
    input().value = '';
    autosize();
    void send(text.slice(0, 2000));
  });
  input().addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  input().addEventListener('input', () => {
    autosize();
    visitorTyping();
  });
  $('#handoff').addEventListener('click', () => void requestHuman());
  $('#dealers').addEventListener('click', showDealerForm);
  $('#close').addEventListener('click', () => toParent({ sb: 1, type: 'close' }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toParent({ sb: 1, type: 'close' });
  });
  // Ask the parent for init only after listeners exist.
  window.parent.postMessage({ sb: 1, type: 'ready' }, '*');
}

function autosize() {
  const el = input();
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
}

wire();

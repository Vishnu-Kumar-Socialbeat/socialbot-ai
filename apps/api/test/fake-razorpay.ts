import { createHmac, randomBytes } from 'node:crypto';
import { RazorpayGateway } from '../src/billing/razorpay.gateway.js';

/**
 * In-memory simulation of the Razorpay endpoints the adapter calls. Test-only.
 * Lets the real RazorpayGateway (HTTP shape, auth header, signature check) run end to end.
 */
export class FakeRazorpay {
  readonly webhookSecret = 'whsec_test_only';
  plans = new Map<string, { amount: number; period: string }>();
  subs = new Map<
    string,
    {
      id: string;
      status: string;
      plan_id: string;
      current_start: number | null;
      current_end: number | null;
      customer_id: string | null;
      notes: Record<string, string>;
    }
  >();
  calls: string[] = [];

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const auth = (init?.headers as Record<string, string>).authorization;
    if (auth !== `Basic ${Buffer.from('rzp_test_fake:secret_fake').toString('base64')}`)
      return new Response('{}', { status: 401 });
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const path = url.pathname.replace(/^\/v1/, '');
    this.calls.push(`${method} ${path}`);
    if (method === 'POST' && path === '/plans') {
      const id = `plan_${randomBytes(6).toString('hex')}`;
      this.plans.set(id, { amount: body.item.amount, period: body.period });
      return Response.json({ id });
    }
    if (method === 'POST' && path === '/subscriptions') {
      const id = `sub_${randomBytes(6).toString('hex')}`;
      const s = {
        id,
        status: 'created',
        plan_id: body.plan_id,
        current_start: null,
        current_end: null,
        customer_id: null,
        notes: body.notes,
      };
      this.subs.set(id, s);
      return Response.json(s);
    }
    const m = path.match(/^\/subscriptions\/([^/]+)(\/cancel)?$/);
    if (m) {
      const s = this.subs.get(m[1]!);
      if (!s) return new Response('{}', { status: 404 });
      if (m[2]) s.status = body.cancel_at_cycle_end ? s.status : 'cancelled';
      return Response.json(s);
    }
    return new Response('{}', { status: 404 });
  };

  gateway() {
    return new RazorpayGateway(
      {
        keyId: 'rzp_test_fake',
        keySecret: 'secret_fake',
        webhookSecret: this.webhookSecret,
        mode: 'test',
        apiBase: 'https://api.razorpay.test/v1',
      },
      this.fetch,
    );
  }

  setStatus(id: string, status: string, start?: number, end?: number) {
    const s = this.subs.get(id)!;
    s.status = status;
    if (start) s.current_start = start;
    if (end) s.current_end = end;
    return s;
  }

  /** Builds a signed webhook delivery for the given event. */
  event(
    event: string,
    createdAt: number,
    payload: Record<string, unknown>,
    id = `evt_${randomBytes(6).toString('hex')}`,
  ) {
    const raw = JSON.stringify({ entity: 'event', event, created_at: createdAt, payload });
    const sig = createHmac('sha256', this.webhookSecret).update(raw).digest('hex');
    return { raw, sig, id };
  }
}

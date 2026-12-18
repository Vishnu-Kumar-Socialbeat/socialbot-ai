import { z } from 'zod';

export const DEALER_AVAILABILITY = ['in_stock', 'limited', 'out_of_stock'] as const;
export const DealerAvailability = z.enum(DEALER_AVAILABILITY);

const PinCode = z
  .string()
  .trim()
  .regex(/^[1-9]\d{5}$/, 'Enter a 6-digit PIN code');
const Product = z.string().trim().min(1).max(60);

export const DealerRequest = z.object({
  name: z.string().trim().min(2, 'Enter the dealer name').max(120),
  address: z.string().trim().min(5, 'Enter the address').max(300),
  city: z.string().trim().min(2, 'Enter the city').max(80),
  pinCode: PinCode.nullable().default(null),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()-]{6,20}$/, 'Enter a valid phone number')
    .nullable()
    .default(null),
  /** Product names or SKUs this dealer carries, as shown to visitors. */
  products: z.array(Product).max(50).default([]),
  /** Optional, per product; omit when unknown. Never inferred. */
  availability: z.record(Product, DealerAvailability).default({}),
  approved: z.boolean().default(false),
  /** When the client last confirmed these details. */
  sourceUpdatedAt: z.iso.date().nullable().default(null),
});
export type DealerRequest = z.infer<typeof DealerRequest>;

export const DealerImportRequest = z.object({ csv: z.string().min(1).max(1_000_000) });

/** Visitor lookup: the visitor types a city or PIN; location is never collected automatically. */
export const DealerLookupQuery = z
  .object({
    city: z.string().trim().min(2).max(80).optional(),
    pin: PinCode.optional(),
    product: Product.optional(),
  })
  .refine((q) => q.city || q.pin, { message: 'Enter a city or PIN code', path: ['city'] });

/**
 * Parses the dealer import CSV. Header (case-insensitive): name,address,city,pin_code,phone,products,approved,updated_on
 * products are separated by "|". Returns valid rows and row-level errors (1-based line numbers).
 */
export function parseDealerCsv(csv: string) {
  const rows = parseCsv(csv.replace(/^\uFEFF/, ''));
  const header = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const need = ['name', 'address', 'city'];
  const missing = need.filter((n) => col(n) < 0);
  if (missing.length)
    return { dealers: [], errors: [{ line: 1, message: `Missing column: ${missing.join(', ')}` }] };
  const dealers: DealerRequest[] = [];
  const errors: { line: number; message: string }[] = [];
  rows.forEach((r, i) => {
    if (r.every((v) => !v.trim())) return;
    const get = (n: string) => (col(n) >= 0 ? (r[col(n)] ?? '').trim() : '');
    const parsed = DealerRequest.safeParse({
      name: get('name'),
      address: get('address'),
      city: get('city'),
      pinCode: get('pin_code') || null,
      phone: get('phone') || null,
      products: get('products')
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean),
      approved: /^(yes|true|1|y)$/i.test(get('approved')),
      sourceUpdatedAt: get('updated_on') || null,
    });
    if (parsed.success) dealers.push(parsed.data);
    else errors.push({ line: i + 2, message: parsed.error.issues.map((x) => x.message).join('; ') });
  });
  return { dealers, errors };
}

/** RFC 4180-ish: quoted fields, doubled quotes, CRLF or LF. */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

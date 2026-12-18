export const inr = (paise: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(paise / 100);

export const date = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })
    : '—';

export const METRIC_LABELS: Record<string, { label: string; unit?: 'bytes' }> = {
  ai_sessions: { label: 'AI conversations' },
  leads: { label: 'Leads captured' },
  storage_bytes: { label: 'Knowledge storage', unit: 'bytes' },
  ocr_pages: { label: 'Scanned pages (OCR)' },
};

export function quantity(n: number, unit?: 'bytes') {
  if (unit !== 'bytes') return new Intl.NumberFormat('en-IN').format(n);
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

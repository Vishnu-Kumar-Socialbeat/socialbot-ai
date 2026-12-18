import { ImageResponse } from 'next/og';

export const alt = 'SocialBot AI — grounded AI chat, live inbox and lead intelligence';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OgImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 72,
        background: '#0B1020',
        color: '#fff',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 34, fontWeight: 700 }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: 16,
            background: 'linear-gradient(135deg,#2563EB,#7C3AED)',
          }}
        />
        SocialBot AI
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
        <div style={{ fontSize: 68, fontWeight: 700, lineHeight: 1.05, maxWidth: 980 }}>
          Turn website questions into qualified leads, without guessing.
        </div>
        <div style={{ fontSize: 30, color: '#B7BED0' }}>
          Grounded answers · Live human handoff · Consent-aware leads
        </div>
      </div>
    </div>,
    size,
  );
}

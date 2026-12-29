import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PAID_PLANS, PLANS, formatNaira, planPriceKobo } from '@gaskiya/shared';
import { ImageResponse } from 'next/og';

export const alt = 'Gaskiya pricing: Solo, Chambers, Firm and Pro plans, monthly in naira';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** Link preview for /pricing: the four plans and their monthly prices, from PLANS. */
export default async function PricingOpengraphImage() {
  const mark = await readFile(join(process.cwd(), 'public/brand/gaskiya-icon-128.png'));
  // Inter (SIL Open Font License, assets/fonts): the built-in font has no ₦ sign.
  const [regular, semibold] = await Promise.all([
    readFile(join(process.cwd(), 'assets/fonts/Inter-Regular.ttf')),
    readFile(join(process.cwd(), 'assets/fonts/Inter-SemiBold.ttf')),
  ]);
  const src = `data:image/png;base64,${mark.toString('base64')}`;
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 72,
        background: '#012821',
        color: '#F7F5EE',
        fontFamily: 'Inter',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <img src={src} width={64} height={64} alt="" />
          <div style={{ fontSize: 34, letterSpacing: 10 }}>GASKIYA</div>
        </div>
        <div style={{ fontSize: 30, color: '#C8A05A' }}>14-day free trial</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
        <div style={{ fontSize: 64, fontWeight: 700 }}>Pricing</div>
        <div style={{ display: 'flex', gap: 20 }}>
          {PAID_PLANS.map((p) => (
            <div
              key={p}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                gap: 8,
                padding: '24px 26px',
                borderRadius: 16,
                background: 'rgba(247,245,238,0.07)',
                border: '1px solid rgba(247,245,238,0.18)',
              }}
            >
              <div style={{ fontSize: 30, color: 'rgba(247,245,238,0.85)' }}>{PLANS[p].label}</div>
              <div style={{ fontSize: 44, fontWeight: 700 }}>
                {formatNaira(planPriceKobo(p, 'MONTHLY', 'FULL'))}
              </div>
              <div style={{ fontSize: 24, color: 'rgba(247,245,238,0.7)' }}>a month</div>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', fontSize: 26, color: 'rgba(247,245,238,0.75)' }}>
        Two months free when you pay yearly · Practice management for Nigerian law firms
      </div>
    </div>,
    {
      ...size,
      fonts: [
        { name: 'Inter', data: regular, weight: 400, style: 'normal' },
        { name: 'Inter', data: semibold, weight: 700, style: 'normal' },
      ],
    },
  );
}

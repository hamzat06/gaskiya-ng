import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

export const alt = 'Gaskiya: practice management for Nigerian law firms';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** Link preview for the main site: evergreen card with the mark, the name and the promise. */
export default async function OpengraphImage() {
  const mark = await readFile(join(process.cwd(), 'public/brand/gaskiya-icon-128.png'));
  const src = `data:image/png;base64,${mark.toString('base64')}`;
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 80,
          background: '#012821',
          color: '#F7F5EE',
          fontFamily: 'sans-serif',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <img src={src} width={88} height={88} alt="" />
          <div style={{ fontSize: 44, letterSpacing: 12 }}>GASKIYA</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05 }}>
            Never miss a court date.
          </div>
          <div style={{ fontSize: 34, color: 'rgba(247,245,238,0.8)' }}>
            Practice management for Nigerian law firms
          </div>
        </div>
        <div style={{ display: 'flex', height: 6, width: 160, background: '#C8A05A' }} />
      </div>
    ),
    size,
  );
}

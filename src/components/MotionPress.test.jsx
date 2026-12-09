import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('MotionPress', () => {
  it('uses the Animate UI primitive by default without changing the button', async () => {
    vi.stubEnv('VITE_ENABLE_MOTION', '');
    const { default: MotionPress } = await import('./MotionPress');
    const markup = renderToStaticMarkup(
      <MotionPress>
        <button type="submit" className="action-button">Submit</button>
      </MotionPress>
    );

    expect(markup).toContain('data-slot="button"');
    expect(markup).toContain('type="submit"');
    expect(markup).toContain('class="action-button"');
  });

  it('restores the original button when motion is disabled', async () => {
    vi.stubEnv('VITE_ENABLE_MOTION', 'false');
    const { default: MotionPress } = await import('./MotionPress');
    const markup = renderToStaticMarkup(
      <MotionPress>
        <button type="submit" className="action-button">Submit</button>
      </MotionPress>
    );

    expect(markup).toBe('<button type="submit" class="action-button">Submit</button>');
  });
});

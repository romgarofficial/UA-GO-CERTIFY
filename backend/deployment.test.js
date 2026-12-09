// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import backendConfig from './vercel.json';
import frontendConfig from '../vercel.json';

describe('frontend backend routing', () => {
  it('exposes an empty static directory and routes API paths to the function', () => {
    expect(backendConfig.outputDirectory).toBe('public');
    expect(readdirSync(new URL('./public/', import.meta.url))).toEqual(['.gitkeep']);
    const apiRoute = backendConfig.routes.find((route) => new RegExp(route.src).test('/api/auth/me'));
    expect(apiRoute.dest).toBe('/api/index');
  });

  it('rewrites API requests to the backend without changing the path', () => {
    expect(frontendConfig.rewrites[0]).toEqual({
      source: '/api/:path*',
      destination: 'https://ua-go-certify-45op.vercel.app/api/:path*',
    });
  });
});

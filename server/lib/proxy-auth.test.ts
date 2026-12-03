import { describe, it, expect } from 'vitest';
import { createHash, createHmac } from 'crypto';
import express from 'express';
import request from 'supertest';
import { verifyProxySignature, makeProxyAuth } from './proxy-auth.js';
import type { RawBodyRequest } from './proxy-auth.js';

const SECRET = 'test-secret';

function sign(ts: number, method: string, target: string, body = ''): string {
  const bodyHash = createHash('sha256').update(body).digest('hex');
  const mac = createHmac('sha256', SECRET).update(`${ts}:${method}:${target}:${bodyHash}`).digest('hex');
  return `${ts}:${mac}`;
}

describe('verifyProxySignature', () => {
  const now = 1_800_000_000;
  const base = { secret: SECRET, method: 'GET', target: '/api/boards?x=1', body: Buffer.alloc(0), nowSeconds: now };

  it('accepts a fresh, correct signature', () => {
    expect(verifyProxySignature(sign(now, 'GET', '/api/boards?x=1'), base)).toBe(true);
  });

  it('matches the empty-body hash the gateway uses', () => {
    expect(createHash('sha256').update(Buffer.alloc(0)).digest('hex')).toMatch(/^e3b0c442/);
  });

  it('rejects a signature over a different target, method or body', () => {
    expect(verifyProxySignature(sign(now, 'GET', '/api/boards'), base)).toBe(false);
    expect(verifyProxySignature(sign(now, 'POST', '/api/boards?x=1'), base)).toBe(false);
    expect(verifyProxySignature(sign(now, 'GET', '/api/boards?x=1', 'x'), base)).toBe(false);
  });

  it('rejects a timestamp more than 60 s away', () => {
    expect(verifyProxySignature(sign(now - 61, 'GET', '/api/boards?x=1'), base)).toBe(false);
    expect(verifyProxySignature(sign(now + 61, 'GET', '/api/boards?x=1'), base)).toBe(false);
    expect(verifyProxySignature(sign(now - 60, 'GET', '/api/boards?x=1'), base)).toBe(true);
  });

  it('rejects missing, malformed and non-ASCII headers', () => {
    for (const h of [undefined, '', 'abc', ':deadbeef', '12a:ff', `${now}:`, `${now}:é`]) {
      expect(verifyProxySignature(h, base)).toBe(false);
    }
  });

  it('rejects when no secret is configured', () => {
    expect(verifyProxySignature(sign(now, 'GET', '/api/boards?x=1'), { ...base, secret: '' })).toBe(false);
  });
});

describe('makeProxyAuth middleware', () => {
  function makeApp(secret: string | undefined) {
    const app = express();
    app.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as RawBodyRequest).rawBody = Buffer.from(buf);
        },
      }),
    );
    app.use(makeProxyAuth(secret));
    app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
    app.get('/api/boards', (_req, res) => { res.json([]); });
    app.post('/api/boards', (req, res) => { res.status(201).json(req.body); });
    return app;
  }

  it('passes everything through when no secret is set', async () => {
    await request(makeApp(undefined)).get('/api/boards').expect(200);
  });

  it('leaves /health unsigned', async () => {
    await request(makeApp(SECRET)).get('/health').expect(200);
  });

  it('rejects an unsigned request with 401', async () => {
    const res = await request(makeApp(SECRET)).get('/api/boards');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'Unauthorized' });
  });

  it('accepts a signed GET with a query string', async () => {
    const ts = Math.floor(Date.now() / 1000);
    await request(makeApp(SECRET))
      .get('/api/boards?a=b%20c')
      .set('X-KiroCrew-Proxy', sign(ts, 'GET', '/api/boards?a=b%20c'))
      .expect(200);
  });

  it('accepts a signed POST and binds the exact body bytes', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const body = '{"title":"x"}';
    const app = makeApp(SECRET);
    await request(app)
      .post('/api/boards')
      .set('Content-Type', 'application/json')
      .set('X-KiroCrew-Proxy', sign(ts, 'POST', '/api/boards', body))
      .send(body)
      .expect(201);
    await request(app)
      .post('/api/boards')
      .set('Content-Type', 'application/json')
      .set('X-KiroCrew-Proxy', sign(ts, 'POST', '/api/boards', body))
      .send('{"title":"y"}')
      .expect(401);
  });
});

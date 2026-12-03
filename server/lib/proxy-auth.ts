import { createHash, createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';

/** Matches the gateway's `_MAX_SKEW_SECONDS`. */
const MAX_SKEW_SECONDS = 60;
const MAX_TS_DIGITS = 12;

/** Request with the raw body captured by `express.json({ verify })`. */
export type RawBodyRequest = Request & { rawBody?: Buffer };

/**
 * Verifies a gateway `X-KiroCrew-Proxy` v1 signature:
 * `<ts>:<hex HMAC-SHA256(secret, "<ts>:<METHOD>:<target>:<hex sha256(body)>")>`.
 * Mirrors `kiro_crew.apps.proxy_auth.verify_proxy_request`. Fails closed.
 */
export function verifyProxySignature(
  header: string | undefined,
  opts: { secret: string; method: string; target: string; body: Buffer; nowSeconds?: number },
): boolean {
  if (!opts.secret || !header) return false;
  const sep = header.indexOf(':');
  if (sep <= 0) return false;
  const ts = header.slice(0, sep);
  const sig = header.slice(sep + 1);
  if (!/^[0-9]+$/.test(ts) || ts.length > MAX_TS_DIGITS || !sig) return false;
  const now = opts.nowSeconds ?? Date.now() / 1000;
  if (Math.abs(now - Number(ts)) > MAX_SKEW_SECONDS) return false;

  const bodyHash = createHash('sha256').update(opts.body).digest('hex');
  const expected = createHmac('sha256', opts.secret)
    .update(`${ts}:${opts.method}:${opts.target}:${bodyHash}`)
    .digest();
  const given = Buffer.from(sig, 'utf8');
  const expectedHex = Buffer.from(expected.toString('hex'), 'utf8');
  return given.length === expectedHex.length && timingSafeEqual(given, expectedHex);
}

/**
 * Rejects requests that did not come through the Kiro Crew gateway proxy.
 * Skipped entirely when no secret is configured (local development), and for
 * `GET /health`, which the gateway probes unsigned.
 * Never logs the secret or the signature.
 */
export function makeProxyAuth(secret: string | undefined): RequestHandler {
  return function proxyAuth(req: Request, res: Response, next: NextFunction): void {
    if (!secret) {
      next();
      return;
    }
    if (req.method === 'GET' && req.path === '/health') {
      next();
      return;
    }
    const ok = verifyProxySignature(req.header('x-kirocrew-proxy'), {
      secret,
      method: req.method,
      target: req.originalUrl,
      body: (req as RawBodyRequest).rawBody ?? Buffer.alloc(0),
    });
    if (!ok) {
      console.warn(`[proxy-auth] rejected unsigned or invalid request: ${req.method} ${req.path}`);
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  };
}

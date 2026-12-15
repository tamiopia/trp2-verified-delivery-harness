import crypto from 'node:crypto';

// The signature header Sim Hours sends:
//   X-SimHours-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
// Sign the raw bytes of the body, not the parsed object.
export function sign(secret, rawBody, tSeconds = Math.floor(Date.now() / 1000)) {
  const mac = crypto.createHmac('sha256', secret).update(`${tSeconds}.${rawBody}`).digest('hex');
  return `t=${tSeconds},v1=${mac}`;
}

export function verify(secret, rawBody, header, toleranceSeconds = 300) {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(header || '').trim());
  if (!m) return { ok: false, reason: 'malformed header' };
  const t = Number(m[1]);
  const age = Math.abs(Date.now() / 1000 - t);
  if (age > toleranceSeconds) return { ok: false, reason: 'stale timestamp' };
  const want = crypto.createHmac('sha256', secret).update(`${m[1]}.${rawBody}`).digest('hex');
  const got = m[2];
  const ok = crypto.timingSafeEqual(Buffer.from(want, 'hex'), Buffer.from(got, 'hex'));
  return ok ? { ok: true } : { ok: false, reason: 'bad signature' };
}

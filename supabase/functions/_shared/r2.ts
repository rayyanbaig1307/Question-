// Cloudflare R2 ☁️: the small amount of signing the Edge Functions need (media-upload, media-links, cleanup-media).
//
// R2 speaks the same language as Amazon S3. A "signed link" is a normal web address with a signature on the end
// that R2 checks: it says "whoever holds this link may GET (or PUT) exactly this one file, for this long".
// The signature is made here with the R2 keys, which live ONLY in Supabase's Edge Function secrets
// (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME). The app never sees the keys – it only
// ever gets finished links.
//
// This is the standard "AWS Signature Version 4" recipe, written out with the built-in crypto, so the functions
// start fast and have nothing to download. tests/api/r2-signing.test.mjs checks it against Amazon's own
// published example.

export type R2Config = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region: string };

// The settings, or null while the owner hasn't added the four secrets yet (then everything stays on Supabase).
export function r2Config(env: (name: string) => string | undefined): R2Config | null {
  const account = (env('R2_ACCOUNT_ID') ?? '').trim();
  const accessKeyId = (env('R2_ACCESS_KEY_ID') ?? '').trim();
  const secretAccessKey = (env('R2_SECRET_ACCESS_KEY') ?? '').trim();
  const bucket = (env('R2_BUCKET_NAME') ?? '').trim();
  // R2_ENDPOINT is only for tests and for an EU-only bucket (https://<account>.eu.r2.cloudflarestorage.com).
  const endpoint = ((env('R2_ENDPOINT') ?? '').trim() || (account ? `https://${account}.r2.cloudflarestorage.com` : '')).replace(/\/+$/, '');
  if (!endpoint || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: (env('R2_REGION') ?? '').trim() || 'auto' };
}

const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

async function sha256(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
}

async function hmac(key: ArrayBuffer | Uint8Array, text: string): Promise<ArrayBuffer> {
  const made = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', made, encoder.encode(text));
}

// Letters, digits and - _ . ~ stay; everything else becomes %XX (stricter than encodeURIComponent).
export function encodePart(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

// "/bucket/folder/file.jpg", each piece encoded on its own (the slashes stay).
function filePath(config: R2Config, key: string): string {
  return `/${[config.bucket, ...key.split('/')].filter((part, index) => index > 0 || part !== '').map(encodePart).join('/')}`;
}

function stamps(now: Date): { day: string; time: string } {
  const time = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return { day: time.slice(0, 8), time };
}

async function signature(config: R2Config, day: string, time: string, canonicalRequest: string): Promise<string> {
  const scope = `${day}/${config.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', time, scope, await sha256(canonicalRequest)].join('\n');
  let key: ArrayBuffer | Uint8Array = encoder.encode(`AWS4${config.secretAccessKey}`);
  for (const part of [day, config.region, 's3', 'aws4_request']) key = await hmac(key, part);
  return hex(await hmac(key, toSign));
}

// A signed link to one file. `headers`: headers the phone MUST send with exactly these values (for an upload:
// the kind of file and how long it may be kept by phones) – R2 refuses the request if one is different.
export async function signedLink(
  config: R2Config,
  method: 'GET' | 'PUT',
  key: string,
  seconds: number,
  headers: Record<string, string> = {},
  now: Date = new Date(),
): Promise<string> {
  const { day, time } = stamps(now);
  const host = new URL(config.endpoint).host;
  const signed: Record<string, string> = { host };
  for (const [name, value] of Object.entries(headers)) signed[name.toLowerCase()] = value.trim().replace(/\s+/g, ' ');
  const names = Object.keys(signed).sort();
  const query: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${config.accessKeyId}/${day}/${config.region}/s3/aws4_request`,
    'X-Amz-Date': time,
    'X-Amz-Expires': String(Math.max(1, Math.min(604800, Math.floor(seconds)))),
    'X-Amz-SignedHeaders': names.join(';'),
  };
  const queryText = Object.keys(query).sort().map((name) => `${encodePart(name)}=${encodePart(query[name])}`).join('&');
  const path = filePath(config, key);
  const canonical = [method, path, queryText, ...names.map((name) => `${name}:${signed[name]}`), '', names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  return `${config.endpoint}${path}?${queryText}&X-Amz-Signature=${await signature(config, day, time, canonical)}`;
}

// A request the server makes itself: look at a file (HEAD), delete it, or – only for the one-time move of the
// old files – put one there. `put`: the bytes and the headers saved with the file.
export async function signedRequest(
  config: R2Config,
  method: 'HEAD' | 'DELETE' | 'PUT',
  key: string,
  fetcher: typeof fetch = fetch,
  now: Date = new Date(),
  put: { body: ArrayBuffer | Uint8Array; headers: Record<string, string> } | null = null,
): Promise<Response> {
  const { day, time } = stamps(now);
  const host = new URL(config.endpoint).host;
  // Nothing in the body: the well-known fingerprint of "empty". With a body: "not part of the signature"
  // (the link is HTTPS, and the server checks the size afterwards).
  const bodyMark = put ? 'UNSIGNED-PAYLOAD' : 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const extra: Record<string, string> = {};
  for (const [name, value] of Object.entries(put?.headers ?? {})) extra[name.toLowerCase()] = value.trim().replace(/\s+/g, ' ');
  const signed: Record<string, string> = { ...extra, host, 'x-amz-content-sha256': bodyMark, 'x-amz-date': time };
  const names = Object.keys(signed).sort();
  const path = filePath(config, key);
  const canonical = [method, path, '', ...names.map((name) => `${name}:${signed[name]}`), '', names.join(';'), bodyMark].join('\n');
  const authorization =
    `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${day}/${config.region}/s3/aws4_request, ` +
    `SignedHeaders=${names.join(';')}, Signature=${await signature(config, day, time, canonical)}`;
  return fetcher(`${config.endpoint}${path}`, {
    method,
    headers: { ...extra, 'x-amz-content-sha256': bodyMark, 'x-amz-date': time, Authorization: authorization },
    ...(put ? { body: put.body } : {}),
  });
}

// The small copy of a photo (for grids) sits next to it under this name.
export function smallKey(key: string): string {
  return `${key}.small`;
}

// How long phones may keep a file without asking again: a year, and it never changes (every file name is random
// and is never written twice).
export const KEEP_FOREVER = 'private, max-age=31536000, immutable';

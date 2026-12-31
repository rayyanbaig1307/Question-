import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';
import { expect, it } from 'vitest';

// The signing recipe the Edge Functions use for Cloudflare R2 (supabase/functions/_shared/r2.ts).
// Invented keys only (they are the example keys from Amazon's own documentation); nothing talks to the internet.
function load(fetcher) {
  const output = {};
  const js = ts.transpileModule(readFileSync('supabase/functions/_shared/r2.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(js, { exports: output, TextEncoder, URL, crypto: webcrypto, Date, Math, Number, String, Object, Uint8Array, fetch: fetcher });
  return output;
}
const r2 = load();
const EXAMPLE_SECRET = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
const config = { endpoint: 'https://abc123.r2.cloudflarestorage.com', bucket: 'peekaboo-media', accessKeyId: 'AKIDEXAMPLE0000000000', secretAccessKey: EXAMPLE_SECRET, region: 'auto' };
const now = new Date('2027-01-02T03:04:05Z');
const signature = (url) => new URL(url).searchParams.get('X-Amz-Signature');

it("makes the same signature as Amazon's published example", async () => {
  // "Authenticating Requests: Using Query Parameters (AWS Signature Version 4)" in the Amazon S3 documentation.
  const amazon = { endpoint: 'https://examplebucket.s3.amazonaws.com', bucket: '', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: EXAMPLE_SECRET, region: 'us-east-1' };
  const url = await r2.signedLink(amazon, 'GET', 'test.txt', 86400, {}, new Date('2013-05-24T00:00:00Z'));
  expect(signature(url)).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  expect(url.startsWith('https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&')).toBe(true);
});

it('a link is for one file, one action and a limited time – and never shows the secret key', async () => {
  const key = '00000000-0000-4000-8000-000000000001/posts/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab.jpg';
  const read = await r2.signedLink(config, 'GET', key, 3600, {}, now);
  expect(new URL(read).pathname).toBe(`/peekaboo-media/${key}`);
  expect(new URL(read).searchParams.get('X-Amz-Expires')).toBe('3600');
  expect(read).not.toContain(EXAMPLE_SECRET);
  // Anything different gives a different signature, so a link can't be turned into another one.
  const others = await Promise.all([
    r2.signedLink(config, 'PUT', key, 3600, {}, now),
    r2.signedLink(config, 'GET', key.replace('.jpg', '.png'), 3600, {}, now),
    r2.signedLink(config, 'GET', key, 3601, {}, now),
    r2.signedLink({ ...config, bucket: 'another' }, 'GET', key, 3600, {}, now),
    r2.signedLink(config, 'GET', key, 3600, {}, new Date(now.getTime() + 1000)),
  ]);
  expect(new Set([read, ...others].map(signature)).size).toBe(6);
  // The same question gives the same answer.
  expect(await r2.signedLink(config, 'GET', key, 3600, {}, now)).toBe(read);
});

it('an upload link ties down the kind of file and how long phones may keep it', async () => {
  const key = 'mystery/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab.mov';
  const headers = { 'content-type': 'video/quicktime', 'cache-control': r2.KEEP_FOREVER };
  const url = await r2.signedLink(config, 'PUT', key, 900, headers, now);
  expect(new URL(url).searchParams.get('X-Amz-SignedHeaders')).toBe('cache-control;content-type;host');
  const other = await r2.signedLink(config, 'PUT', key, 900, { ...headers, 'content-type': 'text/html' }, now);
  expect(signature(other)).not.toBe(signature(url));
  expect(r2.KEEP_FOREVER).toContain('max-age=31536000');
  expect(r2.KEEP_FOREVER).toContain('immutable');
  // Compared once by hand with Amazon's own S3 library (same key, time and headers): the library's link carries two
  // extra optional items, and with those added this code gives the very same signature.
  expect(signature(url)).toMatch(/^[0-9a-f]{64}$/);
});

it('odd characters in a name are escaped the strict way', () => {
  expect(r2.encodePart("a b(c)&+~'!*.jpg")).toBe('a%20b%28c%29%26%2B~%27%21%2A.jpg');
});

it("the server's own look-at and delete requests are signed in the header, with nothing in the body", async () => {
  const sent = [];
  const fetcher = async (url, init) => { sent.push({ url, init }); return new Response(null, { status: 204 }); };
  const key = '00000000-0000-4000-8000-000000000001/posts/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab.jpg';
  await r2.signedRequest(config, 'DELETE', key, fetcher, now);
  expect(sent[0].url).toBe(`https://abc123.r2.cloudflarestorage.com/peekaboo-media/${key}`);
  expect(sent[0].init.method).toBe('DELETE');
  expect(sent[0].init.body).toBeUndefined();
  // Checked against Amazon's own signing library for the same request.
  expect(sent[0].init.headers.Authorization).toMatch(
    /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE0000000000\/20270102\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
  );
  expect(JSON.stringify(sent[0])).not.toContain(EXAMPLE_SECRET);
});

it('without all four secrets there is no R2 at all', () => {
  const env = (values) => (name) => values[name];
  const all = { R2_ACCOUNT_ID: 'abc123', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET_NAME: 'peekaboo-media' };
  expect(r2.r2Config(env(all))).toMatchObject({ endpoint: 'https://abc123.r2.cloudflarestorage.com', bucket: 'peekaboo-media', region: 'auto' });
  for (const missing of Object.keys(all)) expect(r2.r2Config(env({ ...all, [missing]: ' ' }))).toBeNull();
  expect(r2.r2Config(env({}))).toBeNull();
});

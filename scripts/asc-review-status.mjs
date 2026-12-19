// Asks Apple where each App Store version stands (waiting, in review, approved, rejected). Prints only states,
// never the key. Needs EXPO_ASC_API_KEY_PATH, EXPO_ASC_KEY_ID and EXPO_ASC_ISSUER_ID (EAS "production" environment:
// pull them into the scratchpad, run this, then delete the pulled files again).
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { createSign } from 'node:crypto';
const path = process.env.EXPO_ASC_API_KEY_PATH;
let key;
try { key = readFileSync(path, 'utf8'); } catch { console.log('key file not readable here'); process.exit(0); }
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'ES256', kid: process.env.EXPO_ASC_KEY_ID, typ: 'JWT' });
const body = b64({ iss: process.env.EXPO_ASC_ISSUER_ID, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' });
const sig = createSign('SHA256').update(`${head}.${body}`).sign({ key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
const r = await fetch('https://api.appstoreconnect.apple.com/v1/apps/6829561855/appStoreVersions?limit=5&fields[appStoreVersions]=versionString,appStoreState,appVersionState,createdDate', { headers: { Authorization: `Bearer ${head}.${body}.${sig}` } });
const j = await r.json();
console.log(r.status);
for (const v of j.data ?? []) console.log(v.attributes.versionString, v.attributes.appStoreState, v.attributes.appVersionState, v.attributes.createdDate);
if (j.errors) console.log(j.errors.map((e) => e.title));

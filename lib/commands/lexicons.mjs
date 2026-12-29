// bin/snowglobe.mjs lexicons <dir>
//
// lexicons publishes every lexicon document under <dir> into the lexicon authority
// (LEX_AUTHORITY_* in ACCOUNTS_FILE), leaving one that holds the same document alone, and prints
// each NSID. SG_PUBLIC=1 for a globe on the cluster, with ACCOUNTS_FILE its operator logins.
// It prints no secret (lib/xrpc.mjs).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, UsageError, envGet, paths } from '../env.mjs';
import { session } from '../state.mjs';
import { why, xrpc } from '../xrpc.mjs';

const NSID_RE = /^[a-zA-Z]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z]([a-zA-Z0-9-]*[a-zA-Z0-9])?){2,}$/;

export const command = {
  name: 'lexicons',
  usage: 'lexicons <dir>',
  options: {},
  positionals: [1, 1],
};

export async function run({ positionals: [dir] }) {
  await lexicons({ dir, state: session().state, log: (m) => console.error(m), out: (nsid) => console.log(nsid) });
}

const COLLECTION = 'com.atproto.lexicon.schema';
// What one applyWrites carries: a PDS takes at most 150 KB of JSON and 200 writes a request.
const BATCH = { writes: 50, bytes: 100_000 };

// JSON with its keys sorted at every depth, so two equal documents compare equal as text.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

// Every *.json file under dir, at any depth, in byte order of their paths.
function jsonFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile() && e.name.endsWith('.json')) out.push(f);
    }
  };
  walk(dir);
  return out.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/**
 * Publish the lexicons under `dir` (each *.json whose "lexicon" is 1 and whose "id" is an NSID;
 * other JSON is skipped) into the lexicon authority as com.atproto.lexicon.schema records keyed by
 * NSID, many in a request. A record already
 * holding the same document is left alone. `out` gets each NSID. The login
 * is LEX_AUTHORITY_* in ACCOUNTS_FILE, else accounts.env in the snowglobe's state folder, which snowglobe up writes. With
 * SG_PUBLIC=1 the authority's PDS is a public name (a globe on the cluster).
 */
export async function lexicons({ dir, root = ROOT, state, env = process.env, log = () => {}, out = () => {} }) {
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) throw new UsageError(`no folder ${dir}`);
  const accounts = env.ACCOUNTS_FILE || paths(root, state).accounts;
  const did = envGet('LEX_AUTHORITY_DID', accounts);
  const pdsUrl = envGet('LEX_AUTHORITY_PDS', accounts);
  const password = envGet('LEX_AUTHORITY_PASSWORD', accounts);
  if (!did || !pdsUrl || !password) throw new Error(`no LEX_AUTHORITY_* login in ${accounts}; run snowglobe up`);
  const opts = { root, state, env };

  const session = await xrpc(pdsUrl, 'com.atproto.server.createSession', { body: { identifier: did, password }, ...opts });
  if (!session.ok || typeof session.json.accessJwt !== 'string') throw new Error(`the authority cannot sign in: ${why(session)}`);
  const auth = `Bearer ${session.json.accessJwt}`;

  // What the authority holds now, by NSID.
  const held = new Map();
  for (let cursor; ; ) {
    const page = await xrpc(pdsUrl, 'com.atproto.repo.listRecords', { query: { repo: did, collection: COLLECTION, limit: 100, ...(cursor && { cursor }) }, ...opts });
    if (!page.ok || !Array.isArray(page.json.records)) throw new Error(`listRecords on the authority failed: ${why(page)}`);
    for (const r of page.json.records) held.set(r.uri.split('/').pop(), canonical(r.value));
    cursor = page.json.cursor;
    if (!cursor || !page.json.records.length) break;
  }

  const n = { published: 0, unchanged: 0, skipped: 0 };
  let batch = [];
  let bytes = 0;
  // The NSIDs to hand to `out`, in order, once the PDS has taken the batch they are in or came after.
  let names = [];
  const send = async () => {
    if (!batch.length) return tell();
    const res = await xrpc(pdsUrl, 'com.atproto.repo.applyWrites', { body: { repo: did, writes: batch }, auth, ...opts });
    // One bad document fails its whole batch, and the PDS does not always say which it was.
    if (!res.ok) throw new Error(`publishing ${batch.map((w) => w.rkey).join(', ')} failed: ${why(res)}`);
    n.published += batch.length;
    tell();
    batch = [];
    bytes = 0;
  };
  const tell = () => {
    for (const name of names) out(name);
    names = [];
  };
  for (const f of jsonFiles(dir)) {
    let doc;
    try {
      doc = JSON.parse(readFileSync(f, 'utf8'));
    } catch {}
    const nsid = doc?.lexicon === 1 && typeof doc.id === 'string' ? doc.id : '';
    if (!NSID_RE.test(nsid)) {
      log(`skipped (not a lexicon document): ${f}`);
      n.skipped++;
      continue;
    }
    const record = { ...doc, $type: COLLECTION };
    const text = canonical(record);
    if (held.get(nsid) === text) {
      n.unchanged++;
      names.push(nsid);
      continue;
    }
    const write = { $type: `com.atproto.repo.applyWrites#${held.has(nsid) ? 'update' : 'create'}`, collection: COLLECTION, rkey: nsid, value: record };
    const size = Buffer.byteLength(JSON.stringify(write));
    // Two files with one NSID: the later one is written after the first, in a request of its own.
    if (batch.length >= BATCH.writes || bytes + size > BATCH.bytes || batch.some((w) => w.rkey === nsid)) await send();
    batch.push(write);
    names.push(nsid);
    bytes += size;
    held.set(nsid, text);
  }
  await send();
  log(`Authority ${did}: ${n.published} published, ${n.unchanged} unchanged, ${n.skipped} skipped`);
  return n;
}

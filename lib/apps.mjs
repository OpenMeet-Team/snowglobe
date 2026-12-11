// Apps on this machine, routed through the https globe's nginx: https://<name>.app.<domain> goes
// to a port here, for an app's pages, its OAuth client metadata and its keys, at an https origin
// the globe's PDSes and snowglobe run's processes both reach. An app that hands out handles of its own,
// as a PDS does, also claims an ending: every name under <ending>.<domain> goes to it, so a handle
// there resolves at the app.
//
// The routes are kept in https/apps in the snowglobe's state folder, "<name> <port> [<ending>]" per
// line. From them and the
// rendered globe's page facts (globe/page.json), nginx's apps.conf and apps.map and the
// network page's snowglobe.json are rendered into https/nginx/ there (mounted at /etc/nginx/snowglobe/;
// see stack/https/nginx.conf.template). The renderers are pure; renderRoutes writes what they render, for
// bin/snowglobe.mjs app (lib/commands/app.mjs), which keeps the routes.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, globeFacts, paths } from './env.mjs';

const HEADER = '# Written by snowglobe app from https/apps; rerun it instead of editing.\n';

/**
 * The first saved route whose ending is `app`, or null. app.<domain> is where the apps are, so an
 * ending of that name (saved before app was reserved) would capture every app route.
 */
export const appEnding = (apps) => apps.find((a) => a.ending === 'app') ?? null;

export const appEndingMessage = (file, a) =>
  `${file}: the line "${formatApps([a]).trim()}" claims the ending app, which is where the apps are (${a.name}.app.<domain>); ` +
  `remove the route (snowglobe app --remove ${a.name}) or give it another ending`;

/** The routes in an apps file's text: [{ name, port, ending }], ending null when none. */
export function parseApps(text) {
  return text
    .split('\n')
    .map((l) => l.split(/\s+/).filter(Boolean))
    .filter((f) => f.length >= 2)
    .map(([name, port, ending]) => ({ name, port: Number(port), ending: ending ?? null }));
}

export const formatApps = (apps) => apps.map((a) => `${a.name} ${a.port}${a.ending ? ` ${a.ending}` : ''}\n`).join('');

const upstream = (a) => `snowglobe_app_${a.name.replace(/-/g, '_')}`;

/**
 * nginx's part for the routes: apps.conf, one upstream per app at host.docker.internal:<port> and,
 * for an app that claimed an ending, a server for *.<ending>.<domain>; apps.map, one line per name.
 *
 * An upstream keeps connections to its app open (keepalive, HTTP/1.1, no Connection: close;
 * $connection_keepalive is in stack/https/nginx.conf.template, and still passes a websocket's
 * upgrade). A new connection through Docker Desktop's host gateway now and then hangs, and a page
 * is a burst of requests. keepalive_timeout is under Node's own 5 s, so nginx drops an idle
 * connection before the app does, and no request meets a connection the app just closed.
 */
export function renderApps(apps, domain) {
  const conf =
    HEADER +
    apps.map((a) => `upstream ${upstream(a)} { server host.docker.internal:${a.port}; keepalive 32; keepalive_timeout 4s; }\n`).join('') +
    // Host is passed through (the http block sets it), so the app answers
    // /.well-known/atproto-did for each handle. nginx takes the longer of two matching
    // wildcards, so these win over a PDS's *.<domain>.
    apps
      .filter((a) => a.ending)
      .map(
        (a) =>
          `\n# Handles under ${a.ending}.${domain} go to ${a.name}.\nserver {\n    listen 443 ssl;\n    server_name *.${a.ending}.${domain};\n` +
          // These replace the http block's headers, so they are all set here.
          `    proxy_set_header Host $host;\n    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n` +
          `    proxy_set_header X-Forwarded-Proto https;\n    proxy_set_header Upgrade $http_upgrade;\n` +
          `    proxy_set_header Connection $connection_keepalive;\n` +
          `    location / {\n        proxy_pass http://${upstream(a)};\n    }\n}\n`,
      )
      .join('');
  const map = HEADER + apps.map((a) => `${a.name}.app.${domain} ${upstream(a)};\n`).join('');
  return { 'apps.conf': conf, 'apps.map': map };
}

/** The network page's snowglobe.json: the rendered globe's page facts, with a link to each routed app. */
export function renderPage(page, apps, domain = page.domain) {
  const links = [...(page.apps ?? []), ...apps.map((a) => ({ name: a.name, url: `https://${a.name}.app.${domain}` }))];
  return JSON.stringify({ ...page, apps: links }, null, 2) + '\n';
}

// Written aside and renamed, so nginx never reads half a file.
function put(file, text) {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/** The routes kept in https/apps (`p` from paths()), [] when there are none. */
export const readApps = (p) => (existsSync(p.apps) ? parseApps(readFileSync(p.apps, 'utf8')) : []);

/** Keep `apps` as the routes in https/apps. */
export const writeApps = (p, apps) => put(p.apps, formatApps(apps));

/** Render https/nginx/ from the routes and the rendered globe. */
export function renderRoutes({ root = ROOT, state, env = process.env } = {}) {
  const p = paths(root, state);
  const pageJson = join(p.globe, 'page.json');
  if (!existsSync(pageJson)) throw new Error(`No ${pageJson}: run snowglobe up, which renders it`);
  const { domain } = globeFacts({ root, state, env });
  const apps = readApps(p);
  const bad = appEnding(apps);
  if (bad) throw new Error(appEndingMessage(p.apps, bad));
  const out = join(p.https, 'nginx');
  mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(renderApps(apps, domain))) put(join(out, name), text);
  put(join(out, 'snowglobe.json'), renderPage(JSON.parse(readFileSync(pageJson, 'utf8')), apps));
}

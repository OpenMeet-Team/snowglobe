# The snowglobe

A snowglobe is the atproto network a `snowglobe.yml` describes ([The file and the commands](#the-file-and-the-commands)).
`snowglobe up` renders the file into one compose file (`snowglobe render`) and
brings it up; with no file named, it uses the `snowglobe.yml` in this folder or above (copy
`snowglobe.default.yml` to start). Every PDS sits at an https name, as on the real network, so an app
built for the real network runs against it with no test-only code.

It runs on Linux, and on Windows under WSL 2; both are tested with `node scripts/smoke.mjs`
([Test suite](testing.md#test-suite)). A user has run it on a Mac with Docker Desktop ([#51](https://github.com/OpenMeet-Team/snowglobe/issues/51)), but
`snowglobe trust` has not been tried on a Mac yet. If you have a Mac, please try it
and [open an issue](https://github.com/OpenMeet-Team/snowglobe/issues) with what broke, or that it
worked.

With `docs/examples/atmo.yml`, which has three PDSes (the default file has one, `main`), and `<domain>`
its domain, `snowglobe.local.snowglobe.at`:

| Name | Served by |
| --- | --- |
| `alpha.<domain>`, `*.<domain>` | `pds-alpha`, the spaces alpha (`79d6307e`), and its handles; invites required |
| `regular.<domain>`, `*.regular.<domain>` | `pds-regular`, a current release, and its handles |
| `prod.<domain>`, `*.prod.<domain>` | `pds-prod`, an older release (0.4.5009, pinned by digest), and its handles |
| `slingshot.<domain>` | `slingshot`, which answers a handle's DID and PDS ([Slingshot](how-it-works.md#slingshot-handles-and-dids-inside-the-network)) |
| `plc.<domain>`, `relay.<domain>`, `jetstream.<domain>` | the PLC, the relay and Jetstream, as a snowglobe names them, so an app reaches them over https too |
| `pdsls.<domain>` | `pdsls`, the record browser ([PDSls](https://pds.ls)) for this network (below) |
| `cdn.<domain>` | `cdn`, with `services.cdn: true`: account images in the shape of Bluesky's image CDN (below) |
| `<domain>` | nginx itself: the network's page, the one a snowglobe serves at its bare name (below) |
| `<name>.app.<domain>` | an app on this machine, at the port `snowglobe app` recorded for `<name>` |
| `*.<ending>.<domain>` | the app that claimed `<ending>` with `snowglobe app`, for the handles it hands out |

Each PDS in the file is a service of its own, `pds-<name>`, at `<name>.<domain>`; the one with
`bare_handles` takes `*.<domain>`, and every other its own `*.<name>.<domain>`. nginx answers all of
them on port 443 of the snowglobe's own loopback address, with one certificate from a local CA. Each
PDS's public URL, OAuth issuer and DID document endpoint is `https://<its name>`, and the relay crawls
every PDS as a `wss://` host. Inside the compose network nginx also answers to every PDS's name, so the
PDSes, the relay (and Tap, when on) reach each other over TLS; no service shares another's network but
Slingshot. On the machine, public DNS answers every name under the domain with `127.0.0.1`, where the
[name router](#the-name-router) passes it on to this snowglobe, so the names work for any program, a
handle made a second ago included. `plc.directory` is the real directory everywhere; an app is told
the snowglobe's own PLC, `https://plc.<domain>` ([Your app in a snowglobe](your-app.md)).

The domain is `<globe>.local.snowglobe.at` unless the file names one: each snowglobe gets its own, so
the name router can tell them apart by name alone. `local.snowglobe.at` is ours, and its public DNS
points every name under it, at any depth, at `127.0.0.1`, so a name that escapes a snowglobe lands on
your machine, not on someone else's server. A `domain:` line in the file, or `SG_DOMAIN`, picks
another. Pick freely, but not one under `.test`, `.local`, `.localhost`, `.invalid` or `.example`: the
stack comes up there, but a PDS refuses an OAuth client at such a name, so nobody can sign in through
a group host or PDSls. A domain outside `local.snowglobe.at` has to resolve to `127.0.0.1` the same
way for the router to reach it, and two snowglobes cannot be up at one domain: `up` refuses the
second. Set `SG_DOMAIN` in the environment or in `.env` and the same stack comes up under that domain:
`<name>.<domain>` for each PDS, with handles at `<name>.<domain>` for the one with `bare_handles`;
apps follow the domain, at `<name>.app.<domain>`. In `.env`, write the domain itself (quotes, `export`
and a trailing comment are fine); the scripts refuse a `${...}` there, which compose would expand and
they would not. Your one CA can vouch only for names under `local.snowglobe.at`, a domain outside it
that it was made under, and `plc.directory` ([The CA](browser.md#the-ca)). For another domain outside
`local.snowglobe.at`, delete `<state root>/ca/` and run `up` again; that makes a new CA, which you
trust again, and every snowglobe then uses it.

The snowglobe knows no app. It has no app's accounts, invite codes, lexicons or ports. It gives an app
tools to make its own ([Your app in a snowglobe](your-app.md)), and using them is optional.

## The network's page

`https://<domain>/` is the network's own page (`page/index.html`): every service and its
health, every account on each PDS, the apps `snowglobe app` routed, and the network's writes
from Jetstream, the last 24 hours, then live. nginx serves it with this snowglobe's relays (`stack/page/snowglobe.conf`), a fixed GET-only path per read, so the page
asks nothing but `<domain>`. `snowglobe up` and `snowglobe app` write what it lists into
`<state>/https/nginx/snowglobe.json`. Open it from a browser set up as in [From a browser on your own
computer](browser.md#from-a-browser-on-your-own-computer), or read the facts it shows from a script: `curl -s --cacert ~/.local/share/snowglobe/ca/ca.crt https://snowglobe.local.snowglobe.at/snowglobe.json`
prints them as JSON. The file lists the snowglobe's services, its PDSes and group hosts (each with the path the page
reads its accounts from; the handles and DIDs are not in the file) and its apps, so a test or tool can find where things
are without a copy of the snowglobe's file.

## PDSls: browsing the network's records

`https://pdsls.<domain>/` is [PDSls](https://github.com/notjuliet/pdsls), the record browser at
pds.ls, for this network: `https://pdsls.<domain>/at://alice.<domain>` shows her repo, its
collections and records, as `https://pds.ls/at://...` does on the real network. Apps that link to
pds.ls point their links here on a snowglobe. `stack/pdsls/` builds it from a pinned upstream commit
with `stack/pdsls/network.patch`, which lets the page that loads it give it a network's addresses (unset,
it is the public network's, unchanged), and `stack/pdsls/server.mjs` serves it with this network's: the PLC
at `plc.<domain>`, Jetstream and the relay as the stream page's defaults, and the lexicon authority
for every NSID. It looks up handles and `did:web` documents for names under the domain only, and
turns off what has no stand-in here: DNS lookups, Bluesky search and avatars, backlinks, Spacedust,
the public font host, link previews. Signing in uses a client at its own address, so editing records
works against the snowglobe's PDSes.

A record's Schema tab shows its lexicon when the authority holds it and PDSls's parser accepts it.
Some lexicons fail that parser, as they would on pds.ls. Examples are the opensocial proposal's
lexicons (a `space` definition, a `space-ref` format) and atmo's permission set. The record view
still works for them.

## Images: an image CDN for this network

Apps show account images (avatars, banners, an event's picture) through Bluesky's image CDN,
`https://cdn.bsky.app/img/<preset>/plain/<did>/<cid>@<format>`. That CDN cannot reach a snowglobe's
PDSes, so on a snowglobe those images are broken. With `services.cdn: true`, `https://cdn.<domain>`
answers the same paths: it finds the account's PDS on the network's PLC directory and serves the blob
from there, as stored (the preset and format are accepted and ignored). An app that takes its image
CDN as a setting points it at `${services.cdn.url}` and keeps its image template. It serves images
only, as Bluesky's does, up to 10 MiB. It refuses a `did:web` or a PDS outside the domain and follows
no redirect, so it never fetches from outside the network, and keeps nothing but each account's PDS,
for ten minutes. `stack/cdn/` builds it,
with no dependencies but Node.

## The name router

**Where it runs.** Linux and Windows (snowglobe inside WSL 2), with Docker Engine or Docker Desktop. On
macOS there is no router yet, and nothing in this section applies: one snowglobe takes `127.0.0.1` and is
reached by name; for a second, add a loopback address first (`sudo ifconfig lo0 alias 127.0.0.2`,
[Configuration](configuration.md)), then reach its names through a hosts entry or `curl --resolve`.

**What it gives you.** Several snowglobes up at once, each reached at its own names on port 443, from
any program (a browser, `curl`, the app you are testing) with no hosts file, proxy or per-tool name
mapping. A hosted globe is reached the same way, by name.

**What it costs.** One more container, and every snowglobe's names go through it: if it fails, every
snowglobe loses its names at once (each one's own ports, like the PLC's, still answer). It joins every
snowglobe's Docker network, so it can reach each one's nginx; the snowglobes still cannot reach each
other. `up` and `down` take a machine-wide lock and make a few more Docker calls. Only 443 is routed:
the PLC, Jetstream and MailDev stay on each snowglobe's own `127.0.0.N`, which `snowglobe env` prints.

**When to turn it off or put it elsewhere.** Most people never do. `SG_ROUTER=off` is for ruling the router out
when you suspect it, or for one snowglobe with no extra container. `SG_ROUTER_ADDRESS` and
`SG_ROUTER_PORT` are only for when something else already holds `127.0.0.1:443`.

**How it works.** One name router serves every snowglobe on the machine: a stock nginx (the image each snowglobe's nginx
runs) in an ordinary container named `snowglobe-router`, with port 443 published on `127.0.0.1`. It reads
the name each TLS connection asks for and passes the connection, still encrypted, to the nginx of the
snowglobe whose domain the name is under, which it reaches by container name on that snowglobe's
Docker network; each snowglobe's nginx serves its own certificate. The longest domain wins, so a
snowglobe still on the shared `local.snowglobe.at` keeps working beside ones under it, and a name under
no snowglobe's domain is closed. It is how a hosted globe works too, where the cluster's gateway routes
by name. Because it needs only a published port, it needs no Docker setting.

`snowglobe up` adds the snowglobe's route, joins the router to the snowglobe's network and starts the
router if it is not running; `snowglobe down` takes the route away and the router off that network
before compose removes it, and removes the router with the last route. Snowglobe puts nothing else
on the router's own network, `snowglobe-router`. `snowglobe ls` ends with a line saying whether
it runs and what it routes. A quiet connection is kept for a day end to
end: the router's `proxy_timeout` is `24h` (nginx's own default is 10 minutes), and so are the read and send
timeouts of each snowglobe's nginx at the websocket locations (a PDS's and the relay's `subscribeRepos`,
Jetstream's `subscribe`), so a feed or a firehose on a quiet network stays open through a long test. Every
other request keeps its hour, and so does an app's websocket. On Windows the router is a container in
Docker Desktop's engine, with its published port forwarded to Windows too, so a Windows browser reaches it
([From a browser on your own computer](browser.md)). With `SG_ROUTER=off` there is
none: a new snowglobe takes the first
free address from `127.0.0.1` as before 0.5.0, and only the one on `127.0.0.1` is reached by name
(`SG_BIND=127.0.0.1` puts one there; `up` fails, saying so, when its snowglobe is elsewhere). A snowglobe
on `127.0.0.1` (set with `SG_BIND`, or made before 0.5.0 and still running) holds the router's address,
so the router does not start while it runs, and `up` says how to move it.

There is one router per machine. When `127.0.0.1:443` is taken, `SG_ROUTER_ADDRESS` (a `127.x.y.z`
address) and `SG_ROUTER_PORT` say where it goes instead. Public DNS still sends every name to
`127.0.0.1:443`, so a name reaches a moved router only through a hosts entry (for another address, on
port 443), a forwarded port, or `curl --resolve <name>:<port>:<address>`. A hosts entry cannot carry a port:
with another port the URL needs it (`https://<name>:8443/`) or `curl --resolve`. `up` asks the router where it is set to be, not where the
name resolves. They apply only when the router is made, and a router that runs is never moved: an `up`
with a different address or port while it runs is refused and leaves it as it is. To change them, `down`
every snowglobe (the router goes with the last one), then `up` with the new setting. Keep the same settings
for every snowglobe command (in the environment or `.env`): a `down` that has to make a lost router again
uses them, 127.0.0.1:443 with none.

**Upgrading from 0.9.1 or earlier.** Those versions ran the router on the host's network, and `up` does
not replace it: it refuses, naming that router, and starts nothing. (1) `snowglobe down` every
snowglobe with the old version; its `down` removes the router with the last one. (2) Install the new
version. (3) `snowglobe up`. `docker rm -f snowglobe-router` also clears it.

## The file and the commands

One file says what a snowglobe runs: `snowglobe.yml`. It belongs in an app's repo, next to the lexicons
it publishes, and is committed. Everything the snowglobe makes while it runs (the CA's key, passwords,
invite codes, app routes) goes in the snowglobe's state folder, in your own account and in no repo
([What it writes](#what-it-writes)).

```yaml
globe: bookclub                  # lowercase letters and digits; the snowglobe's own name
# domain: bookclub.local.snowglobe.at   # every name below is under it; left out, it is this, the globe's own

pds:                             # at least one; each is pds-<name> at https://<name>.<domain>
  - name: alpha
    image: spaces-alpha-20261124 # a short name (pinned by digest), or any image reference. Short names:
                                 # spaces-alpha, the spaces alpha of 2026-10-01 (79d6307e), and
                                 # spaces-alpha-20261124, the one of 2026-11-24 (1f510f8e, at:space/ URIs)
    bare_handles: true           # handles <name>.<domain>; at most one PDS. Others: <name>.<pds>.<domain>
    invites: required            # open (default) or required
    env:                         # optional: more settings for this PDS (see "Settings for a PDS or a group host")
      PDS_SERVICE_NAME: bookclub
  - name: regular
    image: ghcr.io/bluesky-social/pds:0.4.5037

grouphosts:                      # optional; each is grouphost-<name> at https://<name>.<domain>
  - name: gh                     # its groups' handles are <group>.gh.<domain>
    kind: atgrp                  # group-host, the Atmosphere Groups host, built here unless build: or image:
    env:                         # optional, as for a PDS
      SERVICE_NAME: bookclub
  - name: os
    kind: opensocial             # atproto-group-host; deprecated, use atgrp
    build: ../atproto-group-host # a folder with a Dockerfile, from this file's folder; or image:

services:                        # each true or false; these are the defaults
  relay: auto                    # auto: on with Jetstream, which reads it, or more than one PDS
  jetstream: true
  tap: false                     # off by default. true, or a map for an app that takes events from it:
                                 #   tap: { webhook: ${apps.myapp.url}/api/webhook, signal_collection: com.example.thing }
                                 # the app reads Tap at ${services.tap.url}
  slingshot: true                # needs jetstream
  pdsls: true
  cdn: false                     # true: account images at cdn.<domain>, in Bluesky's CDN shape

lexicons:
  authority: alpha               # the PDS lex-authority is made on (the bare-handle PDS by default)
  publish: lexicons              # a folder next to this file; up publishes every lexicon in it

accounts:                        # <name>@<pds>; up makes each one
  - owner@alpha
  - reader@regular

apps:
  - name: bookclub
    local: { port: 5173, handles: bc }   # https://bookclub.app.<domain>; handles: only for an app that hands out
                                         # handles of its own, as a PDS does. Names under bc.<domain> then go to the app
```

`snowglobe check` says what is wrong with a file, one line per problem, and touches
nothing. A name used twice, a PDS named like a service, an app's handle ending that is a PDS's
name, a handle longer than DNS allows: each fails here, before anything starts. `hosted` and
an app's `hosted` are read and checked for a snowglobe hosted on a server; a local snowglobe does
not use them. A hosted snowglobe, such as lighthouse, also runs one PDS and
one group host today, whatever its file lists.

**Group hosts** are optional. Each one runs beside the PDSes as a service of its own at
`https://<name>.<domain>`, with every group's handle under `<name>.<domain>`; nginx, the
certificate and the network page (its health, and its groups under accounts) get each one, as they
get each PDS, and the relay crawls it. Every group is an account of its host, so the relay lets
a group host have 100,000 accounts, where a PDS keeps the relay's default of 100. There are two kinds.
`opensocial` is deprecated in favour of `atgrp`; use `atgrp` for anything new.

`atgrp` is [group-host](https://github.com/bluesky-social/group-host), the host of the
[Atmosphere Groups](https://tangled.org/atmospheregroups.org/spec) spec (`org.atgrp`). It runs as its
release does: the host and its console from one image, the console at `https://<name>.<domain>/` and
the host's methods, OAuth and `/.well-known/` under the same name. The released image cannot sign
anyone in on a snowglobe, so `up` builds that release with a small patch (`stack/group-host/`,
[An atgrp group host, built locally](how-it-works.md#an-atgrp-group-host-built-locally)), or pulls that
build where snowglobe has published it. `build:` (a checkout, with its own Dockerfile) or `image:`
runs another build, which must be group-host 0.7.0 or later (snowglobe sets `HANDLE_RESOLVERS=well-known`, which
an earlier host takes for a resolver's address, so every handle lookup fails), take the patch's two settings and, as the release's image does, have `group-host`
and `node` on its path and the console at `/app/build`: snowglobe runs the two with those, and both
health checks ask with node. Its groups' spaces need members on a PDS of the
spaces alpha it was made for, `image: spaces-alpha-20261124`, and members' PDSes learn its space types
and permission sets from the lexicon authority: put the spec's `lexicons/org/atgrp/` in your
`lexicons.publish` folder. The host itself reads another app's permission set, which an app signing in
as a group may ask for, from public DNS, so one published only on a snowglobe is not found. Anyone may
start a group. An app proxies a member's call to it at
`${grouphosts.<name>.did}#atgrp`.

`opensocial`, the older kind, is deprecated. It still works unchanged, and will be removed in a later
release. Switching a host to `atgrp` carries no group over: it starts empty, in a volume of its own,
and the old one, `<project>_grouphost-<name>-data`, stays until `docker volume rm`. `opensocial` is
[atproto-group-host](https://github.com/tompscanlan/atproto-group-host), which publishes no image,
so `up` builds it from a checkout with the repo's own Dockerfile, on every run (Docker's cache keeps
an unchanged one quick). The checkout is the group host's `build` folder in the file, else
`SG_OPENSOCIAL_BUILD` (a path from where you run the command), so a file shared between
machines can leave it out:

```bash
git clone https://github.com/tompscanlan/atproto-group-host ../atproto-group-host
SG_OPENSOCIAL_BUILD=../atproto-group-host snowglobe up ../myapp/snowglobe.yml
```

`image:` in place of `build` runs a built image instead. With neither, and the variable unset,
`render` and `up` stop before anything changes and say so. A group host makes its groups' accounts
itself, takes no invite code, and resolves every name under the domain through nginx, its members'
handles too. A group's handle resolves on the machine as soon as the group is made, like any handle.

### Settings for a PDS or a group host

A `pds:` or `grouphosts:` entry takes an optional `env:`, a map of `NAME: value`, for the settings the
server reads that snowglobe does not set: how a PDS or a group host shows itself, the terms it links,
the names a group host may not give out, and the rest of what its own documentation lists. The server's
container gets them after snowglobe's own, so a value here replaces snowglobe's for a name in the list
below that a file may change.

```yaml
pds:
  - name: main
    image: ghcr.io/bluesky-social/pds:0.4.600
    invites: required
    env:
      PDS_SERVICE_NAME: atmo.social
      PDS_PRIMARY_COLOR: "#155dfc"
      PDS_TERMS_OF_SERVICE_URL: https://legal.host.atmo.social/terms
grouphosts:
  - name: gh
    kind: atgrp
    env:
      INVITE_REQUIRED: "true"            # snowglobe starts it as false, so anyone may start a group
      RESERVED_ADDRESSES: www,pds,help
      SERVICE_NAME: atmo.garden
      SIGNUP_PDS: ${pds.main.url}
```

A value is a string. YAML turns a bare `1.0` into the number 1, `0x1F` into 31 and `007` into 7 before
snowglobe sees it, so quote anything that is not a plain integer or `true`/`false`. It may hold `${name}` placeholders
as an app's `env:` does ([the names](your-app.md#snowglobe-env-know-where-things-are); `$$` is a literal
`$`). A server's settings are fixed when it starts, which is before `up` has made any account, so only
the names the file alone gives work here: the addresses of the PDSes, group hosts, apps and services,
`domain`, `globe`, and an account's `.handle` and `.pds`. The names `up` fills in afterwards are
refused, with an error at the setting: an account's `.did` and `.password`, `lexicons.authority.did`,
`accounts.file`, `ca.file` and the mail page's address. So a group host cannot take `HOST_ADMINS` as
`${accounts.alice.did}`. Run `up`, read the DID (`snowglobe env`, or the account's line in
`<state>/accounts.env`), write it into the file, and run `up` again: the host is recreated with it, and a
DID does not change while the PDS's data is kept.

`snowglobe check` and `up` refuse a name that wires the server into the network, because nginx, the
certificate, the name router, the relay or one of snowglobe's commands depend on it, and say which at
`pds[0].env.<NAME>`:

| Server | Refused, and why |
| --- | --- |
| A PDS | `PDS_PORT`; `PDS_HOSTNAME`, `PDS_SERVICE_DID`, `PDS_SERVICE_HANDLE_DOMAINS`, `PDS_HANDLE_DOMAINS` (its name and its handles' domain); `PDS_INVITE_REQUIRED` (set it with `invites:`); `PDS_EMAIL_SMTP_URL` (mail goes to the mail page); `PDS_LEXICON_AUTHORITY_DID` (`up` sets it); `PDS_DEV_MODE` and `PDS_DISABLE_SSRF_PROTECTION` (it runs as on the real network, on addresses that are all private); `NODE_EXTRA_CA_CERTS`, `NODE_OPTIONS`, `SG_RESOLVE_DOMAIN` (the CA, and names under the domain); `PDS_DATA_DIRECTORY`, `PDS_BLOBSTORE_DISK_LOCATION` (its volume); `PDS_DID_PLC_URL` (the globe's PLC); `PDS_CRAWLERS` (the relay crawls it); `PDS_ADMIN_PASSWORD`, `PDS_JWT_SECRET`, `PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX` (secrets `up` keeps) |
| An `atgrp` group host | `PORT`; `PUBLIC_URL`, `SERVICE_DID`, `HANDLE_DOMAIN` (its name and its groups' handles); `CONSOLE_URL` (the console is at the host's name); `DATA_DIR`; `PLC_URL`; `HANDLE_RESOLVERS`; `EXTRA_CA_CERTS`, `PRIVATE_ADDRESSES` (the patch's settings, which let it trust the CA and reach nginx); `DID_WEB_SCHEME`, `DID_WEB_HOSTS` (did:web is read over https through nginx) |
| An `opensocial` group host | `PDS_PORT`; `PDS_HOSTNAME`, `PDS_SERVICE_HANDLE_DOMAINS`, `HOST_PUBLIC_URL`, `HOST_LOOPBACK_URL` (its name and its groups' handles' domain); `PDS_INVITE_REQUIRED` (it makes its groups' accounts itself); `PDS_LEXICON_AUTHORITY_DID` (`up` sets it); `PDS_DEV_MODE` and `PDS_DISABLE_SSRF_PROTECTION` (it runs as on the real network, on addresses that are all private); `NODE_EXTRA_CA_CERTS`, `NODE_OPTIONS`, `SG_RESOLVE_DOMAIN` (the CA, and names under the domain); `PDS_DATA_DIRECTORY`, `PDS_BLOBSTORE_DISK_LOCATION` (its volume); `PDS_DID_PLC_URL`, `HOST_PLC_URL` (the globe's PLC); `PDS_CRAWLERS` (the relay crawls it); `PDS_ADMIN_PASSWORD`, `PDS_JWT_SECRET`, `PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX` (secrets `up` keeps) |

The settings snowglobe sets that a file may change are policy: for a PDS, `PDS_BSKY_APP_VIEW_URL`,
`PDS_BSKY_APP_VIEW_DID`, `PDS_REPORT_SERVICE_URL`, `PDS_REPORT_SERVICE_DID` (the AppView and report
service, which resolve to nothing by default), `PDS_EMAIL_FROM_ADDRESS`, `LOG_ENABLED` and `NODE_ENV`;
for an `atgrp` group host, `INVITE_REQUIRED` (snowglobe sets `false`), `RATE_LIMITS` (`off`) and
`SIGNUP_PDS` (the PDS init seeds). Every other name passes to the server unread, and a server that
does not read it ignores it, or, as group-host does for a malformed value, refuses to start and says
which. A raised `BLOB_UPLOAD_LIMIT` on a group host wants the console's `BODY_SIZE_LIMIT` raised with
it, and the console's is snowglobe's (50 MiB).

An `atgrp` group host (0.15.0 and later) asks DNS servers for the `_lexicon` TXT record of another app's
permission set, which an app signing in as a group names (`DNS_SERVERS`, default `1.1.1.1:53,8.8.8.8:53`).
Those are the public servers, so on a snowglobe the question leaves the machine, and a permission set
published only on a snowglobe is not found. The globe's own DNS (`grouphost-<name>-dns`, dnsmasq) answers A
records only, for every name under the domain, and serves no TXT records, so there is nothing there to point
`DNS_SERVERS` at: lexicon lookups under the globe's domain are not served (0.8.0 could not either). A file
may still set `DNS_SERVERS`, for a resolver of its own that serves them.

`up` seeds what the file asks for, every run, and a rerun changes nothing that is already there:

- **accounts**: each one is made with `snowglobe account` ([Tools for an app](your-app.md#tools-for-an-app)). Its login goes to
  `<state>/accounts.env` as `<NAME>_*` on the PDS with bare handles (else the first), where init's
  `alice` and `bob` are, so `alice@alpha` is init's own alice; on any other PDS as
  `<NAME>_<PDS>_*`, so `reader@regular` is `READER_REGULAR_*`. Passwords are generated and never
  printed.
- **lexicons.publish**: every lexicon in the folder, at any depth, goes into the authority as
  `snowglobe lexicons` does; an unchanged one is left alone, and other JSON is skipped.
- **apps[].local**: the route `snowglobe app <name> <port> [<handles>]` would make, set before the
  certificate and nginx, so both have it. A route made by hand with `snowglobe app` stays.

The commands, each `snowglobe <command>`:

| Command | What it does |
| --- | --- |
| `check [<file>]` | checks a file |
| `render [<file>] [--out <dir>] [--domain <domain>]` | writes the snowglobe it describes into `<state>/globe/`, or `<dir>` (`up` does this itself); `--domain` replaces the file's domain, for a copy beside another snowglobe |
| `certs [--check]` | makes your CA, once, and the leaf nginx serves (`up` does this itself) |
| `trust [--remove] [--dry-run] [--no-sudo]` | puts your CA in the system and browser trust stores, or takes it out ([From a browser on your own computer](browser.md)) |
| `ls` | lists the snowglobes on this machine: name, domain, up or down, and the file that owns each; then whether the name router runs, and what it routes |
| `up [<file> \| <name>] [-f <file>] [--default]` | brings the snowglobe up and seeds it ([Up and down](#up-and-down)) |
| `down [<file> \| <name>] [-f <file>] [-v]` | stops it; `-v` drops its volumes too |
| `env [--app <name>] [--secrets] [--dotenv]` | prints the settings an app is handed ([An app's settings](your-app.md#snowglobe-env-know-where-things-are)) |
| `run [--app <name>] [--] <cmd>` | runs a command with the app's settings, trusting the snowglobe's CA ([Running a command](your-app.md#snowglobe-run-settings-and-the-ca)) |
| `account`, `invite`, `lexicons`, `app` | make an app's own accounts, invite codes, lexicons and routes ([Tools for an app](your-app.md#tools-for-an-app)) |
| `version \| --version \| -v` | prints `snowglobe <version>`; `up` prints the same line first, so a log says which version made it |

Exit 2 means the command was called wrong, and 1 that the snowglobe refused.

## Which snowglobe, and where it lives

A command acts on one `snowglobe.yml`: the one you name, else `SG_FILE`, else the nearest
`snowglobe.yml` in the folder you are in or above it. `up` with none of these refuses, because
starting something by accident is worse than asking; `up --default` runs the default file in this
repo, `snowglobe.default.yml` (one PDS, `main`, with `alice` and `bob`). The other commands
fall back to that default.

The file's `globe:` line names the snowglobe. The name gives its state folder, `<state>`, which is
`<state root>/<name>` in your own account, not in the checkout: `~/.local/share/snowglobe` on Linux
and WSL (under `XDG_DATA_HOME` if you set it), `%LOCALAPPDATA%\snowglobe` on Windows. Beside the
snowglobes' folders is `ca/`, your one certificate authority, which they all use. The name also
names the Docker Compose project, unless `SG_PROJECT` is set. A state folder remembers the file that
owns it, and `up` refuses a second file that says the same `globe:`: give one of them another name.
`snowglobe ls` lists them, and `up` and `down` take one by its name from any folder; `down` works
even when the file that owned the snowglobe is gone, `up` needs a file (`up -f <file>`).
The name is the file's `globe:` line, so `up <name>` finds the file that owns it. If you have since
changed that line, `up <name>` stops before it starts anything and says what the file calls itself
now: put the old name back to bring the old snowglobe up, or run `snowglobe up <file>` to start the
renamed one as a new snowglobe.

Docker keeps each snowglobe's data (the PDS, the PLC directory) in volumes named after the project,
and `snowglobe down` leaves them, so the next `up` finds the same accounts. If the volumes outlive
the state folder (you deleted the folder, or changed `XDG_DATA_HOME`), `up` stops with `init failed`
because `alice` already exists; the PDS's log (`docker logs <globe>-pds-main-1`) says `Handle already taken`. Run `snowglobe down -v` to
delete the volumes and start clean, or give the file another `globe:` name.

## Up and down

```bash
snowglobe up --default   # certificates, then the services
snowglobe down           # stop it; -v also drops its volumes (every account and DID)
```

Both run the one compose file `snowglobe up` last rendered, from the repo root:

```bash
snowglobe up ../myapp/snowglobe.yml   # another snowglobe than the default (or -f ../myapp/snowglobe.yml)
snowglobe down -f ../myapp/snowglobe.yml   # -f works the same on down
snowglobe ls                          # every snowglobe on this machine, and which are running
snowglobe up myapp                    # one of them by its name, from any folder
snowglobe down myapp                  # and stop it the same way
snowglobe prune                       # list the ones left behind; --yes removes them
docker compose -p <project> --project-directory . -f <state>/globe/compose.yml ps
```

`-f <file>` and a file's path name the same thing: the `snowglobe.yml` to act on, from any folder. Use
`-f` when you want it to read plainly in a script, and when the snowglobe's file has moved: `up` by
name needs the file that owns it, and `up -f <new path>` hands the snowglobe to the file at its new
place. With neither, `up` and `down` read the nearest `snowglobe.yml` in the folder you are in or
above. Give one or the other, not both.

`snowglobe down -v` drops the snowglobe's volumes, and with them the fixed secrets (`secrets.env`)
an older snowglobe kept for its data, so the next `up` starts over with random ones. A plain `down`
keeps both, and so does a `down -v` that fails. If Docker cannot say whether a snowglobe has data,
`up` stops before it saves any secret; start Docker and run it again.

`snowglobe up` is safe to rerun; a rerun leaves the running services as they are, and only the
one-shots `init` and `relay-init` (and `relay-init-grouphosts`, with group hosts) run again. A
rerun on a changed file stops what the file no longer runs. When a PDS or a group host, or nginx in
front of them, started after the relay did, `up` restarts the relay before it returns: a relay that
was running when a PDS went away can wait a long time before it redials it, so what the PDS writes
meanwhile comes through late, or not for minutes, and the same goes for a group host, which the
relay crawls like a PDS. It refuses a PDS named for a handle ending an app
claimed with `snowglobe app`, before it writes anything. It makes the leaf certificate if there is
none, brings the stack up and routes its domain through the [name router](#the-name-router), makes the lexicon authority (`lex-authority.<domain>` on the file's
`lexicons.authority` PDS, the bare-handle PDS by default),
brings the stack up again with `SG_LEXICON_AUTHORITY_DID` so every PDS starts with it. On a snowglobe with
no data yet the first of the two is only the PDSes, nginx and MailDev, and the rest starts once, in the second. It writes no
settings file for an app: `snowglobe env` prints them ([An app's settings](your-app.md#snowglobe-env-know-where-things-are)).
The base init seeds `alice` and `bob` and a 100-use `SG_INVITE_CODE`
into `<state>/accounts.env`, on the PDS with bare handles (else the first). Nothing else is seeded.

Last, `up` looks the snowglobe's domain up the way an app on this machine does (the hosts file and DNS),
connects to port 443 there, and fails unless what answers is the snowglobe itself, with its own certificate.
Every other request `up` makes goes to the snowglobe's address directly, so before this a snowglobe no app
could reach by name came up with exit 0. Where the name router does not run, that is a snowglobe that is not
on `127.0.0.1`. The message says what it found (a name that does not resolve, nothing taking the connection, or
something else answering) and what to do. For a snowglobe that landed on another address it names the `bind`
files to remove before the next `up`: its own, since a rerun keeps the address, and those of the snowglobes that
keep `127.0.0.1`, running or not, since `up` passes over an address one of them keeps. `SG_BIND` overrides
both, and the message says so when it is set. The snowglobe is left running. One case only warns: with no
router, another of your snowglobes on `127.0.0.1` (its certificate is from your CA), since then only one is
reached by name, as two side by side are meant to run.

Published ports, all on the snowglobe's own loopback address: 443 (nginx), the proxy (`SG_PROXY_PORT`, 1080), the PLC (`SG_PLC_PORT`), Jetstream
(`SG_JETSTREAM_PORT`, `SG_JETSTREAM_METRICS_PORT`) and maildev (`SG_MAILDEV_WEB_PORT`,
`SG_MAILDEV_SMTP_PORT`), and Tap when it is on (`SG_TAP_PORT`, 2480). The PDS, relay and Postgres ports are not published: reach a PDS by its
https name. The first `up` of a snowglobe picks its address, the first `127.0.0.N` from `127.0.0.2` that no
other snowglobe has kept and nothing answers on (`127.0.0.1` is the name router's; where the router does not run,
it starts from `127.0.0.1`), and keeps it in the `bind` file in the snowglobe's state folder. That is why a second
snowglobe starts beside the first with no settings. A snowglobe that kept `127.0.0.1` before 0.5.0 moves to a free
address on its next `up`, once it is down. Set `SG_BIND` (in the environment or `.env`; the scripts read it as
compose does) to choose the address yourself; the router follows it. The scripts refuse anything but a
`127.x.y.z` address: the snowglobe's logins are throwaway, so it is never published beyond this machine.

`snowglobe prune` removes snowglobes that are left behind, which `down` never does: for each it runs
`down -v` and then deletes the state folder, so the snowglobe is gone from `snowglobe ls`. It takes a
snowglobe only when it is down and the file that owned it is gone (`ls` shows `(gone)`); with
`--older <days>` it also takes any that is down and was last used that many days ago or more. It never
takes one that is up, or one used in the last hour. On its own it only lists what it would remove;
`snowglobe prune --yes` removes them, and `snowglobe prune --older 14 --yes` those not used for two
weeks as well. Every account and record in a pruned snowglobe is gone with it. Your CA stays. A suite
that names a snowglobe per run leaves one behind each time, so run it now and then, or at the end of
the suite.

`snowglobe down` runs `docker compose down` (with `-v` when given) and never deletes the state folder. Then the
name router stops routing to the snowglobe, and is removed when no snowglobe is left to route. The PLC's
database is a named volume (`plc-db`), so a `down` without `-v` keeps every DID along with the
PDSes. After `-v`, the next `snowglobe up` starts over: init reseeds `alice` and `bob` and rewrites
`<state>/accounts.env` from scratch, so the logins the tools wrote there are gone along with their
accounts (run `snowglobe account` and `snowglobe invite` again), and the authority is made again with
a new DID.

## What it writes

Everything is kept in `<state>`, the snowglobe's own folder ([above](#which-snowglobe-and-where-it-lives)),
and nothing in the checkout:

- `<state>/accounts.env` (mode 600): logins. `SG_INVITE_CODE`, `ALICE_*` and `BOB_*` from init,
  `LEX_AUTHORITY_*`, and whatever the [tools for an app](your-app.md#tools-for-an-app) add.
- `<state>/globe/`: the rendered snowglobe, nothing secret. `compose.yml`, `nginx/` (each PDS's and
  group host's server and the page's relays to it), `leaf-names` and `globe.env` (the facts the scripts read).
  `snowglobe up` writes it again on every run; `snowglobe render` writes it alone.
- `<state>/https/`: `leaf.crt` and `leaf.key` (what nginx serves), and `apps` and `nginx/` (the app
  routes and the page's `snowglobe.json`).
- `<state root>/ca/`: `ca.crt` and `ca.key`, your CA, one for all your snowglobes ([The CA](browser.md#the-ca)).
- `~/.local/share/snowglobe/.router/`: the [name router](#the-name-router)'s `routes/`, one file per compose
  project it routes, and the `nginx.conf` written from them. It is there whatever `XDG_DATA_HOME` says.

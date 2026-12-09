# How it works

## What runs, and how it's wired

- **Each PDS has an https name.** A PDS's `PDS_HOSTNAME` is `<name>.<domain>`, such as
  `main.snowglobe.local.snowglobe.at`. A PDS with `bare_handles` takes handles under the domain itself;
  every other PDS takes its own (`.regular.<domain>`). Each runs with `PDS_DEV_MODE=false`, as
  on the real network.
- **The name router sends each name to its snowglobe.** Public DNS answers every name under
  `local.snowglobe.at` with `127.0.0.1`, where one router for the machine reads the name a connection
  asks for and passes the connection, still encrypted, to the snowglobe whose domain it is under
  ([The name router](snowglobe.md#the-name-router)).
- **nginx routes by name within the snowglobe.** It answers on port 443 of the snowglobe's own
  address with a certificate from the snowglobe's CA, and
  passes the name through, so a PDS can answer `/.well-known/atproto-did` for a handle. A name
  nginx does not list gets no certificate.
- **The PDSes reach each other over TLS.** Inside Docker, nginx also answers to every PDS's name,
  and each PDS trusts the CA. Inside each PDS, every name under the domain resolves to nginx
  instead of `127.0.0.1` (inside a container that would be the container itself), so a PDS can
  fetch the sign-in metadata of your app at `<name>.app.<domain>` or of PDSls.
- **The relay dials wss**, which is why it is built locally (see [The relay, built
  locally](#the-relay-built-locally)). Its `listHosts` shows a host only once it has sent an event.
- **`relay.<domain>` also answers `com.atproto.sync.listReposByCollection`**, which an app's bulk
  backfill asks a relay for (contrail's does) and the relay itself does not answer. As indigo's
  firehose splitter does in front of a real relay, nginx sends that one path to `collectiondir`,
  indigo's directory of which accounts hold records in which collection, built from the relay's
  indigo commit (`stack/collectiondir/Dockerfile`) with two patches: one like the relay's, because
  its crawl refuses private addresses too, and one so its crawl reads its own rate limit, without
  which it stalls after the first page. Only that path reaches it; its admin API stays on the
  compose network. It reads the relay's firehose from its first start, and `relay-init` has it
  crawl each PDS, so an account that wrote before it started is listed too. `relay-init` gives
  every PDS to the relay first and never waits on `collectiondir`, so a directory that is down
  leaves the relay, Jetstream and Tap as they were.
- **The relay crawls each group host as it does a PDS.** A group's writes reach Jetstream only
  through the relay. `relay-init-grouphosts`, a one-shot of its own, waits for each group host to be
  healthy, then has the relay and `collectiondir` crawl it. `relay-init` waits for no group host, so
  one that is slow to start, or never healthy, holds up no PDS's crawl. A crawl the relay refuses for
  a group host is logged and does not fail `up`; one it refuses for a PDS does. Every group is an
  account of its host, and the relay marks a host's accounts past its 100th `host-throttled`, so
  after the crawl `relay-init-grouphosts` raises the host's account limit to 100,000 with the
  relay's admin `/admin/pds/changeLimits` (`GROUP_HOST_REPO_LIMIT` in `lib/render.mjs`); a refusal
  there is only logged too. A PDS keeps the relay's default.
- **Tap runs in the DNS container's network** (`tap-dns`), whose DNS answers every name under the
  domain with nginx. That is how Tap reaches an app's https name to send it events, and checks a
  handle (`alice.<domain>`) at its own name. Tap's port is published on the snowglobe's address, `SG_BIND`, at `<SG_TAP_PORT>` (2480)
  from that container. Tap finds an account when it writes in the signal collection. Its crawl of
  that collection's repos asks its relay, which inside the network is the relay itself
  (`http://relay:2470`, HTTP 404) or, with no relay, the PDS (HTTP 401); only `relay.<domain>` sends
  that request to `collectiondir`. So a repo written before Tap started is found when it next
  writes, and then its whole repo is fetched. That is how the Tap image this
  snowglobe pins behaves (indigo revision `4f47add4`).
- **Jetstream** is at `ws://<SG_BIND>:<SG_JETSTREAM_PORT>` (the snowglobe's own address) and at `wss://jetstream.<domain>`, reading the relay over the Docker network, so the relay
  runs even with one PDS: at start Jetstream asks the relay for the network's hosts, which a PDS refuses. It is
  Jetstream v2. It serves `/xrpc/network.bsky.jetstream.subscribeEvents`, which `@bsky/jetstream` clients such as
  contrail read, and the older `/subscribe`, which Slingshot, PDSls and the network page read. Its image is built from
  `stack/jetstream/Dockerfile`, the pinned Jetstream plus busybox for the health check; to move to another
  Jetstream, change the `FROM` line there, and `snowglobe up` builds it. A new snowglobe's first `up` waits a minute or two
  for it: Jetstream's first start tries to backfill each PDS directly, its HTTP client refuses the private addresses
  the PDSes have in Docker, and it then follows the relay. So Jetstream has only what is written after its first
  start: an earlier record never comes through Jetstream, though it is still on the PDS.

## Slingshot: handles and DIDs inside the network

`slingshot` is [Slingshot](https://tangled.org/jola.dev/microcosm-rs/tree/main/slingshot) from
microcosm-rs, built from a pinned commit (`stack/slingshot/Dockerfile`; upstream publishes no image), set
to the snowglobe's PLC and Jetstream. The public Slingshot cannot see an account on a snowglobe;
this one answers for it:

```sh
curl -sS --cacert ~/.local/share/snowglobe/ca/ca.crt \
  'https://slingshot.snowglobe.local.snowglobe.at/xrpc/com.bad-example.identity.resolveMiniDoc?identifier=alice.snowglobe.local.snowglobe.at'
# {"did":"did:plc:...","handle":"alice.snowglobe.local.snowglobe.at","pds":"https://main.snowglobe.local.snowglobe.at","signing_key":"zQ3..."}
```

It checks a handle both ways, which means it fetches `https://<handle>/.well-known/atproto-did`
from inside the compose network, and a handle's name exists nowhere but in nginx. So it runs in
the network namespace of `slingshot-dns`, a dnsmasq
that answers nginx's address for any name under `SG_DOMAIN` and nothing else, and its only
root is the snowglobe's CA. nginx reaches it as `slingshot-dns:8080`. `slingshot` is a name, not a
handle: on the PDS with bare handles `snowglobe account` refuses it. To recreate `slingshot-dns`, recreate `slingshot` with it.
To build another Slingshot, set `SG_SLINGSHOT_COMMIT` to a full microcosm-rs commit; it picks
the source and names the image.

## The relay, built locally

**The relay is built locally, not pulled.** Upstream's relay (`ghcr.io/bluesky-social/indigo:relay-<commit>`)
checks every host through an SSRF-safe transport that refuses loopback and private addresses, with
no setting to turn it off. Its admin `requestCrawl` accepts `localhost:<port>`, and the host check
then fails with `unsafe network address`, so the published image can never crawl a PDS on a snowglobe.
`stack/relay/Dockerfile` builds the same upstream commit with `stack/relay/allow-private-hosts.patch`, which
adds one opt-in setting, `RELAY_ALLOW_PRIVATE_HOSTS`, and copies the binary into the published
image. The setting covers both places the relay refuses those addresses: the host check, and the
firehose dialer for `wss://` hosts, which [a snowglobe](snowglobe.md) needs because its
PDS names resolve to nginx's private address. Pick another commit with `SG_RELAY_INDIGO_COMMIT`; it needs a published `relay-<commit>`
image, and the patch has to apply. The same setting picks the commit `collectiondir` is built from.

## An atgrp group host, built locally

`kind: atgrp` is [group-host](https://github.com/bluesky-social/group-host), whose releases are
published as `ghcr.io/bluesky-social/group-host:<version>`. The released host trusts only the public
certificate authorities built into it, and fetches what an account or an app names (a person's
sign-in at their PDS, an app's client metadata) from public addresses alone while its public URL is
https. On a snowglobe every name is nginx's, a private address, with a certificate from your CA, so
the released image signs nobody in. `stack/group-host/Dockerfile` builds the release's commit (0.15.0, which
`ghcr.io/bluesky-social/group-host:0.15.0` is, pinned there by digest) with
`stack/group-host/private-network.patch`, which adds two settings, both off unless set:
`EXTRA_CA_CERTS`, a PEM file of certificate authorities it trusts beside the public ones, and
`PRIVATE_ADDRESSES=on`, which lets it fetch from any address, on plain http as well as https (from
0.7.0 on, the guard's test-network mode has no https-only form). Every client the host builds trusts the extra authorities, the one for long reads (an account's repo, a
file) as well as the one for lookups. It copies the two programs into the release's image, which supplies the
console. The build needs GitHub, crates.io and knotless.dev (the registry of the atproto crate it
uses), and compiles Rust. The release's image is published for amd64 alone, so both stages are held
to `linux/amd64`, and a build on an arm64 machine runs under emulation. The image's `atgrp` command
does not read `EXTRA_CA_CERTS`, so it cannot reach a snowglobe's https names. `scripts/publish-images.mjs` publishes the image with the relay's, and `up`
pulls it where the registry has one built from the same files, else builds it.

Its data is in the volume `atgrp-<name>-data`, not `grouphost-<name>-data` as an `opensocial` host's
is: that host's image runs as root, and this one as `node`, which could not write what it left.

The host and its console run from that image as `grouphost-<name>` (port 2600) and
`grouphost-<name>-console` (2601). At `<name>.<domain>` nginx sends `/xrpc/`, `/oauth/`,
`/.well-known/`, `/img/` and its MCP server's `/mcp` to the host (the `subscribeRepos` websocket is under `/xrpc/`), and the rest to
the console; every name under it, a group's handle, goes to the host. The host is a Rust program,
which the Node preload that sends a PDS's lookups to nginx does not reach, so, like Slingshot, it runs
in the network namespace of a dnsmasq, `grouphost-<name>-dns`, that answers nginx's address for every
name under the domain, and nginx reaches it as `grouphost-<name>-dns:2600`. It publishes its groups to
the snowglobe's PLC, resolves a handle at its own name (`HANDLE_RESOLVERS=well-known`, over https), sends
someone with no account to the PDS init seeds, has no rate limits and lets anyone signed in start a group
(`INVITE_REQUIRED=false`; from 0.10.0 a host starts groups for its founders alone unless told otherwise):
a test network wants no gate. A file can change those three, and add the host's other settings
([Settings for a PDS or a group host](snowglobe.md#settings-for-a-pds-or-a-group-host)).
From 0.4.1 the host itself asks each relay in its `PDS_CRAWLERS` to crawl it, as it starts and every
20 minutes after; snowglobe sets none, and `relay-init-grouphosts` has the relay crawl it like a PDS.
To recreate `grouphost-<name>-dns`, recreate the host with it.

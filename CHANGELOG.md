# Changelog

Changes to the default stack that existing setups will notice:

## v0.12.0 (2026-12-29)

- **A new snowglobe starts in less than half the time.** One shaped like openmeet-garden's (a PDS, a
  group host, 100 lexicons) took 28 and 33 s where 0.11.0 took 71 and 79 s on the same machine, in
  turns. A service that is starting is asked twice a second whether it is ready, not every 5 s, with
  Docker Engine 25 and Compose 2.24 or later; older ones are asked as before. A snowglobe with no
  data yet starts its PDSes and nginx, makes the lexicon authority, and then starts everything else
  once. Lexicons are published many to a request, so a reader of the network's stream sees them in a
  few commits.
- **`up` no longer builds a small image it already has, which disturbed another `up`.** Every `up`
  built snowglobe's small images again, and Compose writes the project's name into what it
  builds, so each one put a new image behind a tag all snowglobes on the machine share, and left the
  old one behind untagged. Another `up` in progress then made its containers a second time.
  `docker image prune` removes the untagged ones. `SG_PREBUILT=0` still builds them each time.

## v0.11.0 (2026-12-29)

- **`snowglobe prune` removes the snowglobes left behind.** `down` never deletes a state folder, so
  every snowglobe ever made stayed in `snowglobe ls`, and its volumes stayed in Docker unless it was
  taken down with `-v`. `prune` lists the ones that are down and whose file is gone, and with
  `--older <days>` those not used for that long as well; `--yes` removes them, volumes and state
  folder. One that is up, or was used in the last hour, is never taken.

## v0.10.1 (2026-12-27)

- **`up` builds the relay on an Apple Silicon Mac.** The upstream relay image is published for amd64
  alone, so on an arm64 machine the build stopped with `no match for platform in manifest`
  ([#64](https://github.com/OpenMeet-Team/snowglobe/issues/64)). Both stages of `stack/relay/Dockerfile` are now held to
  `linux/amd64`, as the group host's already were, and the relay is built and run under emulation
  there; the first `up` compiles it, which is slower than on amd64. Nothing changes on an amd64
  machine. Thanks to @clxxiii ([#65](https://github.com/OpenMeet-Team/snowglobe/pull/65)).

## v0.10.0 (2026-12-14)

- **The name router is an ordinary container, so it can be reached on Docker Desktop.** It ran on the
  host's network, which on Docker Desktop is Docker's own VM, so `up` said it had started while
  nothing on the computer could reach it. It now publishes port 443 on `127.0.0.1`, on a network of
  its own (`snowglobe-router`), and joins the network of each snowglobe it routes, where it reaches
  that snowglobe's nginx by container name. It needs no Docker setting. `down` takes the router off a snowglobe's network before compose
  removes it. Each snowglobe still publishes its own ports on its own `127.0.0.N`, as before.
  On Windows (snowglobe in WSL 2, Docker Desktop's engine) the router now starts and routes by name, so
  several snowglobes run side by side and each is reached at its own name; `up` no longer tells a
  Docker Desktop user to set `SG_ROUTER=off`. Not on macOS yet. A snowglobe that was reached on
  `127.0.0.1` itself (made before 0.5.0, or with `SG_BIND=127.0.0.1`) holds the router's address: `snowglobe down` it
  (without `-v`; data and certificates stay) and `up` it again, and it takes its own `127.0.0.N`, which is
  where its own tools (PLC, MailDev, Jetstream's port) are then published.
- **A quiet websocket is kept for a day, not an hour.** Each snowglobe's nginx closed one that was quiet
  for an hour, which could end a long test. At the websocket locations only (a PDS's and the relay's
  `subscribeRepos`, Jetstream's `subscribe`, and the page's own feed) the read and send timeouts are `24h`
  now; every other request, and an app's websocket, keeps its hour. The name router's `proxy_timeout`
  is `24h` too (nginx's default of 10 minutes would have cut a quiet one). Run `snowglobe up` to pick it up.
- **`SG_ROUTER_ADDRESS` and `SG_ROUTER_PORT` say where the router is made when `127.0.0.1:443` is
  taken.** There is one router per machine. They apply only when it is made: `up` with a different
  setting while the router runs is refused, and the router is left (take every snowglobe down, then `up`
  again). `up` never gives a new snowglobe the router's address (`SG_BIND` still can: `up` says so, and
  the router does not start while that snowglobe runs). `up` asks the router where it is set to be, since
  public DNS sends every name to `127.0.0.1`. `down` makes a lost router again where the settings say.
- **A failed `down` can be run again.** The router leaves the snowglobe's network before anything else,
  and keeps the config it still runs by on disk until it has loaded a new one. A `down` touches the router
  only for a snowglobe it has to do with (it has a route, the router's config names it, or the router
  is still joined to its network), so a second `down` after a failed reload or removal finishes the job, and a
  `down` of any other snowglobe does not wait on the router. `snowglobe ls` shows a bad `SG_ROUTER_ADDRESS`
  as the problem and still lists.
- **`snowglobe version`, `--version` and `-v` print `snowglobe <version>`**, and `up` prints the same
  line first, so a log says which version made it.
- **Upgrading from 0.9.1 or earlier.** The router of those versions runs on the host's network, and
  `up` does not replace it: it refuses, saying a name router from 0.9.1 or earlier is still running, and
  starts nothing. (1) `snowglobe down` every snowglobe with the old version, which removes its router
  with the last one; (2) install the new one; (3) `snowglobe up`. Or `docker rm -f snowglobe-router`.
  `down` leaves such a router alone while another snowglobe is routed.

## v0.9.1 (2026-12-11)

- **nginx keeps its connections to a routed app open.** Each app's upstream (`snowglobe app`) has
  `keepalive`, and the app's servers send no `Connection: close` (a websocket's upgrade still goes
  through). Before, every request opened a new connection to the app, and through Docker Desktop's
  host gateway (Windows, macOS) a new connection now and then hung, so about one request in a hundred
  never reached the app, and a page of about 70 requests often lost one. Run `snowglobe up` to pick it up.

## v0.9.0 (2026-12-09)

- **`kind: atgrp` runs group-host 0.15.0.** `up` builds its 0.15.0 release with
  `stack/group-host/private-network.patch`, carried over: the release asks others' servers through
  atproto-client's guard now, so `PRIVATE_ADDRESSES=on` lets that guard ask any address (on http
  too), and `EXTRA_CA_CERTS` is as before; 0.15.0 builds a second client for long reads (an account's
  repo, a file), which the patch has trust the extra authorities too. Its handle resolver is set as
  `well-known`, the form 0.7.0 and later take (0.6.1's `well-known:https` stops them starting), so a
  `build:` or `image:` of 0.6.1 or earlier now starts but finds no handle; move it to 0.7.0 or later.
  From 0.10.0 a host starts groups for its founders alone unless `INVITE_REQUIRED` is `false`, so
  snowglobe sets it to `false`: anyone signed in may still start a group, as before. The image's tag
  changes, so the first `up` after this pulls or builds it again (the Rust build takes a while).
- **A PDS and a group host take extra settings: `env:` under a `pds:` or a `grouphosts:` entry.** A
  map of `NAME: value` the server's container gets after snowglobe's own, for what the server reads
  and snowglobe does not set (`PDS_SERVICE_NAME`, `PDS_TERMS_OF_SERVICE_URL`, a group host's
  `RESERVED_ADDRESSES`, `SERVICE_NAME`, `PRIMARY_COLOR`, `HOST_ADMINS`). Values take the same `${name}`
  placeholders as an app's `env:`, except the names filled in after `up` (an account's DID, the lexicon
  authority's DID, the CA's file), which are refused with an error: a server's settings are fixed when
  it starts. A name that wires the server into the network (its address, ports, data folder, the PLC,
  the CA, its secrets, `PDS_INVITE_REQUIRED`, which `invites:` sets) is refused too, with its reason;
  a policy name snowglobe sets, such as a group host's `INVITE_REQUIRED`, `RATE_LIMITS` and
  `SIGNUP_PDS`, can be changed. An atgrp host's `DID_WEB_SCHEME` and `DID_WEB_HOSTS` are refused too:
  did:web is read over https through nginx. A value is a string, so quote one YAML would read as a
  number (`1.0`, `0x1F`, `007`). The lists are in
  [Settings for a PDS or a group host](docs/snowglobe.md#settings-for-a-pds-or-a-group-host). A file
  that had no `env:` renders as before.
- **A string that YAML 1.2 reads as an octal number (`0o17`) is written to the compose file in quotes.**
  The compose file is written as YAML 1.1, which leaves it bare, and compose then read it back as 15.
  This only matters for an `env:` value of that form.
- **snowglobe's own requests to a snowglobe's names skip any proxy in the environment.** Under Node's
  `NODE_USE_ENV_PROXY=1`, a request that snowglobe points at the snowglobe's loopback address went
  to `HTTPS_PROXY` instead, which can't reach it (seen in a sandboxed box, where the certs test
  "reaches a globe name…" failed). A globe on the cluster (`SG_PUBLIC=1`) still goes through it.

## v0.8.0 (2026-11-29)

- **A second kind of group host, `kind: atgrp`: [group-host](https://github.com/bluesky-social/group-host),
  the Atmosphere Groups host.** It runs as its release does, the host and its console from one image,
  at `https://<name>.<domain>`, with its groups' handles under that name. Its released image trusts
  only the public certificate authorities and refuses private addresses over https, so it can sign
  nobody in on a snowglobe: `up` builds its 0.6.1 release with `stack/group-host/private-network.patch`,
  which adds two settings for that, off unless set, unless the file names `build:` or `image:`. The
  images workflow publishes that image with the relay's, and `up` pulls it where the registry has one
  built from the same files. Where it has none, the first `up` compiles it, which takes a few
  minutes and needs GitHub, crates.io and knotless.dev; the release's image is amd64 only, so on an
  arm64 machine that build runs under emulation and is much slower. The host runs in a DNS container
  of its own, `grouphost-<name>-dns`, as Slingshot does. Its members' spaces want a PDS on
  `spaces-alpha-20261124`, and the spec's `org.atgrp` lexicons in `lexicons.publish`. Another app's
  permission set is read from public DNS, so one published only on a snowglobe is not found. Beside
  an atgrp group host `gh`, another can no longer be named `gh-console` or `gh-dns`.

- **`kind: opensocial` is deprecated in favour of `kind: atgrp`.** It still works unchanged, prints
  nothing about it, and will be removed in a later release. The two are different hosts for
  different specs, so no group carries over: a host switched to `atgrp` starts empty, in a volume of
  its own, `atgrp-<name>-data`. The old host's volume, `<project>_grouphost-<name>-data`, stays until
  you remove it with `docker volume rm`; `snowglobe down -v` no longer reaches it.

- **A short name for the spaces alpha of 2026-11-24: `image: spaces-alpha-20261124`.** It is
  atproto's `1f510f8e` (the revision its image's label names), built the same minute as
  `@atproto/space` 0.0.0-spaces-alpha-20261124235736, pinned by digest: spaces named `at:space/…`,
  `authorizeSpaceSync`, and signed space requests.
  `spaces-alpha` stays the alpha of 2026-10-01, so a file that names it runs what it ran before.

- **The relay crawls every group host too.** `relay-init` added only the PDSes, so a group's writes
  at its group host never reached the relay, Jetstream or anything indexing from them, and an app
  that lists groups from Jetstream never saw one. Group hosts serve `subscribeRepos` like a PDS; a
  one-shot of their own, `relay-init-grouphosts`, has the relay and the collection directory crawl
  each once it is healthy, and `up` restarts the relay when a group host started after it, as it
  does for a PDS. `relay-init` still crawls the PDSes without waiting for any group host, and a
  group host's crawl that the relay refuses is only logged. Every group is an account of its host,
  and the relay lets a host have 100 accounts unless told more, marking the rest `host-throttled`,
  so an app that reads account status from the relay did not find a group made after the 100th.
  Once the relay takes a group host's crawl, `relay-init-grouphosts` raises that host's account
  limit to 100,000; a refusal there is only logged. A PDS keeps the relay's default.

## v0.7.0 (2026-11-08)

- **`up` fails when the snowglobe's own name does not reach it.** Last, it looks the domain up the way
  an app on the machine does and connects there, and exits 1 unless the snowglobe itself answers,
  with its own certificate. The snowglobe is left running. Before, `up` reached every service at the
  snowglobe's address directly and exited 0 on a snowglobe no app could reach by name: with the name
  router off, an address kept in the `bind` file of a snowglobe long gone put a new one on
  `127.0.0.3`, and an app's first request was refused at `127.0.0.1`. The message says what it found
  and what to do; for a snowglobe put on another address, which `bind` files to remove before the
  next `up`. With no router, another of your snowglobes on `127.0.0.1` only gets a warning, since two
  side by side are meant to run that way. A machine whose
  resolver drops answers that point at `127.0.0.1` (DNS rebinding protection) now fails here, where
  before the app failed later.

## v0.6.0 (2026-11-02)

- **`services.cdn: true` runs an image service at `cdn.<domain>`**, in the shape of Bluesky's image
  CDN (`/img/<preset>/plain/<did>/<cid>@<format>`). An app that shows account images, such as an
  avatar or an event's picture, through that CDN shows nothing on a snowglobe, because the CDN cannot
  reach its PDSes; pointed at `${services.cdn.url}`, it shows them. Off by default. It is the image
  service a hosted snowglobe already runs, now in `stack/cdn/`. `cdn` is now a reserved name, so a
  PDS or group host can no longer be called `cdn`.
- **The relay's name answers `com.atproto.sync.listReposByCollection`.** It was a 404, so an app's
  bulk backfill (contrail's, for one) found no accounts on a snowglobe. When the relay runs, a
  snowglobe now also runs `collectiondir`, indigo's directory of which accounts hold records in
  which collection, and nginx sends that one path on `relay.<domain>` to it. It is built from the
  relay's indigo commit with two small patches to its crawl (private addresses, and a rate limit it
  never read). It follows the relay's firehose, and `relay-init` has it crawl each PDS, so accounts
  that wrote before it started are listed too. Its admin token is a new secret,
  `SG_COLLECTIONDIR_ADMIN_TOKEN`, which `up` makes like the others. The first `up` after upgrading
  builds its image, unless one is published for the release. `collectiondir` is now a reserved
  name, so a PDS or group host can no longer be called `collectiondir`.

## v0.5.0 (2026-10-31)

- **Breaking: each local snowglobe has a domain of its own, `<globe>.local.snowglobe.at`.** A file
  with no `domain:` line was on `local.snowglobe.at`, which every snowglobe on the machine shared; it
  is now on its own, `snowglobe.local.snowglobe.at` for the default file. Every name moves with it:
  `main.local.snowglobe.at` becomes `main.snowglobe.local.snowglobe.at`, and `alice.local.snowglobe.at`
  becomes `alice.snowglobe.local.snowglobe.at`. A snowglobe made before keeps accounts whose handles
  and DID documents name the old domain, and there is no migration: run `snowglobe down -v` (it drops
  every account) and `snowglobe up` again. A file can keep the shared domain with
  `domain: local.snowglobe.at`. Your CA stays, since it already vouches for every name under
  `local.snowglobe.at`; `up` reissues each snowglobe's leaf for its new names. The examples,
  `docs/examples/atmo.yml` and `statusphere.yml`, drop their `domain:` line and show the new default.
- **Breaking: `127.0.0.1:443` is the name router's.** Public DNS sends every name under
  `local.snowglobe.at` to `127.0.0.1`. There `up` now starts one name router for the machine, a
  container named `snowglobe-router`, which passes each connection to the snowglobe whose domain the
  name is under. So every snowglobe on the machine answers by name at once, and a handle made while an
  app runs resolves at once. A snowglobe now publishes its ports on an address of its own from
  `127.0.0.2` on. One still running on `127.0.0.1` from before (or started with `SG_BIND=127.0.0.1`)
  holds the router's address, so the router does not start while it runs: `snowglobe down` it and
  `up` it again to move it. `down` takes the router away with the last snowglobe, and `snowglobe ls`
  ends with what it routes. Two snowglobes cannot be up at one domain; `up` refuses the second. The
  router runs on Linux with Docker Engine, WSL 2 included; Docker Desktop is not tested. Elsewhere, or
  with `SG_ROUTER=off`, there is no router: a new snowglobe takes the first free address from
  `127.0.0.1` as before, and only the one on `127.0.0.1` is reached by name (`SG_BIND=127.0.0.1` puts
  one there).
- **Breaking: `snowglobe run` no longer maps names, or sends `plc.directory` to the snowglobe.** It
  hands the command the app's settings and the CA, and needs no bubblewrap. The names resolve for every
  program through public DNS and the router, so `HTTPS_RUN_EXTRA_NAMES` and the hosts file `run`
  wrote are gone. `plc.directory` is the real directory everywhere. An app takes the snowglobe's PLC as
  a setting (`${services.plc.url}`, which `snowglobe env` prints and `run` hands over), as it must on a
  hosted snowglobe. An app that relied on `run` for `plc.directory` now looks its accounts up in the
  real directory, which does not know them, and cannot sign in until it is given that setting. The
  network page no longer says the PLC is `plc.directory` under `run`, and `scripts/https-probe.mjs`
  tells atcute the snowglobe's PLC.
- **A browser on another computer needs one forwarded port, 443.** It reaches the name router on the
  machine that runs Docker, and through it every snowglobe there, by name. The docs no longer walk
  through the proxy and its PAC file or Chrome's launch flags. The proxy still runs on `SG_PROXY_PORT`.
- **Signing in through PDSls works.** PDSls's Add account failed with "Unable to obtain client
  metadata ... Connection refused": inside a PDS only names under `app.<domain>` led to nginx, so
  `pdsls.<domain>` led to `127.0.0.1`, the PDS's own container. Each PDS now sends every name under
  the domain to nginx, as a group host already did. You can now sign in to PDSls, or make a new
  account in the browser: type the PDS's address, such as `https://main.snowglobe.local.snowglobe.at`, in
  place of a handle, and choose Create a new account. `up` picks up the change.
- **The network page shows Mail as up.** MailDev 3.0.0, the image `latest` pointed at from
  2026-09-23, moved its health check to `/api/healthz`, so the page's check got a 404 and showed
  Mail down, though mail was caught as before. The page asks the new path, and MailDev is pinned to
  3.0.0 so a new release can't move it again unnoticed.
- **`up` restarts nginx when the network page or its config changed.** nginx mounts them one file
  at a time and keeps the copy it started with, so after an upgrade a running snowglobe kept the
  old page and the old health checks until nginx restarted. `up` already did this for nginx's
  template; it now covers `stack/page/snowglobe.conf` and `stack/page/index.html` too, so the
  first `up` after this upgrade restarts nginx once.

## v0.4.0 (2026-10-30)

- **A new install makes its CA.** Installed where npm resolves the dependencies afresh, as in CI
  or on a new machine, 0.3.0 stopped at the first `up` with "Cannot get schema for 'ECParameters'
  target". It pinned two certificate libraries that `@peculiar/x509` also uses, and once newer
  ones came out, npm installed a second copy of each for x509. They now take x509's range, so npm
  installs one copy. A machine that already had its CA was not affected. If you worked around it
  with npm `overrides` for `@peculiar/asn1-schema` and `@peculiar/asn1-x509`, remove them.
- **Jetstream is v2, so apps on `@bsky/jetstream` can read it.** The snowglobe ran an older Jetstream
  build (`sha-05c89f0`) that served only `/subscribe`. A v2 client, such as contrail 0.27,
  subscribes at `/xrpc/network.bsky.jetstream.subscribeEvents` and got a 404. Jetstream is now
  v0.4.6, which serves both, so Slingshot, PDSls and the network page keep reading `/subscribe`.
  Its image is built from `stack/jetstream/Dockerfile`: the pinned Jetstream, plus busybox for the
  health check, since the image has no shell. To move to another Jetstream, change the `FROM` line
  there, and `up` builds it. Its data is in `/data/v2` on the same volume, so a snowglobe made
  before starts Jetstream with an empty archive.
- **Breaking: a file with `relay: false` and Jetstream on now fails `check` and `up`.** At start,
  Jetstream v2 asks the relay for the network's hosts, which a PDS refuses (HTTP 401), so the
  relay runs whenever Jetstream does, with one PDS too: `relay: auto`, the default, now turns it
  on for Jetstream. To upgrade, remove `relay: false`, or set `jetstream: false` and
  `slingshot: false` (Slingshot reads Jetstream). With Jetstream off, one PDS still runs no relay,
  and Tap reads that PDS.
- **`up` restarts the relay when a PDS or nginx started after it.** A relay that was running when
  a PDS went away redials it, and after ten quick failures it waits 30 s between dials. Pass 2 of
  every first `up` recreates the PDSes, so a record written right after `up` could reach Jetstream
  or Tap half a minute late, or not for minutes. `up` restarted the relay only when a rerun added
  a PDS. Now it restarts it whenever a PDS, or nginx in front of them, started after the relay
  did: once on a first `up`, which takes a few seconds longer, and on a rerun after a PDS
  restarted. With the relay on for Jetstream, this now happened with one PDS too.
- **Jetstream has only what is written after its first start.** It starts with an empty archive,
  its backfill of the PDSes fails (below), and it follows the relay from that moment. A record
  written before then never comes through Jetstream, not even in a replay from the start. That
  includes every record in a snowglobe made before this version. The records are still on the
  PDS, so an app that needs them reads them there, for example with a backfill.
- **A new snowglobe's first `up` takes a minute or two longer.** `up` now waits until Jetstream
  serves: about 75 seconds with one PDS and 95 with three, in our runs. Jetstream's first start
  tries to backfill each PDS directly, and its HTTP client refuses private addresses, which is
  where every PDS is in Docker; v0.4.6 has no setting to allow them. It retries, gives up, and
  then follows the relay. When the relay has not yet heard from a PDS, Jetstream skips the
  backfill and is ready sooner.

## v0.3.0 (2026-10-24)

- **What snowglobe writes and says names the installed command.** The headers of the files it
  renders, its errors and the 404 for an unregistered app said `bin/snowglobe.mjs`, a path that
  works only in a checkout of snowglobe; they now say `snowglobe up`, `snowglobe render` and
  `snowglobe app`. The default file says `snowglobe up` too, and links its docs on GitHub, since
  the package ships no `docs/`.
- **The network page names only what the globe runs.** Its first line said "relay and Jetstream" on
  every globe, though one PDS runs no relay; it now lists the services that run. With
  `services.jetstream: false` the Activity panel says the network has no Jetstream, instead of
  reconnecting to one forever.
- **A first `up` with one PDS and no relay no longer fails on a slow machine.** The default file is
  one. `up` recreates the PDSes once the lexicon authority exists, and Jetstream, which reads the PDS
  itself when there is no relay, could still be restarting when compose checked it ("jetstream is
  unhealthy"). It is now stopped first and started again once the PDS is healthy. CI runs the
  [Statusphere example](docs/examples/statusphere.md)'s whole flow, which found it.
- **A second snowglobe on the same machine starts with no settings.** Every port a snowglobe publishes
  (nginx, the proxy, the PLC, Jetstream, MailDev) is on its own loopback address now, not always
  `127.0.0.1`, so two snowglobes no longer fight over MailDev's port. The first `up` picks the address
  (`127.0.0.1` if nothing answers there, else the next `127.0.0.N`) and keeps it in the `bind` file in the
  snowglobe's state folder. `SG_BIND` still sets it by hand. A snowglobe that is running from before keeps `127.0.0.1`.
  `snowglobe env` reports MailDev's page at the snowglobe's own address.
- **Tap can send an app its events.** `services.tap` takes a map: `webhook` (a URL; it may hold
  `${apps.<name>.url}`), `signal_collection` and `collection_filters`. An app reads Tap at
  `${services.tap.url}` (`http://<the snowglobe's address>:2480`; `SG_TAP_PORT` changes the port), which is now published on the snowglobe's own address.
  Tap runs in a DNS container's network (`tap-dns`) so it reaches the app's https name and checks
  handles; run `snowglobe up` again to recreate it. The Tap image is pinned by digest, not `latest`. `tap: true` still works and sets none of it.
- **`snowglobe ls` lists your snowglobes, and `up` and `down` can name one.** `ls` shows each
  snowglobe's name, domain, whether it is running, and the file that owns it. `up` and `down` take a
  file (`-f <file>`, or the path as before) or a snowglobe's name from `ls`, from any folder, so one
  checkout can bring up and take down any snowglobe you run. `down <name>` also works when the
  file is gone. `up <name>` stops, before starting anything, if the file's `globe:` line has been
  renamed since, and says what it is called now.
- **`up` pulls Slingshot, PDSls and the relay instead of building them.** A first `up` built them
  from source, about four minutes on one machine (Slingshot 137 s, the relay 78 s, PDSls 27 s).
  They are published on each release tag to `ghcr.io/openmeet-team`, and `up` uses one only when
  its label matches the files in your checkout, so an edited `stack/` folder or another
  `SG_SLINGSHOT_COMMIT` is still built. `SG_PREBUILT=0` turns the pull off; `SG_IMAGE_REGISTRY`
  moves it ([Configuration](docs/configuration.md)).
- **The network page says its activity feed covers the last 24 hours.** It asked Jetstream for a week,
  but Jetstream keeps a day of events (`JETSTREAM_EVENT_TTL`, 24 hours by default), so older writes
  were never listed. The page now asks for a day and says so.
- **The compose files and the folders they build from are under `stack/`.** `docker-compose*.yml`,
  `pdsls/`, `relay/`, `slingshot/`, `https/`, `page/` and the init script moved there; they are
  the pieces `snowglobe up` renders, not files to run. Nothing in your state folder changes.
- **Each snowglobe has its own random secrets.** There are no defaults any more for the PDSes'
  admin password, JWT secret and PLC rotation key, the relay's admin password, or the PLC
  database's password. The first `up` makes them and keeps them in `secrets.env` (mode 600) in the
  snowglobe's state folder, and `account` and `invite` read the admin password from there. A
  setting of the same name (`SG_PDS_ADMIN_PASSWORD`, `SG_PDS_JWT_SECRET`, `SG_PLC_ROTATION_KEY`,
  `SG_RELAY_ADMIN_PASSWORD`, `SG_DB_PASSWORD`) is used instead. A snowglobe that already has
  data keeps the old fixed values of the last four, since its database and its DIDs were made with
  them, and `up` says so; `snowglobe down -v` and `up` start it over with random ones (`down -v`
  drops the fixed values from `secrets.env` once Docker has removed the volumes; if it fails, they
  stay). If Docker cannot say whether the snowglobe has data, `up` stops and asks you to start
  Docker and run it again, rather than choose the secrets blind. A snowglobe
  whose admin password is already in `admin.env` (from the release before this one) keeps it:
  `account` and `invite` read it from there, and `up` leaves it. `.env.example` now shows
  `local.snowglobe.at`, the default domain, not `devnet.test`.
- **The default snowglobe is one PDS now.** `snowglobe.default.yml` runs one current PDS, `main`,
  with the PLC, Jetstream, Slingshot, PDSls and the accounts `alice` and `bob`, and holds commented
  examples for adding more. The old default (the permissioned-spaces alpha, a current release and an
  older one, with a relay and a lexicon authority) is `docs/examples/atmo.yml`. To keep it, copy that file to
  `snowglobe.yml`. A snowglobe that was brought up from the old default keeps its own `snowglobe.yml`
  or `--default` choice: bring it up from `docs/examples/atmo.yml`, not the new default, or it starts over under
  new PDS names (unchecked: how an existing one reacts to the new file).
- **The docs moved.** The README is short now, and the guides are under `docs/`, starting with
  [The snowglobe](docs/snowglobe.md). The quick stack (`npm run up`) is gone; the [v0.2.0 tag](https://github.com/OpenMeet-Team/snowglobe/tree/v0.2.0) has it.
- **A snowglobe keeps its state in your own account, not in the checkout.** It is in
  `~/.local/share/snowglobe/<name>/` (under `XDG_DATA_HOME` if you set it, `%LOCALAPPDATA%\snowglobe`
  on Windows), where `<name>` is the `globe:` line of its `snowglobe.yml`, and the Docker Compose
  project has that name too unless `SG_PROJECT` is set. There is one CA per user, in `ca/` beside the
  snowglobes' folders. A command finds the `snowglobe.yml` in the folder you are in or the nearest
  one above; `up` with none refuses, and `up --default` runs the default file, whose name is
  `snowglobe` (it was `devnet` for a while; see the rename below). Nothing is moved for you. A checkout that still holds a snowglobe in its `data/` makes
  `up` stop, change nothing, and print the commands that move the files; to keep the running
  containers and volumes, run `up` again with `SG_PROJECT` set to the old project's name, as it
  prints. Either way you trust a new CA once, with `snowglobe trust`.
- **Apps are at `<app>.app.<domain>`, not `<app>.devnet.internal`.** Public DNS already answers
  those names, and the CA no longer vouches for `devnet.internal`. To move an app, in this order:
  run `snowglobe up`, which redoes the routes and the certificate and recreates nginx; then change
  the app's `OAUTH_PUBLIC_URL`, its OAuth client ids and its allowed hosts (for vite,
  `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`) to `<app>.app.<domain>`; then restart anything running
  under `snowglobe run`, which reads its names when it starts. `app` is now a reserved name: `up`
  refuses a saved route whose handle ending is `app`. The browser proxy's PAC follows by itself;
  Chrome launch flags drop the `MAP *.devnet.internal` rule.
- **An app's settings come from `snowglobe env`, and `data/devnet.env` is gone.** `up` no longer
  writes it, and removes an old one. Map the addresses an app needs under the app in `snowglobe.yml`
  (`env:`), then `eval "$(snowglobe env)"`, `snowglobe env --dotenv > .env.local`, or
  `snowglobe run`. Anything that sourced `devnet.env` reads these instead
  ([An app's settings](docs/your-app.md#snowglobe-env-know-where-things-are)). Account names in the file
  must now be unique.
- **The default snowglobe is named `snowglobe`, not `devnet`, and its Docker names follow.** The
  state folder is `~/.local/share/snowglobe/snowglobe`, the Docker network is `snowglobe`, the images
  are `snowglobe-dns`, `-proxy`, `-pdsls`, `-relay` and `-slingshot`. Your CA is kept. If you made the default snowglobe under the old name, `up --default` stops
  and changes nothing; it prints the commands. To keep its accounts, move the folder and keep the old
  compose project: `mv ~/.local/share/snowglobe/devnet ~/.local/share/snowglobe/snowglobe`, then
  `SG_PROJECT=devnet snowglobe up --default`. To drop it, `down -v` it and delete the folder.
  Either way the old Docker network `devnet_atproto-devnet` is left behind: remove it with
  `docker network rm devnet_atproto-devnet` once nothing uses it.
- **The network page's facts are at `/snowglobe.json`, not `/globe.json`.** `up` writes
  `https/nginx/snowglobe.json` and the page reads it. Anything that fetched `globe.json` from a
  snowglobe uses the new name after its next `up`.
- **`snowglobe trust` puts your CA in the system and browser trust stores.** `--dry-run` shows what it
  would do, `--remove` undoes it. macOS and native Windows are untried.
- **Tap is off by default.** Nothing in the default snowglobe attaches to it. Turn it on with
  `services: { tap: true }`.
- **A globe made before 2026-10-20 failed on its next `up`.** Snowglobe builds the `slingshot-dns`,
  `proxy` and `pdsls` images itself, and Docker keeps an old copy when their source changes. With
  the old copies, `up` stops with `cannot join network namespace` while `slingshot-dns` restarts.
  Fixed since: each of those images is tagged by a hash of its Dockerfile and the files it copies, so
  a change rebuilds it, and a failed compose step in `up` says how to clear a stale image. To rebuild
  by hand, after an `up` has rendered the snowglobe:
  `docker compose -p <project> --project-directory . -f <state>/globe/compose.yml build slingshot-dns proxy pdsls`.
- **The repo is `OpenMeet-Team/snowglobe`, and every setting is `SG_*`.** It was
  `OpenMeet-Team/atproto-devnet` until 2026-10-20; GitHub sends the old address here. Projects that
  use it still look for it beside them at `../atproto-devnet`, so clone it under that name. The
  settings that were `DEVNET_*` and `SNOWGLOBE_*` are `SG_*` with the same ending (`DEVNET_BIND` is
  `SG_BIND`, `SNOWGLOBE_FILE` is `SG_FILE`). The old names still work for now, from the environment
  or `.env`: `bin/snowglobe.mjs` warns once and reads them as the new ones, and the plain stack's
  compose files and scripts fall back to them. Files written before (`data/devnet.env`,
  `data/accounts.env`, the rendered globe) are read either way.
- **The https devnet's default domain is `local.snowglobe.at`, not `devnet.test`.** A PDS refuses
  an OAuth client under `.test`, so at `devnet.test` nobody could sign in through a group host or
  PDSls. A globe run from the default file, or from a `snowglobe.yml` that names no domain, moves on
  its next `up`, which stops at the certificates: the CA was made for `devnet.test` and can't vouch
  for the new names. To keep the old name and its accounts, add `domain: devnet.test` to its
  `snowglobe.yml`. To move, run `bin/snowglobe.mjs down -v` (it drops every account), delete
  `data/https/ca.*`, run `up`, and trust the new `ca.crt`. The browser proxy's PAC follows the domain
  by itself; Chrome launch flags have to name the new one. The plain http stack keeps `devnet.test`.
- **The https devnet is rendered from a `snowglobe.yml` now, and a running one starts over.**
  `snowglobe up` writes `data/globe/` with `bin/snowglobe.mjs render` (from `SG_FILE`, else
  `snowglobe.default.yml`: the same alpha, regular and prod) and runs that one compose file;
  `docker-compose.https.yml` is gone. Each PDS is its own service on the compose network, named
  `pds-<name>`, so the alpha is `pds-alpha`, not `pds`, and its data volume is `pds-alpha-data`, not
  `pds-data` (`pds-regular-data` and `pds-prod-data` keep their names). On a devnet brought up
  before this, the alpha would start on a new, empty volume while the PLC still holds its accounts'
  DIDs, and the old `pds` container would be left running beside it. So take such a devnet down with
  the previous checkout first, `-v` included, and the next `snowglobe up` starts it fresh. The plain
  http stacks are unchanged.
- **The `scripts/https-*` tools are gone: use `bin/snowglobe.mjs up`, `down` and `run`.** To keep
  the old layout, check out tag `v0.2.0`, the last version that has them. `https-up.sh` is `up`
  (the file can also be its argument, and `up` now seeds the file's `accounts`, `lexicons.publish`
  and `apps`), `https-down.sh` is `down`, which takes
  `-v` and nothing else, and `https-run` is `run`. `run` now maps every name the rendered globe
  answers to, each PDS in the file included, not a fixed three, to `SG_BIND`. `data/devnet.env`
  takes the Jetstream, maildev and proxy ports from `.env` too, as compose does.
- **snowglobe is `bin/snowglobe.mjs` now.** Its code moved from `scripts/` to `lib/`, one file per
  command under `lib/commands/`. `scripts/snowglobe` still runs it, so a script that calls the old
  path keeps working.

## v0.2.0 (2026-10-20)

- **The PDS no longer forwards to Bluesky's AppView.** `app.bsky.*` reads and any method the PDS
  doesn't implement now go to `https://appview.invalid` and fail with `502 UpstreamFailure`.
  Bluesky's AppView never indexed devnet accounts, so for those accounts nothing useful is lost.
- **DID resolution works again on current `pds:0.4` pulls.** Since `@atproto/pds` 0.5.34, the PDS
  refuses to resolve DIDs through an `http://` PLC unless SSRF protection is off, and the floating
  `pds:0.4` tag now pulls 0.5.36. Without the fix, `describeRepo`, OAuth and anything else that
  resolves a new DID fails with `Forbidden protocol "http:"`. The PDS now sets
  `PDS_DISABLE_SSRF_PROTECTION=true`, so it can also fetch private addresses, such as an OAuth client's
  metadata on your machine. The default stack still uses http. The
  [https devnet](docs/snowglobe.md) keeps SSRF protection off too, for another reason: every address
  a PDS fetches from there (nginx, the PLC, your machine) is a private one, and the protected fetch
  refuses private addresses.
- **init reseeds when `data/` is stale.** `data/` outlives `npm run down`. init used to skip seeding
  whenever `data/accounts.json` existed, leaving credentials for accounts that were gone. It now
  checks that the first recorded account exists on the running PDS and reseeds if it doesn't, so
  `data/accounts.env` gets new DIDs and a new invite code.
- **The PDS runs as root.** Release images already did. This lets `SG_PDS_IMAGE` take monorepo
  images, which default to `node`.
- **The https devnet's nginx config is a template now: rerun `bin/snowglobe.mjs up` after pulling.**
  `https/nginx.conf` became `https/nginx.conf.template`, which the nginx image fills in with
  `SG_DOMAIN` when it starts. An nginx container made before the pull still mounts the old file,
  and once the file is gone that container cannot start again (Docker leaves an empty directory in
  its place). `snowglobe up` recreates it on the new mount. Checking out an older version needs the
  same rerun, the other way round. An overlay that mounts its own config over
  `/etc/nginx/conf.d/default.conf` should mount it at `/etc/nginx/templates/default.conf.template`
  instead, and one that replaces nginx's command must keep the image's entrypoint, which writes the
  template out.

## v0.1.0 (2026-02-12)

The first release.

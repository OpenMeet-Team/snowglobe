# The Atmosphere Groups group host (github.com/bluesky-social/group-host): a release's image, with its
# two programs rebuilt from the release's commit with private-network.patch.
#
# The released host trusts only the public certificate authorities built into it, and fetches what
# an account or an app names (a person's sign-in, client metadata, a handle's or a did:web's own host,
# the PDS a DID document names) from public addresses alone while its public URL is https. On a snowglobe every name is nginx's, a private address, with a
# certificate from your own CA, so the released image can sign nobody in, read no member's PDS and
# resolve no handle. The patch adds two settings, both off unless set: EXTRA_CA_CERTS, a PEM file of
# certificate authorities it trusts beside the public ones, and PRIVATE_ADDRESSES=on, which lets it
# fetch from private addresses over https as it already does over http. Nothing else changes.
#
# The release's image supplies everything else (the console, tini, the user it runs as), as the
# relay's does in relay/Dockerfile. The build needs no apt: only GitHub, crates.io and the atproto
# crate's own registry at knotless.dev (the group host's .cargo/config.toml).

# The release's commit (0.15.0). The image below is that release's, pinned by digest, as a tag can
# move; its org.opencontainers.image.revision label is this commit.
ARG GROUP_HOST_COMMIT=538c4f5cf3e0977852679e29f6ca2b3e53e52b13

# The release's image is published for linux/amd64 alone, so both stages are held to it: on an arm64
# machine the programs would otherwise be built for arm64 and copied into an amd64 image. There the
# build runs under emulation, which is slow; up pulls the published image where it can.
# The toolchain the release's own image is built with.
FROM --platform=linux/amd64 rust:1.100-bookworm AS build
ARG GROUP_HOST_COMMIT
WORKDIR /src
RUN git init -q \
 && git remote add origin https://github.com/bluesky-social/group-host.git \
 && git fetch -q --depth 1 origin "${GROUP_HOST_COMMIT}" \
 && git checkout -q FETCH_HEAD
COPY private-network.patch /tmp/
RUN git apply /tmp/private-network.patch
# The commit the host names in its health (the patch is not in it). target/ and the registry are
# removed in the same step, so the build cache keeps the two programs, not the gigabytes that
# made them.
ENV GROUP_HOST_COMMIT=${GROUP_HOST_COMMIT}
RUN cargo build --profile deploy --locked -p group-host --bin group-host -p atgrp --bin atgrp \
 && cp target/deploy/group-host target/deploy/atgrp / \
 && rm -rf target /usr/local/cargo/registry

FROM --platform=linux/amd64 ghcr.io/bluesky-social/group-host:0.15.0@sha256:1478298fcb0614a7a98805a3eb3b9a4e3aa1c42bf127dcef65b2d0c11c24cd11
COPY --from=build /group-host /atgrp /usr/local/bin/

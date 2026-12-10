ARG NODE_RUNTIME_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
FROM ${NODE_RUNTIME_IMAGE} AS build
ARG TARGETARCH
ARG OPENCODE_VERSION=1.18.18
WORKDIR /plugin
RUN --mount=type=cache,target=/root/.npm \
    case "$TARGETARCH" in \
      amd64) platform_package=opencode-linux-x64 ;; \
      arm64) platform_package=opencode-linux-arm64 ;; \
      *) echo "Unsupported target architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac \
    && npm install --prefix /build-tools --no-audit --no-fund bun@1.3.6 "${platform_package}@${OPENCODE_VERSION}" \
    && install -m 755 "/build-tools/node_modules/${platform_package}/bin/opencode" /usr/local/bin/opencode
RUN --mount=type=cache,target=/root/.npm \
    npm install --prefix /opencode-config-deps --save-exact --ignore-scripts --no-audit --no-fund "@opencode-ai/plugin@${OPENCODE_VERSION}"
ENV PATH=/build-tools/node_modules/.bin:$PATH
COPY package.json bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --ignore-scripts
COPY src src
COPY scripts scripts
RUN bun run build

# Bundled JavaScript still resolves the parser WASM files at runtime.
RUN mkdir -p /runtime/node_modules/@repomix/tree-sitter-wasms/out /runtime/node_modules/web-tree-sitter \
    && cp node_modules/@repomix/tree-sitter-wasms/out/tree-sitter-c.wasm node_modules/@repomix/tree-sitter-wasms/out/tree-sitter-cpp.wasm /runtime/node_modules/@repomix/tree-sitter-wasms/out/ \
    && cp node_modules/web-tree-sitter/package.json node_modules/web-tree-sitter/web-tree-sitter.wasm /runtime/node_modules/web-tree-sitter/

FROM ${NODE_RUNTIME_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /plugin
COPY --from=build /usr/local/bin/opencode /usr/local/bin/opencode
COPY --from=build /plugin/dist ./dist
COPY --from=build /runtime/node_modules ./node_modules
COPY --from=build /opencode-config-deps /opt/opencode-config-deps
COPY package.json ./
COPY skills skills
COPY templates templates
COPY standards standards
COPY --chmod=755 requirements-manager/docker/opencode-entrypoint.sh /usr/local/bin/opencode-entrypoint
COPY requirements-manager/docker/opencode-healthcheck.mjs /usr/local/bin/opencode-healthcheck.mjs
RUN node --input-type=module -e 'await import("./dist/index.js"); for (const name of ["web-tree-sitter/web-tree-sitter.wasm", "@repomix/tree-sitter-wasms/out/tree-sitter-c.wasm", "@repomix/tree-sitter-wasms/out/tree-sitter-cpp.wasm"]) await import("node:fs/promises").then(fs => fs.access(new URL(import.meta.resolve(name))))'
WORKDIR /data/projects
ENTRYPOINT ["/usr/local/bin/opencode-entrypoint"]

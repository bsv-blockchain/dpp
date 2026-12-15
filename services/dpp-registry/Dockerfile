# Build from the DPP repository root with -f services/dpp-registry/Dockerfile.
# The private application's lockfile pins its published dependencies.
FROM node:22.23.4-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS base
RUN test "$(node --version)" = "v22.23.4"
WORKDIR /repo/services/dpp-registry
COPY services/dpp-registry/package.json services/dpp-registry/package-lock.json ./

FROM base AS build
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY services/dpp-registry/tsconfig*.json ./
COPY services/dpp-registry/src/ src/
RUN npm run build
# Only the public issuer and passport are needed to initialise the example grant.
COPY fixtures/attestation-anchor-v1.json /tmp/example.json
RUN node -e "const { issuer, passportId } = require('/tmp/example.json').claim; process.stdout.write(JSON.stringify({claim: { issuer, passportId }}))" > /tmp/grant.json

FROM base AS dependencies
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM base AS runtime
ENV NODE_ENV=production REGISTRY_HOST=0.0.0.0
COPY --from=dependencies /repo/services/dpp-registry/node_modules node_modules/
COPY --from=build /repo/services/dpp-registry/dist dist/
COPY --from=build /tmp/grant.json /repo/fixtures/attestation-anchor-v1.json
COPY contracts/evidence-package.schema.json contracts/verification-report.schema.json /repo/contracts/
COPY LICENSE NOTICE PATENTS /repo/
ARG SOURCE_REVISION=unknown
LABEL org.opencontainers.image.title="dpp-registry" \
      org.opencontainers.image.description="Developer preview. DPP Registry stores signed lifecycle claims and exports evidence for offline verification. It is released independently of DPP Index and DPP Validator." \
      org.opencontainers.image.source="https://github.com/bsv-blockchain/dpp" \
      org.opencontainers.image.revision="${SOURCE_REVISION}" \
      org.opencontainers.image.licenses="Apache-2.0"
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+ (process.env.REGISTRY_PORT || 4000) +'/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "dist/main.js"]

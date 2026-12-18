# Official node image via AWS's public mirror of Docker Hub's library, which needs no Docker Hub sign-in (2026-12-16).
FROM public.ecr.aws/docker/library/node:22-alpine

WORKDIR /service
COPY container/ ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]

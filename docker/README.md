# Docker Assets

| File | Purpose |
|------|---------|
| `docker-compose.override.yml` | Dev helpers (Adminer profile, direct API port) |
| `.dockerignore` | Shared ignore rules for image builds |
| `../files/nginx/` | Nginx reverse proxy config + Dockerfile |
| `../files/app/Dockerfile` | Production image for api / worker / flower |

## Usage

```bash
# From the repository root
cd files

# Development with optional Adminer
docker compose -f docker-compose.yml -f ../docker/docker-compose.override.yml --profile dev up -d

# Default local stack
docker compose up -d
```

For the existing portfolio stack, see [manual testing](../docs/manual-testing.md#start-or-rebuild) to install just the document parsers during local testing and rebuild only Nginx.

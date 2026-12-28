# Infrastructure

## Kubernetes

All K8s manifests live in `../k8s/`.

```bash
# From the repository root
./deploy.sh dev       # deploy to dev namespace
./deploy.sh prod      # deploy to prod namespace
```

### Directory layout

```
k8s/
├── base/               # shared resources (namespace, configmap, secret, services)
├── overlays/
│   ├── dev/            # 1 replica each, dev image tags
│   └── prod/           # 3 API + 4 worker replicas, prod image tags
```

The deployment script is located at the repository root. The current portfolio demonstration uses Docker Compose. See [manual testing](../docs/manual-testing.md).

## Terraform (future)

Terraform configs for cloud provisioning will live here once added.

## Monitoring

- Prometheus scrapes `api:8000/metrics` and Flower using configured static targets.
- Grafana dashboard assets live in `../files/observability/grafana/`. The Compose provisioning YAML files are empty.
- Jaeger UI at `http://localhost:16686`
- Prefect UI at `http://localhost:4200`

## Key Commands

```bash
# Full stack
cd files && docker compose up -d

# With Nginx (recommended for production-like setup)
cd files && docker compose up -d nginx

# Dev override (Adminer + live-reload)
cd files && docker compose -f docker-compose.yml -f ../docker/docker-compose.override.yml --profile dev up -d

# Production build
docker build -t multiagent-api:latest -f files/app/Dockerfile files/
```

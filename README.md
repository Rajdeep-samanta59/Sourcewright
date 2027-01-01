# MultiAgent Orchestrator

A multi-agent AI research and knowledge assistant built on LangGraph, FastAPI, Celery, Qdrant, PostgreSQL and Docker. The browser exposes the agent workflow, document retrieval, source citations and saved results for a reproducible portfolio demonstration.

---
## Contents

[Walkthrough](#walkthrough) · [Architecture](#architecture) · [Application features](#application-features) · [Historical benchmark results](#historical-benchmark-results) · [Stack](#stack) · [Services](#services) · [Quick start](#quick-start) · [LangGraph DAG](#langgraph-dag) · [API endpoints](#api-endpoints) · [CI/CD pipeline](#cicd-pipeline) · [Kubernetes](#kubernetes) · [Observability](#observability) · [Project structure](#project-structure) · [Deployment scope](#deployment-scope) · [Author](#author)

---

## Walkthrough

### 1. Submit a question

The workspace shows API online and previews the six stages that will handle the request. For this run, the question was “In three short bullets, explain how a task queue helps a web application handle slow jobs.” Knowledge-base retrieval was turned off.

<img width="1440" height="1000" alt="image" src="https://github.com/user-attachments/assets/badd7723-5d3f-40df-806c-f3fb60abf8b7" />

### 2. Watch the agents work

The Planner has finished, and the Researcher is gathering notes. The activity panel already shows the Planner’s first attempt while the remaining stages are waiting.

<img width="1440" height="1000" alt="image" src="https://github.com/user-attachments/assets/a2499ddb-6e85-4264-81a0-10ac64f5e9b0" />

### 3. Read the answer

All six stages finished. The Executor returned three bullets covering background workers, asynchronous completion and retries. The live run panel recorded 14.36 seconds, 3,654 tokens and an estimated cost of $0.00247626.

<img width="1440" height="1000" alt="image" src="https://github.com/user-attachments/assets/8dd65e64-587c-4424-b4d1-441a175c6005" />

### 4. Find the run in history

The same task-queue question appears in the first row of Saved runs, marked Successful. The 14 successful runs in the summary include earlier activity on this local instance.

<img width="1440" height="1000" alt="image" src="https://github.com/user-attachments/assets/9c2d8808-082d-4b8e-8be0-85ae3d40479c" />

### 5. Compare recent runs

Analytics summarizes the ten most recent saved runs. All ten finished successfully, with a mean time of 15.82 seconds. The newest bar is selected and shows 3,654 tokens, matching the live result above.

<img width="1440" height="1000" alt="image" src="https://github.com/user-attachments/assets/9f25f3ae-015e-480d-837a-0a022d9d033e" />

---

## Architecture

```mermaid
flowchart TD
    UI[Workspace and Knowledge Base] --> N[Nginx]
    N --> API[FastAPI]
    API --> P[Planner]
    P --> R[Researcher]
    API --> Q[(Qdrant)]
    Q --> R
    R --> C[Critic]
    R --> CM[Cost Monitor]
    C --> RT{Router}
    CM --> RT
    RT -->|Retry| R
    RT -->|Execute| E[Executor]
    E --> API
    API --> DB[(PostgreSQL history)]
    API --> Redis[(Redis jobs)]
    Redis --> W[Celery workers]
    W --> P
```

FastAPI persists interactive run stages and final outcomes. OpenTelemetry, Jaeger, Prometheus and Grafana provide tracing and metrics. Prefect defines scheduled workflows.

---

## Application features

- Workspace with live agent events, RAG collection selection, Critic threshold and retry settings.
- Knowledge Base with text, URL, PDF, DOCX, TXT and Markdown ingestion, collection management and semantic search.
- Inspectable source citations connected to retrieved passages and PDF pages.
- PostgreSQL history for REST, SSE and WebSocket runs, including completed and interrupted attempts.
- Run analytics with token counts, latency and reported-token cost estimates.
- A fictional RajTech demo collection for comparing RAG-enabled and RAG-disabled answers.

---

## Historical benchmark results

Evaluated on 7 successful runs across diverse ML/AI topics.

| Query | Hallucination Score | Retry Count | Wall Time |
|-------|-------------------|-------------|-----------|
| Explain the transformer architecture | 1 / 10 | 0 | 61.6s* |
| Explain backpropagation | 2 / 10 | 0 | 10.6s |
| Supervised vs unsupervised learning | 1 / 10 | 0 | 9.1s |
| How does the BERT model work? | 6 / 10 | 0 | 7.4s |
| What is a qubit? | 1 / 10 | 0 | 10.3s |
| What is backpropagation? | 2 / 10 | 0 | 58.0s* |
| **Average** | **2.14 / 10** | **0** | **30.3s** |

*High wall times caused by Groq free-tier TPM rate limiting (12k tokens/min). On paid tier latency drops to ~5s.

### Verification

The backend suite mocks model, retrieval and session dependencies. The frontend suite covers streaming, state, analytics and Knowledge Base requests. See [manual testing](docs/manual-testing.md) for live acceptance checks.

---

## Stack

| Layer | Technology |
|-------|-----------|
| Agent framework | LangGraph 1.0 + LangChain 1.0 |
| LLM inference | Groq llama-3.3-70b-versatile |
| API gateway | FastAPI 0.115 + uvicorn |
| Task queue | Celery 5.4 + Redis 7 |
| Vector DB | Qdrant 1.13 |
| Embeddings | sentence-transformers all-MiniLM-L6-v2 |
| Reranking | cross-encoder/ms-marco-MiniLM-L-6-v2 |
| Persistence | PostgreSQL 16 + SQLAlchemy 2 async |
| Migrations | Alembic |
| Scheduling | Prefect 3 |
| Tracing | OpenTelemetry → Jaeger |
| Metrics | Prometheus + Grafana |
| Containers | Docker + Docker Compose |
| Orchestration | Kubernetes + Kustomize + Nginx Ingress |
| CI/CD | GitHub Actions (lint → test → build → deploy) |

---

## Services

| Service | Port | Purpose |
|---------|------|---------|
| FastAPI | 8000 | REST, SSE, WebSocket |
| Nginx | 80 | Browser UI and reverse proxy |
| Flower | 5555 | Celery task monitoring |
| Grafana | 3000 | Metrics dashboards |
| Prometheus | 9090 | Metrics scraping |
| Jaeger | 16686 | Distributed traces |
| Prefect | 4200 | Workflow scheduling |
| Qdrant | 6333 | Vector DB UI |
| Redis | 6379 | Celery broker |
| PostgreSQL | 5432 | Run history |

---

## Quick start

**Prerequisites** — Docker Compose and a configured Groq API key.

From the repository, configure `files/.env` using the root `.env.example` as a template (a symlink to the root `.env` is also supported).

```bash
cd files
docker compose up -d --build
```

Open the [browser application](http://localhost) and [Swagger UI](http://localhost:8000/docs).

For an existing installation, see the [manual testing guide](docs/manual-testing.md#start-or-rebuild) for a faster document-parser update. It also covers [Windows SSH forwarding](docs/manual-testing.md#vm-and-windows-access) and browser-based health checks.

### Portfolio demonstration

1. Open **Knowledge Base**, choose **Load demo data**, and search for RajTech leave policy.
2. Choose the demo question, then run it with RAG enabled and collection `portfolio_demo`.
3. Inspect the Researcher, final answer citations and its saved history record.
4. Repeat the question with RAG disabled and compare the results in Analytics.

See [manual testing](docs/manual-testing.md) for document uploads, failure cases and more checks.

### Example use cases

- Employee policy assistant. Upload HR policies and ask about leave, expenses or onboarding with citations to the uploaded passages.
- Internal documentation assistant. Ingest technical guides, then ask questions about procedures or troubleshooting and inspect the supporting sources.
- Research and QA demonstration. Compare RAG settings and retries on the same question, inspect agent outputs and reopen saved results with timing and token estimates.

### Run tests

```bash
# From files/ after starting Docker Compose
docker compose exec api pip install -r requirements-dev.txt
docker compose exec api python -m pytest tests/ -v --asyncio-mode=auto
node --test frontend/tests/*.test.mjs
```

---

## LangGraph DAG

```
planner → researcher → critic + cost_monitor → [router]
                                      ├── score > 6 AND retries < 2
                                      │        → increment_retry → researcher
                                      └── score ≤ 6 OR retries exhausted
                                               → executor → END
```

The critic assigns a hallucination score 1–10. Scores above the threshold (default 6) trigger a research retry loop — up to 2 retries before forcing execution. The Workspace allows per-run thresholds and retry limits. The Researcher receives the previous critique when it retries.

---

## API endpoints

### Pipeline
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/run` | Sync pipeline, returns full JSON result + `run_id` |
| GET | `/stream?query=` | Persisted SSE run, start event with run ID, per-stage events and final result |
| GET | `/run/options` | Default RAG and retry settings |
| WS | `/ws` | WebSocket, bidirectional |

### Jobs (async)
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/jobs` | Submit background Celery job |
| GET | `/jobs/{id}` | Poll job status |
| GET | `/jobs/{id}/wait` | Long-poll until complete |
| GET | `/worker/health` | Ping Celery worker |

### RAG
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/rag/ingest/text` | Ingest raw text |
| POST | `/rag/ingest/url` | Fetch + ingest URL |
| POST | `/rag/ingest/file` | Multipart PDF, DOCX, TXT or Markdown upload |
| GET | `/rag/search?query=` | Retrieve + rerank chunks |
| GET | `/rag/collections` | List Qdrant collections and counts |
| DELETE | `/rag/collection?name=` | Delete a collection |

### History
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/history` | Paginated run list |
| GET | `/history/{id}` | Single run, final answer, ordered stages, options and sources |
| GET | `/history/stats` | Aggregate stats |

---

## CI/CD pipeline

```
push to main
    │
    ├── ruff lint
    ├── advisory format + mypy checks
    ├── pytest (mocked backend suite, Postgres + Redis service containers)
    ├── docker build + push → ghcr.io (sha + latest tags)
    │
    └── CD: kustomize edit set image → kubectl apply → rollout status
```

Lint and pytest gate image publishing on main. Deployment is defined in the CD workflow, with live cluster deployment planned for a later milestone.

---

## Kubernetes

```bash
# Deploy to local cluster (minikube)
minikube start && minikube addons enable ingress
./deploy.sh dev

# Deploy to production
./deploy.sh prod

# Preview changes without applying
./deploy.sh prod --dry-run
```

HPA configured on API (2→8 pods) and workers (2→10 pods) based on CPU/memory.

---

## Observability

Interactive runs produce:
- **PostgreSQL row** — query, final answer, score, tokens, latency per agent
- **OTEL spans** — full trace in Jaeger with per-agent child spans
- **Prometheus metrics** — `agent_latency_ms`, `hallucination_score`, `pipeline_tokens_total`, `pipeline_retries_total`
- **Grafana dashboard** — dashboard JSON is included under `files/observability/grafana/dashboards/`. The local provisioning YAML files are empty, so configure the Prometheus data source and import the dashboard as needed.

---

## Project structure

```
rajproj1/
├── files/
│   ├── frontend/        # Workspace, Knowledge Base, history and analytics
│   ├── nginx/           # Reverse proxy and static UI
│   ├── app/
│   │   ├── agents/      # Agent nodes
│   │   ├── graph/       # LangGraph state, workflow, routing
│   │   ├── api/         # FastAPI routes, dispatcher, RAG, history and jobs
│   │   ├── worker/      # Celery app, tasks, dead-letter
│   │   ├── rag/         # Document extraction, embedding and retrieval
│   │   ├── db/          # SQLAlchemy models, session, repository
│   │   ├── prefect_flows/ # Scheduled flows and deployments
│   │   ├── observability/ # Tracing and metrics
│   │   └── config/      # Pydantic settings
│   ├── tests/           # pytest suite
│   ├── observability/   # Prometheus configuration and Grafana assets
│   └── docker-compose.yml # 12-service local stack
├── k8s/
│   ├── base/            # All K8s manifests
│   └── overlays/        # dev + prod Kustomize overlays
├── docs/                # UI design and manual acceptance checks
├── deploy.sh            # One-command K8s deploy
└── .github/workflows/   # ci.yml, cd.yml, pr-check.yml
```

---

## Deployment scope

The portfolio workflow targets local Docker Compose. Public hosting is a later milestone, with authentication, protected upload and URL-fetch access, and deployment integration.

---

## Author

**Rajdeep Samanta**


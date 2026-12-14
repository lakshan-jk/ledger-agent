# ledger-agent

[![CI](https://github.com/lakshan-jk/ledger-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/lakshan-jk/ledger-agent/actions/workflows/ci.yml)
&nbsp;![Node](https://img.shields.io/badge/node-%E2%89%A522-5FA04E?logo=node.js&logoColor=white)
&nbsp;![License](https://img.shields.io/badge/license-MIT-blue)
&nbsp;![Vector](https://img.shields.io/badge/vector--db-local%20%7C%20Pinecone-blueviolet)

An AI agent that **owns a real finance workflow** — coding expense transactions to the right
GL account — built to demonstrate the four hard problems of agents that run business workflows:
giving them **context that keeps changing**, **recovering** when a step fails mid-workflow,
**learning from a human's correction**, and **measuring** whether it's actually getting better.

Runs **locally by default** on a small open model (Ollama · `llama3.2` + `nomic-embed-text`) —
no data leaving the machine. Optionally connects to **Pinecone** for cloud-scale ANN vector search
behind the same interface. Each capability has a runnable demo that *shows the behaviour happening.*

<p align="center">
  <img src="docs/demo-eval.svg" alt="demo:eval — accuracy climbs from 93.8% to 100% after one human correction is fed back" width="760">
  <br>
  <em><code>npm run demo:eval</code> — one human correction feeds back into the eval loop and accuracy climbs 93.8% → 100%.</em>
</p>

```
Transaction ─▶ normalize ─▶ classify (LLM) ─▶ validate ─▶ post ─▶ ledger
                              ▲          ▲
             editable business context   corrections memory
          └──── every step checkpointed (resume, never re-run) ────┘
                     eval harness scores accuracy over time

Vector store (pluggable):
  local  → Ollama embeddings + SQLite cosine similarity  (default, no keys)
  cloud  → Ollama embeddings + Pinecone ANN              (set PINECONE_API_KEY)
```

---

## The four problems → how this answers them

| Problem | How it's solved | See it |
| --- | --- | --- |
| **1. Context that keeps changing** | Coding rules live in the data store, not in code, and are retrieved per-transaction by embedding similarity. Edit a rule → the next decision follows it. No redeploy, no retrain. | `npm run demo:context` |
| **2. Recover mid-workflow** | A durable pipeline checkpoints every step to SQLite. A failure after the expensive LLM step resumes from the checkpoint — the LLM is **not** called again; only the failed step re-runs. | `npm run demo:recovery` |
| **3. Learn from a correction** | A human fix is stored as an embedded memory. A later, *different* transaction retrieves it and applies the lesson — generalising from a single correction. | `npm run demo:learning` |
| **4. Measure improvement** | A labeled eval set scores accuracy. Feed the mistakes back as corrections and re-run → the number moves. The measure → correct → measure loop. | `npm run demo:eval` |
| **5. Context self-improves** | When the same vendor is corrected the same way repeatedly, the agent promotes it into a durable rule (coded deterministically from then on, no LLM) — and logs the change to an audit trail. | `npm run demo:synthesize` |
| **6. Know when not to guess** | Codings are flagged for human review on three signals independent of the model's (often overstated) self-confidence: an invalid account, weak context support, or the model disagreeing with the closest rule. Flagged items land in a review queue. | `npm run demo:review` |
| **7. Scale retrieval without changing code** | The vector store is a pluggable interface — local (SQLite + cosine similarity, O(n)) by default, Pinecone ANN (O(log n)) for production scale. Switch by setting `PINECONE_API_KEY`. No application code changes. | [VECTOR_DB.md](./VECTOR_DB.md) |

---

## Quick start

Runs fully locally in ~5 minutes. Optionally connect Pinecone for cloud-scale vector search.

**1. Prerequisites**
- **Node.js ≥ 22** (uses the built-in `node:sqlite` — verify with `node -v`).
- **[Ollama](https://ollama.com)** installed and running. Start it if needed:
  ```bash
  ollama serve        # leave running in a separate terminal (skip if already up)
  ```

**2. Pull the two local models** (≈2.3 GB total, one-time):
```bash
ollama pull llama3.2          # classification
ollama pull nomic-embed-text  # embeddings
```

**3. Install and seed**:
```bash
npm install
npm run setup        # seeds the chart of accounts + coding rules (embeds the rules)
```

**4. Run the demos** — one per problem; each prints what's happening:
```bash
npm run demo:context    # problem 1 — changing business context
npm run demo:recovery   # problem 2 — recover mid-workflow
npm run demo:learning   # problem 3 — learn from a correction
npm run demo:eval       # problem 4 — measure improvement

npm run demo:all        # setup + all demos in sequence
npm test                # deterministic unit tests — classifier logic, durable engine, similarity, synthesis, CSV
npm run typecheck       # strict TypeScript, no emit
```

**Optional — Pinecone (cloud-scale ANN vector search):**
```bash
export PINECONE_API_KEY="your-api-key"   # auto-switches from local → Pinecone
export PINECONE_INDEX="ledger-agent"     # optional (default: ledger-agent)
npm run setup                            # re-seeds rules into Pinecone
```
See [VECTOR_DB.md](./VECTOR_DB.md) for full setup and migration guide.

> Tests mock the LLM client, so `npm test` and CI run **without Ollama or a model** — they
> cover the deterministic decision logic (correction/vendor/validation branches) and the
> durable checkpoint/resume engine. CI (GitHub Actions) runs typecheck + tests on every push.

> **Troubleshooting:** if a demo prints *"Could not reach Ollama"*, start the server with
> `ollama serve`. If it reports a missing model, re-run the `ollama pull` commands above.
> The first classification may be slightly slow while the model warms up.

---

## What each demo shows

**`demo:context`** — Vercel is coded `6500 R&D — Cloud Infrastructure`. Finance updates one
policy rule ("book Vercel as G&A software"). The *same* transaction immediately re-codes to
`6100` — the agent adapted to the new context with no code change.

**`demo:recovery`** — the `post` step hits a simulated outage and the run fails with
`normalize, classify, validate` checkpointed. On re-run it **resumes**:
```
• normalize cached   (replayed from checkpoint)
• classify  cached   (replayed from checkpoint — LLM NOT called again ✅)
• validate  cached   (replayed from checkpoint)
▸ post      executed (executed now)
```

**`demo:learning`** — a reviewer corrects one Vercel transaction to `6100`. A *different* Vercel
transaction then retrieves that correction (by similarity) and is coded `6100` — generalised
from a single human fix.

**`demo:eval`** — baseline accuracy on 16 labeled transactions, then the mistakes are fed back
as corrections and it re-runs → accuracy climbs (e.g. **93.8% → 100%**). Exact baseline numbers
are illustrative and depend on the local model/quantisation; the point is the *direction* —
corrections move the number up, reproducibly (the LLM runs at `temperature: 0`).

---

## Use it as a tool, not just a demo

Beyond the scripted demos, the same agent is exposed as a CLI, a batch processor, and an HTTP
API — all dependency-free (the API is built on Node's built-in `http`).

**Code a single transaction (CLI):**
```bash
npm run code -- "Figma" "Figma design tool annual plan" 540
# → { "account": { "code": "6100", "name": "Software Subscriptions — G&A" },
#     "confidence": 1, "source": "llm", "needsReview": false, "rationale": "…" }
```

**Code a CSV in one pass (batch):**
```bash
npm run batch -- examples/transactions.csv > coded.csv
# input columns: vendor, description, amount  → adds account_code, confidence, source, needs_review
```

**Run it as a service (HTTP API):**
```bash
npm run serve        # http://localhost:8787
```
| Method & path | Body | Returns |
| --- | --- | --- |
| `GET /health` | — | liveness + account count |
| `POST /code` | `{ vendor, description, amount? }` | coded account + confidence + rationale (JSON) |
| `POST /code/stream` | `{ vendor, description, amount? }` | SSE stream — one event per step + final result |
| `GET /review` | — | codings flagged `needsReview` (the human queue) |
| `POST /correct` | `{ vendor, description, toAccountCode, reason? }` | records a correction the agent learns from |

**Streaming example — watch each step arrive in real time:**
```bash
curl -X POST http://localhost:8787/code/stream \
  -H "Content-Type: application/json" \
  -d '{"vendor":"Vercel","description":"Hosting invoice","amount":49}' \
  --no-buffer
```
```
event: step
data: {"step":"normalize","status":"executed","index":1,"total":4}

event: step
data: {"step":"classify","status":"executed","index":2,"total":4}

event: step
data: {"step":"validate","status":"executed","index":3,"total":4}

event: step
data: {"step":"post","status":"executed","index":4,"total":4}

event: result
data: {"transactionId":"…","account":{"code":"6100","name":"Software Subscriptions — G&A"},"confidence":0.9,"source":"llm","needsReview":false,"rationale":"…"}
```
Cached steps (resumed runs) show `"status":"cached"` — the LLM was not called again.

**Inspect the learning trail:**
```bash
npm run audit        # every correction + synthesized rule, newest first
```

**Container:** `docker build -t ledger-agent . && docker run -p 8787:8787 ledger-agent`
(point `OLLAMA_URL` at your host — defaults to `host.docker.internal` on Docker Desktop).

---

## Architecture

A small, layered codebase with the agent logic separated from I/O:

```
src/
  llm/        ollama.ts        local chat (JSON mode) + embeddings + cosine similarity
  db/         db.ts            node:sqlite schema (context, checkpoints, corrections, codings, audit)
  vector-db/  vectorStore.ts   VectorStore interface (pluggable)
              local.ts         SQLite-backed cosine similarity (default, O(n))
              pinecone.ts      Pinecone ANN backend (O(log n), set PINECONE_API_KEY)
              index.ts         createVectorStore() — auto-selects backend
  context/    contextStore.ts  editable chart of accounts + coding rules (embedded) + vendor memory
  memory/     corrections.ts   embedded correction memory with similarity retrieval
  agent/      classify.ts      decision logic: correction → vendor → LLM(with retrieved context)
              synthesize.ts    promote repeated corrections into durable rules (self-improving)
  workflow/   engine.ts        durable step runner (checkpoint / resume)
              codingWorkflow.ts  normalize → classify → validate → post
  eval/       evaluate.ts      accuracy scoring over a labeled set
  audit/      audit.ts         append-only trail of every learning event
  cli/        code | batch | audit    command-line entry points
  api/        server.ts        dependency-free HTTP API (node:http)
  lib/        csv.ts           tiny CSV parse/serialize
  demos/      context | recovery | review | learning | synthesize | eval
```

**Design choices**
- **Local-first, cloud-ready.** Runs fully on Ollama locally — no data leaves the machine by default.
  Set `PINECONE_API_KEY` to switch retrieval to Pinecone ANN without changing any application code.
- **Pluggable vector store.** `VectorStore` is an interface — swap local ↔ Pinecone ↔ any backend
  (Qdrant, Weaviate, pgvector) by implementing 5 methods. See [VECTOR_DB.md](./VECTOR_DB.md).
- **Correctness is observable.** Durable execution isn't a library call here — it's a tiny,
  readable engine you can watch replay a checkpoint instead of re-calling the LLM.
- **Memory is retrieval, not fine-tuning.** Corrections take effect immediately and are
  inspectable (you can see *which* past fix was applied and how similar it was).
- **The loop closes.** Corrections (problem 3) are exactly what the eval (problem 4) feeds on,
  so "getting better" is measurable, not hand-wavy.

---

## Limitations & what I'd build next

This is a focused prototype, not a product. With more time I'd:
- Replace the single-decision classifier with a **planner** that handles multi-document workflows
  (e.g. match invoice → PO → receipt) with the same durable engine.
- Add **pgvector** as a third `VectorStore` backend — keeping retrieval co-located with the
  transactional DB for simpler ops.
- Grow the eval into a **held-out regression suite** per account, tracking drift over time.
- Add **pgvector** as a third `VectorStore` backend — keeping retrieval co-located with the transactional DB for simpler ops.

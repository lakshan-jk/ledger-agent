# Vector Database Integration

The ledger-agent now supports pluggable vector storage backends for scalable similarity search and embedding management.

## Architecture

```
┌─────────────────────────────────────────────────────┐
│          ContextStore & CorrectionsMemory           │
│                (unified interface)                  │
└────────────────┬────────────────────────────────────┘
                 │
         ┌───────┴───────┐
         ▼               ▼
    Local            Pinecone
  (Ollama +      (Cloud-scale ANN)
  in-process)
```

## Running Locally (Default)

**Local-first mode** uses Ollama embeddings with in-process similarity search:

```bash
npm run setup
npm run demo:context
# No API keys needed; everything stays on your machine
```

Trade-off: O(n) similarity search, fine for <10k embeddings.

## Running with Pinecone (Cloud)

**Hybrid mode** generates embeddings locally (Ollama) but stores vectors in Pinecone for cloud-scale ANN search.

### 1. Create a Pinecone index

Go to [pinecone.io](https://pinecone.io), create an account, and:

- Create an index named `ledger-agent` (or set `PINECONE_INDEX`)
- Dimension: **384** (matches `nomic-embed-text` output size)
- Metric: **cosine** (matches local cosineSimilarity)

### 2. Set environment variables

```bash
export PINECONE_API_KEY="your-api-key"
export PINECONE_INDEX="ledger-agent"           # optional (default: ledger-agent)
export PINECONE_ENVIRONMENT="us-east-1"        # optional (default: us-east-1)
```

### 3. Run the agent

```bash
npm run setup                   # seeds the index via Pinecone
npm run demo:context           # demos now use Pinecone backend
npm run code -- "Vercel" "Hosting"
npm run serve                  # HTTP API backed by Pinecone
```

## Implementation Details

### VectorStore Interface

All backends implement:

```typescript
interface VectorStore {
  upsert(item: VectorStoreItem): Promise<void>;
  search<T>(query: string, k: number): Promise<SearchResult<T>[]>;
  delete(id: string): Promise<void>;
  count(): Promise<number>;
  clear(): Promise<void>;
}
```

### LocalVectorStore

- **Embedding**: Ollama via `embed()`
- **Storage**: SQLite `vector_store` table
- **Search**: In-process cosine similarity (O(n))
- **Cost**: Free, local, no latency beyond model inference

### PineconeVectorStore

- **Embedding**: Ollama via `embed()` (hybrid)
- **Storage**: Pinecone serverless index
- **Search**: Pinecone ANN (O(log n) or faster)
- **Cost**: Pinecone pricing based on API calls + storage

## Migration: Local → Pinecone

If you have corrections/rules in SQLite and want to move to Pinecone:

```bash
# 1. Set Pinecone env vars
export PINECONE_API_KEY=...

# 2. Run setup (re-embeds and re-uploads all rules)
npm run setup

# 3. All future corrections/rules go to Pinecone
npm run code -- "vendor" "description"
```

SQLite still holds the metadata (vendor names, account codes, reasons); Pinecone holds only vectors for fast search.

## Fallback Behavior

If `PINECONE_API_KEY` is not set, the agent automatically uses `LocalVectorStore`. This lets you:

- Develop locally without cloud
- Deploy locally on-prem
- Test changes before pushing to Pinecone

## Extending

To add a third backend (Milvus, Weaviate, Qdrant, etc.), implement `VectorStore`:

```typescript
export class MyVectorStore implements VectorStore {
  async upsert(item: VectorStoreItem): Promise<void> { ... }
  async search<T>(query: string, k: number): Promise<SearchResult<T>[]> { ... }
  async delete(id: string): Promise<void> { ... }
  async count(): Promise<number> { ... }
  async clear(): Promise<void> { ... }
}
```

Then add it to `createVectorStore()` in `src/vector-db/index.ts`.

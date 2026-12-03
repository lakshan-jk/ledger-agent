import { Pinecone } from '@pinecone-database/pinecone';
import { embed } from '../llm/ollama.js';
import type { VectorStoreItem, SearchResult, VectorStore } from './vectorStore.js';

/**
 * Pinecone-backed vector store. Generates embeddings locally with Ollama,
 * stores vectors in Pinecone for scalable ANN search. Hybrid approach:
 * local embeddings + cloud-scale retrieval.
 *
 * To use:
 *   PINECONE_API_KEY=<your-key> npm run ...
 *   Optionally set PINECONE_INDEX, PINECONE_ENVIRONMENT
 */

export interface PineconeConfig {
  apiKey: string;
  indexName: string;
  environment: string;
}

export class PineconeVectorStore implements VectorStore {
  private client: Pinecone;
  private indexName: string;

  constructor(config: PineconeConfig) {
    this.client = new Pinecone({ apiKey: config.apiKey });
    this.indexName = config.indexName;
  }

  async upsert(item: VectorStoreItem): Promise<void> {
    const index = this.client.Index(this.indexName);

    // Generate embedding locally with Ollama
    const vector = await embed(item.text);

    // Convert metadata to string values (Pinecone requires string metadata)
    const metadata = Object.fromEntries(
      Object.entries(item.metadata).map(([k, v]) => [k, String(v)]),
    );

    // Upsert to Pinecone with the embedding
    await index.upsert([
      {
        id: item.id,
        values: vector,
        metadata: {
          text: item.text,
          ...metadata,
        },
      },
    ]);
  }

  async search<T extends Record<string, unknown>>(queryText: string, k: number): Promise<SearchResult<T>[]> {
    const index = this.client.Index(this.indexName);

    // Generate query embedding locally with Ollama
    const queryVector = await embed(queryText);

    // Query Pinecone with the vector
    const results = await index.query({
      vector: queryVector,
      topK: k,
      includeMetadata: true,
    });

    // Map Pinecone results to our interface
    return (results.matches ?? [])
      .map((match: { id: string; score?: number; metadata?: Record<string, unknown> }) => ({
        id: match.id,
        metadata: (match.metadata || {}) as T,
        score: match.score || 0,
      }))
      .sort((a: SearchResult<T>, b: SearchResult<T>) => b.score - a.score)
      .slice(0, k);
  }

  async delete(id: string): Promise<void> {
    const index = this.client.Index(this.indexName);
    await index.deleteOne(id);
  }

  async count(): Promise<number> {
    const index = this.client.Index(this.indexName);
    const stats = await index.describeIndexStats();
    return stats.totalRecordCount ?? 0;
  }

  async clear(): Promise<void> {
    const index = this.client.Index(this.indexName);
    await index.deleteAll();
  }
}

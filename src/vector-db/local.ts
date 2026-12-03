import type { DB } from '../db/db.js';
import { embed, cosineSimilarity } from '../llm/ollama.js';
import type { VectorStoreItem, SearchResult, VectorStore } from './vectorStore.js';

/**
 * Local vector store: in-process similarity search with Ollama embeddings,
 * vectors stored in SQLite. Original approach, stays local-first.
 *
 * Trade-off: O(n) retrieval per query. Good for <10k items.
 */

interface StoredVector {
  id: string;
  text: string;
  embedding: number[];
  metadata: Record<string, string | number>;
}

export class LocalVectorStore implements VectorStore {
  private vectors: Map<string, StoredVector> = new Map();
  private dbTable = 'vector_store';

  constructor(private db: DB) {
    this.initSchema();
    this.loadFromDb();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ${this.dbTable} (
        id       TEXT PRIMARY KEY,
        text     TEXT NOT NULL,
        embedding TEXT NOT NULL,
        metadata TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  private loadFromDb(): void {
    const rows = this.db
      .prepare(`SELECT id, text, embedding, metadata FROM ${this.dbTable}`)
      .all() as Array<{ id: string; text: string; embedding: string; metadata: string }>;

    for (const row of rows) {
      this.vectors.set(row.id, {
        id: row.id,
        text: row.text,
        embedding: JSON.parse(row.embedding) as number[],
        metadata: JSON.parse(row.metadata) as Record<string, string | number>,
      });
    }
  }

  async upsert(item: VectorStoreItem): Promise<void> {
    const embedding = await embed(item.text);
    const vector: StoredVector = {
      id: item.id,
      text: item.text,
      embedding,
      metadata: item.metadata,
    };

    this.vectors.set(item.id, vector);
    this.db
      .prepare(
        `INSERT INTO ${this.dbTable} (id, text, embedding, metadata, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           text = excluded.text,
           embedding = excluded.embedding,
           metadata = excluded.metadata`,
      )
      .run(
        item.id,
        item.text,
        JSON.stringify(embedding),
        JSON.stringify(item.metadata),
        new Date().toISOString(),
      );
  }

  async search<T extends Record<string, unknown>>(query: string, k: number): Promise<SearchResult<T>[]> {
    if (this.vectors.size === 0) return [];

    const queryEmbedding = await embed(query);
    const scores = Array.from(this.vectors.values()).map((v) => ({
      id: v.id,
      metadata: v.metadata as T,
      score: cosineSimilarity(queryEmbedding, v.embedding),
    }));

    return scores.sort((a, b) => b.score - a.score).slice(0, k);
  }

  async delete(id: string): Promise<void> {
    this.vectors.delete(id);
    this.db.prepare(`DELETE FROM ${this.dbTable} WHERE id = ?`).run(id);
  }

  async count(): Promise<number> {
    return this.vectors.size;
  }

  async clear(): Promise<void> {
    this.vectors.clear();
    this.db.prepare(`DELETE FROM ${this.dbTable}`).run();
  }
}

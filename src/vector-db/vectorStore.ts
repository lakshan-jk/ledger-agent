/**
 * Vector store abstraction. Can be backed by Pinecone (cloud) or in-process
 * similarity search (local). Provides a unified interface for storing and
 * retrieving embeddings.
 */

export interface VectorStoreItem {
  id: string;
  text: string;
  metadata: Record<string, string | number>;
}

export interface SearchResult<T extends Record<string, unknown>> {
  id: string;
  metadata: T;
  score: number;
}

export interface VectorStore {
  /** Upsert a vector. If id exists, update; else insert. */
  upsert(item: VectorStoreItem): Promise<void>;

  /** Search for similar items to a query. Returns top k sorted by score (highest first). */
  search<T extends Record<string, unknown>>(query: string, k: number): Promise<SearchResult<T>[]>;

  /** Delete an item by id. */
  delete(id: string): Promise<void>;

  /** Count of items in the store. */
  count(): Promise<number>;

  /** Clear all items (use with caution). */
  clear(): Promise<void>;
}

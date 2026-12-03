import type { DB } from '../db/db.js';
import { config } from '../config/config.js';
import type { VectorStore } from './vectorStore.js';
import { PineconeVectorStore } from './pinecone.js';
import { LocalVectorStore } from './local.js';

/**
 * Factory: returns the appropriate vector store based on config.
 * - If PINECONE_API_KEY is set → PineconeVectorStore (cloud, serverless embeddings)
 * - Otherwise → LocalVectorStore (Ollama embeddings + in-process search)
 */
export function createVectorStore(db: DB): VectorStore {
  if (config.pinecone) {
    console.log(
      `[VectorDB] Using Pinecone (index: ${config.pinecone.indexName}, environment: ${config.pinecone.environment})`,
    );
    return new PineconeVectorStore(config.pinecone);
  }

  console.log('[VectorDB] Using local vector store (Ollama embeddings + in-memory search)');
  return new LocalVectorStore(db);
}

export * from './vectorStore.js';

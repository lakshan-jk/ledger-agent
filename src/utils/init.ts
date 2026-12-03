import type { DB } from '../db/db.js';
import type { VectorStore } from '../vector-db/vectorStore.js';
import { createVectorStore } from '../vector-db/index.js';
import { ContextStore } from '../context/contextStore.js';
import { CorrectionsMemory } from '../memory/corrections.js';

/**
 * Initialize context store and corrections memory with the appropriate
 * vector store backend (Pinecone or local).
 */
export function initStores(db: DB, vectorStore?: VectorStore) {
  const vs = vectorStore || createVectorStore(db);
  return {
    vectorStore: vs,
    contextStore: new ContextStore(db, vs),
    correctionsMemory: new CorrectionsMemory(db, vs),
  };
}

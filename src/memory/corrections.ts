import { randomUUID } from 'node:crypto';
import type { DB } from '../db/db.js';
import type { Correction, Transaction } from '../domain/types.js';
import type { VectorStore } from '../vector-db/vectorStore.js';
import { transactionText } from '../context/contextStore.js';
import { writeAudit } from '../audit/audit.js';

export interface ScoredCorrection {
  correction: Correction;
  score: number;
}

/** Raw DB row shape (snake_case columns). */
interface CorrectionRow {
  id: string;
  transaction_id: string;
  vendor: string;
  description: string;
  from_account: string;
  to_account: string;
  reason: string;
  embedding: string;
  created_at: string;
}

/**
 * Memory of human corrections. When a person fixes the agent's coding, we store
 * the transaction's "shape" (vendor + description) as an embedding alongside the
 * right answer. On future transactions we retrieve the most similar corrections
 * so the agent applies what it was taught — even to vendors it hasn't seen in
 * exactly the same form.
 *
 * Uses VectorStore abstraction — can be backed by Pinecone (cloud) or local Ollama.
 */
export class CorrectionsMemory {
  constructor(
    private db: DB,
    private vectorStore: VectorStore,
  ) {}

  async add(input: {
    transaction: Transaction;
    fromAccountCode: string;
    toAccountCode: string;
    reason: string;
  }): Promise<Correction> {
    const { transaction, fromAccountCode, toAccountCode, reason } = input;
    const correction: Correction = {
      id: randomUUID(),
      transactionId: transaction.id,
      vendor: transaction.vendor,
      description: transaction.description,
      fromAccountCode,
      toAccountCode,
      reason,
      createdAt: new Date().toISOString(),
    };

    // Store in SQLite for durability + audit trail
    this.db
      .prepare(
        `INSERT INTO corrections
           (id, transaction_id, vendor, description, from_account, to_account, reason, embedding, created_at)
         VALUES (@id, @transactionId, @vendor, @description, @fromAccountCode, @toAccountCode, @reason, @embedding, @createdAt)`,
      )
      .run({ ...correction, embedding: JSON.stringify([]) }); // empty array placeholder for SQLite

    // Store embedding in vector store (handles Pinecone or local)
    await this.vectorStore.upsert({
      id: correction.id,
      text: transactionText(transaction),
      metadata: {
        vendor: correction.vendor,
        description: correction.description,
        from_account: fromAccountCode,
        to_account: toAccountCode,
        reason: reason,
      },
    });

    writeAudit(this.db, 'correction', {
      vendor: correction.vendor,
      fromAccountCode: correction.fromAccountCode,
      toAccountCode: correction.toAccountCode,
      reason: correction.reason,
    });
    return correction;
  }

  /** Most similar past corrections to a transaction, highest score first. */
  async retrieveSimilar(t: Transaction, k = 3): Promise<ScoredCorrection[]> {
    // Search vector store (Pinecone or local) with the transaction text
    // Request extra results to account for filtering out non-corrections
    const results = await this.vectorStore.search<Record<string, string>>(transactionText(t), k * 3);

    if (results.length === 0) return [];

    // Enrich results with full Correction objects from SQLite, filtering out missing ones
    // (they might be rules or other types of vectors from a shared store)
    const corrections: ScoredCorrection[] = [];
    for (const result of results) {
      const row = this.db
        .prepare('SELECT * FROM corrections WHERE id = ?')
        .get(result.id) as unknown as CorrectionRow | undefined;

      if (row) {
        corrections.push({
          correction: {
            id: row.id,
            transactionId: row.transaction_id,
            vendor: row.vendor,
            description: row.description,
            fromAccountCode: row.from_account,
            toAccountCode: row.to_account,
            reason: row.reason,
            createdAt: row.created_at,
          } as Correction,
          score: result.score,
        });
      }

      if (corrections.length >= k) break;
    }
    return corrections;
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM corrections').get() as { n: number }).n;
  }
}

import type { DB } from '../db/db.js';
import type { GLAccount, CodingRule, Transaction } from '../domain/types.js';
import type { VectorStore } from '../vector-db/vectorStore.js';

/** Text we embed/represent a transaction by, for similarity. */
export function transactionText(t: Pick<Transaction, 'vendor' | 'description'>): string {
  return `${t.vendor} — ${t.description}`;
}

/**
 * The agent's editable business context: chart of accounts, coding rules, and
 * known vendor mappings. Rules carry an embedding so we can retrieve only the
 * few relevant ones for a given transaction — and because rules are stored (not
 * hard-coded), changing one immediately changes the agent's behaviour.
 *
 * Uses VectorStore abstraction — can be backed by Pinecone (cloud) or local Ollama.
 */
export class ContextStore {
  constructor(
    private db: DB,
    private vectorStore: VectorStore,
  ) {}

  getAccounts(): GLAccount[] {
    return this.db
      .prepare('SELECT code, name, category FROM gl_accounts ORDER BY code')
      .all() as unknown as GLAccount[];
  }

  accountName(code: string): string {
    const row = this.db.prepare('SELECT name FROM gl_accounts WHERE code = ?').get(code) as
      | { name: string }
      | undefined;
    return row?.name ?? 'Unknown';
  }

  accountExists(code: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM gl_accounts WHERE code = ?').get(code);
  }

  /** Insert or update a coding rule and (re)compute its embedding. This is how
   *  "the business context changes" — one call and the next run sees it. */
  async upsertRule(id: string, text: string, accountCode: string): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO coding_rules (id, text, account_code, embedding, updated_at)
         VALUES (@id, @text, @accountCode, @embedding, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET
           text = @text, account_code = @accountCode, embedding = @embedding, updated_at = @updatedAt`,
      )
      .run({
        id,
        text,
        accountCode,
        embedding: JSON.stringify([]), // empty array placeholder for SQLite
        updatedAt: new Date().toISOString(),
      });

    // Store embedding in vector store (handles Pinecone or local)
    await this.vectorStore.upsert({
      id,
      text,
      metadata: {
        account_code: accountCode,
      },
    });
  }

  listRules(): CodingRule[] {
    const rows = this.db
      .prepare('SELECT id, text, account_code, updated_at FROM coding_rules')
      .all() as { id: string; text: string; account_code: string; updated_at: string }[];
    return rows.map((r) => ({
      id: r.id,
      text: r.text,
      accountCode: r.account_code,
      updatedAt: r.updated_at,
    }));
  }

  /** Retrieve the top-k coding rules most relevant to a transaction, each with
   *  its similarity score (highest first). The score lets callers judge how well
   *  the business context actually supports a decision. */
  async relevantRulesScored(t: Transaction, k = 4): Promise<{ rule: CodingRule; score: number }[]> {
    // Search vector store (Pinecone or local) with the transaction text
    // Request extra results to account for filtering out non-rules
    const results = await this.vectorStore.search<Record<string, string>>(transactionText(t), k * 3);

    if (results.length === 0) return [];

    // Enrich results with full CodingRule objects from SQLite, filtering out missing ones
    // (they might be corrections or other types of vectors from a shared store)
    const rules: { rule: CodingRule; score: number }[] = [];
    for (const result of results) {
      const row = this.db
        .prepare('SELECT id, text, account_code, updated_at FROM coding_rules WHERE id = ?')
        .get(result.id) as { id: string; text: string; account_code: string; updated_at: string } | undefined;

      if (row) {
        rules.push({
          rule: {
            id: row.id,
            text: row.text,
            accountCode: row.account_code,
            updatedAt: row.updated_at,
          } as CodingRule,
          score: result.score,
        });
      }

      if (rules.length >= k) break;
    }
    return rules;
  }

  /** Retrieve the top-k coding rules most relevant to a transaction. */
  async retrieveRelevantRules(t: Transaction, k = 4): Promise<CodingRule[]> {
    return (await this.relevantRulesScored(t, k)).map((x) => x.rule);
  }

  /** A vendor the org has already mapped to an account (normalized lookup). */
  getVendorAccount(vendor: string): string | undefined {
    const row = this.db
      .prepare('SELECT account_code FROM vendor_memory WHERE vendor = ?')
      .get(vendor.trim().toLowerCase()) as { account_code: string } | undefined;
    return row?.account_code;
  }

  setVendorAccount(vendor: string, accountCode: string): void {
    this.db
      .prepare(
        `INSERT INTO vendor_memory (vendor, account_code) VALUES (?, ?)
         ON CONFLICT(vendor) DO UPDATE SET account_code = excluded.account_code`,
      )
      .run(vendor.trim().toLowerCase(), accountCode);
  }
}

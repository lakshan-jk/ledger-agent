import { describe, it, expect, vi, beforeEach } from 'vitest';
import { openDb } from '../src/db/db.js';
import { ContextStore } from '../src/context/contextStore.js';
import { CorrectionsMemory } from '../src/memory/corrections.js';
import { classifyTransaction } from '../src/agent/classify.js';
import { chatJSON } from '../src/llm/ollama.js';
import type { Transaction } from '../src/domain/types.js';
import type { VectorStore, VectorStoreItem, SearchResult } from '../src/vector-db/vectorStore.js';

// Mock only the network parts of the LLM client. cosineSimilarity stays real so
// the retrieval logic is genuinely exercised; embed is made deterministic so
// identical transaction text yields an identical vector (similarity 1.0).
vi.mock('../src/llm/ollama.js', async () => {
  const actual =
    await vi.importActual<typeof import('../src/llm/ollama.js')>('../src/llm/ollama.js');
  function fakeEmbed(text: string): number[] {
    const dim = 32;
    const v = new Array<number>(dim).fill(0);
    for (const tok of text.toLowerCase().split(/\W+/).filter(Boolean)) {
      let h = 0;
      for (let i = 0; i < tok.length; i++) h = (h * 31 + tok.charCodeAt(i)) >>> 0;
      v[h % dim] += 1;
    }
    if (v.every((x) => x === 0)) v[0] = 1; // never all-zero
    return v;
  }
  return {
    ...actual,
    embed: vi.fn(async (t: string) => fakeEmbed(t)),
    chatJSON: vi.fn(),
  };
});

const mockedChat = vi.mocked(chatJSON);

/** Mock vector store for tests: in-memory, uses mocked embed */
class MockVectorStore implements VectorStore {
  private vectors: Map<string, { text: string; embedding: number[]; metadata: Record<string, string | number> }> =
    new Map();

  async upsert(item: VectorStoreItem): Promise<void> {
    // Don't actually embed; just store the text and metadata
    // We'll use the mocked embed() for search
    this.vectors.set(item.id, {
      text: item.text,
      embedding: [], // Placeholder; real embedding happens in search
      metadata: item.metadata,
    });
  }

  async search<T extends Record<string, unknown>>(query: string, k: number): Promise<SearchResult<T>[]> {
    // For tests, do exact text matching or simple string similarity
    const results: SearchResult<T>[] = [];
    for (const [id, data] of this.vectors) {
      const score = data.text.includes(query) || query.includes(data.text) ? 1.0 : 0;
      if (score > 0) {
        results.push({
          id,
          metadata: data.metadata as T,
          score,
        });
      }
    }
    return results.sort((a, b) => b.score - a.score).slice(0, k);
  }

  async delete(id: string): Promise<void> {
    this.vectors.delete(id);
  }

  async count(): Promise<number> {
    return this.vectors.size;
  }

  async clear(): Promise<void> {
    this.vectors.clear();
  }
}

function seedAccounts(db: ReturnType<typeof openDb>): void {
  const ins = db.prepare('INSERT INTO gl_accounts (code, name, category) VALUES (?, ?, ?)');
  ins.run('6100', 'Software Subscriptions — G&A', 'Operating Expenses');
  ins.run('6500', 'R&D — Cloud Infrastructure', 'Operating Expenses');
}

function tx(over: Partial<Transaction> = {}): Transaction {
  return {
    id: 't1',
    date: '2026-01-01',
    vendor: 'Vercel',
    description: 'Vercel Pro — frontend hosting',
    amountCents: 2000,
    ...over,
  };
}

async function freshStore() {
  const db = openDb(':memory:');
  seedAccounts(db);
  // Use LocalVectorStore with the mocked embed for more realistic testing
  const { LocalVectorStore } = await import('../src/vector-db/local.js');
  const vectorStore = new LocalVectorStore(db);
  return {
    db,
    ctx: new ContextStore(db, vectorStore),
    corrections: new CorrectionsMemory(db, vectorStore),
  };
}

describe('classifyTransaction — decision priority', () => {
  beforeEach(() => mockedChat.mockReset());

  it('applies a strong past correction deterministically, without calling the LLM', async () => {
    const { ctx, corrections } = await freshStore();
    const t = tx();
    await corrections.add({
      transaction: t,
      fromAccountCode: '6500',
      toAccountCode: '6100',
      reason: 'All Vercel spend → G&A',
    });

    const result = await classifyTransaction(t, ctx, corrections);

    expect(result.source).toBe('correction-memory');
    expect(result.accountCode).toBe('6100');
    expect(result.needsReview).toBe(false);
    expect(mockedChat).not.toHaveBeenCalled();
  });

  it('uses a known vendor mapping before falling through to the LLM', async () => {
    const { ctx, corrections } = await freshStore();
    ctx.setVendorAccount('Slack', '6100');

    const result = await classifyTransaction(
      tx({ vendor: 'Slack', description: 'Slack — team seats' }),
      ctx,
      corrections,
    );

    expect(result.source).toBe('vendor-memory');
    expect(result.accountCode).toBe('6100');
    expect(mockedChat).not.toHaveBeenCalled();
  });

  it('flags for review when the LLM returns an account outside the chart', async () => {
    const { ctx, corrections } = await freshStore();
    mockedChat.mockResolvedValue({ accountCode: '9999', confidence: 0.9, rationale: 'guess' } as never);

    const result = await classifyTransaction(tx(), ctx, corrections);

    expect(result.source).toBe('llm');
    expect(result.accountCode).toBe('UNRESOLVED');
    expect(result.confidence).toBe(0);
    expect(result.needsReview).toBe(true);
  });

  it('accepts a valid, high-confidence, well-supported LLM coding', async () => {
    const { ctx, corrections } = await freshStore();
    // A rule that matches the transaction gives the pick strong context support.
    await ctx.upsertRule('r-sw', 'Vercel — Vercel Pro — frontend hosting', '6100');
    mockedChat.mockResolvedValue({ accountCode: '6100', confidence: 0.95, rationale: 'ok' } as never);

    const result = await classifyTransaction(tx(), ctx, corrections);

    expect(result.source).toBe('llm');
    expect(result.accountCode).toBe('6100');
    expect(result.needsReview).toBe(false);
  });

  it('flags for review when the LLM pick has weak context support, even at high confidence', async () => {
    const { ctx, corrections } = await freshStore(); // no coding rules seeded → nothing supports the pick
    mockedChat.mockResolvedValue({ accountCode: '6100', confidence: 0.95, rationale: 'ok' } as never);

    const result = await classifyTransaction(tx(), ctx, corrections);

    expect(result.needsReview).toBe(true);
    expect(result.reviewReason).toMatch(/weak context support/);
  });

  it('flags for review when the model disagrees with the closest rule', async () => {
    const { ctx, corrections } = await freshStore();
    // The closest rule says 6500, but the model will pick 6100 → disagreement.
    await ctx.upsertRule('r-cloud', 'Vercel — Vercel Pro — frontend hosting', '6500');
    mockedChat.mockResolvedValue({ accountCode: '6100', confidence: 0.95, rationale: 'ok' } as never);

    const result = await classifyTransaction(tx(), ctx, corrections);

    expect(result.needsReview).toBe(true);
    expect(result.reviewReason).toMatch(/closest rule/);
  });

  it('flags a valid but low-confidence LLM coding for review', async () => {
    const { ctx, corrections } = await freshStore();
    mockedChat.mockResolvedValue({ accountCode: '6100', confidence: 0.3, rationale: 'unsure' } as never);

    const result = await classifyTransaction(tx(), ctx, corrections);

    expect(result.accountCode).toBe('6100');
    expect(result.confidence).toBeCloseTo(0.3);
    expect(result.needsReview).toBe(true);
  });
});

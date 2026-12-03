/** Central configuration. Can run locally (Ollama only) or hybrid (Ollama chat + Pinecone vectors). */
export const config = {
  ollama: {
    baseUrl: process.env.OLLAMA_URL ?? 'http://localhost:11434',
    chatModel: process.env.CHAT_MODEL ?? 'llama3.2',
    embedModel: process.env.EMBED_MODEL ?? 'nomic-embed-text',
  },
  dbPath: process.env.DB_PATH ?? 'ledger.db',
  /** If set, use Pinecone for vector storage instead of SQLite + local embeddings. */
  pinecone: process.env.PINECONE_API_KEY
    ? {
        apiKey: process.env.PINECONE_API_KEY,
        indexName: process.env.PINECONE_INDEX ?? 'ledger-agent',
        environment: process.env.PINECONE_ENVIRONMENT ?? 'us-east-1',
      }
    : undefined,
  /** Below this classifier confidence, a coding is flagged for human review. */
  reviewConfidenceThreshold: 0.55,
  /** If the best-matching coding rule scores below this (and there's no prior
   *  correction to lean on), the LLM pick is treated as weakly-supported and
   *  flagged for review — a signal independent of the model's self-reported
   *  confidence, which small local models tend to overstate. */
  ruleSupportFloor: 0.58,
  /** How many similar past corrections to retrieve as few-shot guidance. */
  correctionRetrievalK: 3,
} as const;

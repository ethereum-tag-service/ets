/**
 * Lightweight GraphQL client for subgraph queries.
 * No dependencies beyond built-in fetch.
 */

export interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message: string }>;
}

export class SubgraphClient {
  constructor(
    private readonly url: string,
    private readonly timeoutMs = 10_000,
  ) {}

  async query<T>(gql: string, variables?: Record<string, unknown>): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      let response: Response;
      try {
        response = await fetch(this.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: gql, variables }),
          signal: controller.signal,
        });
      } catch (error) {
        const message =
          error instanceof Error && error.name === "AbortError"
            ? `timed out after ${this.timeoutMs}ms`
            : error instanceof Error
              ? error.message
              : String(error);
        throw new Error(`Subgraph at ${this.url} is not responding: ${message}`);
      }

      if (!response.ok) {
        throw new Error(`Subgraph at ${this.url} query failed: HTTP ${response.status}`);
      }

      const json = (await response.json()) as GraphQLResponse<T>;

      if (json.errors?.length) {
        throw new Error(`Subgraph at ${this.url} query error: ${json.errors[0].message}`);
      }

      if (!json.data) {
        throw new Error(`Subgraph at ${this.url} returned empty data`);
      }

      return json.data;
    } finally {
      clearTimeout(timer);
    }
  }
}

import type { SubgraphClient } from "./client.js";

export interface TargetSummary {
  id: string;
  targetURI: string;
  createdBy: string;
  created: string;
}

interface TargetsQueryResult {
  targets: Array<{
    id: string;
    targetURI: string;
    createdBy: string;
    created: string;
  }>;
}

const TARGETS_QUERY = `
  query Targets($first: Int!, $skip: Int!) {
    targets(first: $first, skip: $skip, orderBy: created, orderDirection: desc) {
      id
      targetURI
      createdBy
      created
    }
  }
`;

export async function fetchTargets(
  client: SubgraphClient,
  options: { first?: number; skip?: number } = {},
): Promise<TargetSummary[]> {
  const { first = 10, skip = 0 } = options;

  const data = await client.query<TargetsQueryResult>(TARGETS_QUERY, { first, skip });

  return data.targets.map((t) => ({
    id: t.id,
    targetURI: t.targetURI,
    createdBy: t.createdBy,
    created: t.created,
  }));
}

// ETS data endpoint for Base Sepolia (apps/data-endpoint/SPEC.md).
// No API key. Queries only. Limit: 10 queries per minute per IP.
// The query below matches the current schema (apps/data-api).
const endpoint = "https://sepolia.data.ets.xyz/graphql";

console.info("querying endpoint", endpoint);

const graphqlQuery = {
  query: `
    {
  taggingRecords(
    first: 1
    skip: 0
    orderBy: timestamp
    orderDirection: desc
  ) {
    id
    recordType
    timestamp
    channel {
      name
    }
    tagger {
      id
    }
    tags {
      displayVersion
      machineName
    }
    target {
      targetURI
      targetType
    }
  }
}
  `,
};

const response = await fetch(endpoint, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
  },
  body: JSON.stringify(graphqlQuery),
});

const { data } = await response.json();

console.info(JSON.stringify(data, null, 2));

export const taggingInfo =
  data.taggingRecords.length > 0
    ? {
        tags: data.taggingRecords[0].tags,
        targetURI: data.taggingRecords[0].target.targetURI,
        recordId: data.taggingRecords[0].id,
      }
    : {
        tags: [],
        targetURI: null,
        recordId: null,
        message: "No tagging records found",
      };

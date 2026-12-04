import { ApolloClient, InMemoryCache, gql } from "@apollo/client";

// ETS data endpoint for Base Sepolia (apps/data-endpoint/SPEC.md).
// No API key. Queries only. Limit: 10 queries per minute per IP.
// The query below matches the current schema (apps/data-api).
const endpoint = "https://sepolia.data.ets.xyz/graphql";

// Initialize Apollo Client
const client = new ApolloClient({
  uri: endpoint,
  cache: new InMemoryCache(),
});

// Query for latest tagging record
const LATEST_TAGGING_RECORD_QUERY = gql`
  query latestTaggingRecord {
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
`;

// Fetch latest tagging record
const { data } = await client.query({
  query: LATEST_TAGGING_RECORD_QUERY,
});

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

/**
 * Validates the nonce-manager wiring introduced for ets-opg2.15:
 * - Concurrent consume() calls coalesce the single chain getTransactionCount
 *   fetch (test mock observes it called exactly once across N callers).
 * - Each concurrent caller receives a unique, sequential nonce.
 * - After the in-flight chain fetch settles, the next consume() respects the
 *   previously-issued nonce (no regression to a stale chain value).
 *
 * Background: pre-fix, apps/channel-api/src/services/tag.ts:710 called
 * publicClient.getTransactionCount({pending}) on every /tag request. Under
 * concurrent burst (Scenario B in the 2026-05-18 stress test), all N callers
 * got the same pending nonce and 60-75% of the broadcasts failed with
 * SUBMITTER_NONCE_CONFLICT. This test pins the corrected behavior.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { Address } from "viem";
import { type NonceManagerSource, createNonceManager } from "viem/nonce";

const ADDRESS: Address = "0x1111111111111111111111111111111111111111";
const CHAIN_ID = 31337;

function makeMockClient(initialNonce: number) {
  let getTransactionCountCalls = 0;
  const client = {
    async getTransactionCount(_params: { address: Address; blockTag: "pending" }): Promise<number> {
      getTransactionCountCalls += 1;
      return initialNonce;
    },
  };
  return { client, getCalls: () => getTransactionCountCalls };
}

function makePublicTagClientSource(): NonceManagerSource {
  return {
    async get({ address, client }) {
      return (
        client as unknown as { getTransactionCount: (p: { address: Address; blockTag: "pending" }) => Promise<number> }
      ).getTransactionCount({ address, blockTag: "pending" });
    },
    set() {},
  };
}

test("nonce-manager: concurrent consume yields unique sequential nonces", async () => {
  const { client, getCalls } = makeMockClient(42);
  const nonceManager = createNonceManager({ source: makePublicTagClientSource() });

  const N = 20;
  const nonces = await Promise.all(
    Array.from({ length: N }, () =>
      nonceManager.consume({ address: ADDRESS, chainId: CHAIN_ID, client: client as never }),
    ),
  );

  const sorted = [...nonces].sort((a, b) => a - b);
  assert.equal(sorted.length, N);
  assert.equal(new Set(sorted).size, N, "every nonce must be unique");
  for (let i = 0; i < N; i += 1) {
    assert.equal(sorted[i], 42 + i, `nonce ${i} should equal initial + i`);
  }
  assert.equal(getCalls(), 1, "the chain getTransactionCount fetch is coalesced across concurrent callers");
});

test("nonce-manager: subsequent consume after settle continues from issued max, not stale chain value", async () => {
  // Mock client returns a stale chain nonce (e.g., chain hasn't observed our
  // pending submissions yet). The nonce manager must remember it issued
  // higher nonces and not regress on the next consume.
  const STALE_CHAIN_NONCE = 100;
  const { client } = makeMockClient(STALE_CHAIN_NONCE);
  const nonceManager = createNonceManager({ source: makePublicTagClientSource() });

  // First burst: 5 concurrent
  const burst1 = await Promise.all(
    Array.from({ length: 5 }, () =>
      nonceManager.consume({ address: ADDRESS, chainId: CHAIN_ID, client: client as never }),
    ),
  );
  burst1.sort((a, b) => a - b);
  assert.deepEqual(burst1, [100, 101, 102, 103, 104]);

  // Wait a microtask for the inner promise to clear (viem clears promiseMap
  // in finally; next consume must re-fetch from chain).
  await new Promise((r) => setImmediate(r));

  // Second consume — chain still returns stale 100, but manager remembers it
  // already issued 104, so the next nonce must be 105.
  const next = await nonceManager.consume({ address: ADDRESS, chainId: CHAIN_ID, client: client as never });
  assert.equal(next, 105, "next consume after a stale-chain refetch must be max(chain, issued) + 1");
});

test("nonce-manager: recreating the manager forces the next consume to re-read chain (post-failure recovery)", async () => {
  // Simulates the post-failure recovery path: consume issued a nonce above
  // the chain's current pending count (e.g., the chain hasn't observed the
  // tx because it never broadcast). Without manager recreation, the next
  // consume would return issued + 1 and the chain would keep rejecting with
  // "nonce too high" until process restart.
  //
  // viem's NonceManager.reset() only clears deltaMap + promiseMap, NOT the
  // nonceMap LRU that holds the last-issued nonce. So .reset() alone is
  // insufficient — the production code RECREATES the entire manager via
  // createNonceManager() to discard the LRU memory. This test pins that
  // behavior at the same level the production code operates.
  const chainNonce = 50;
  const client = {
    async getTransactionCount(_p: { address: Address; blockTag: "pending" }) {
      return chainNonce;
    },
  };
  const source = makePublicTagClientSource();
  let nonceManager = createNonceManager({ source });

  // Issue some nonces. Manager records max issued.
  const issued = await Promise.all(
    Array.from({ length: 3 }, () =>
      nonceManager.consume({ address: ADDRESS, chainId: CHAIN_ID, client: client as never }),
    ),
  );
  issued.sort((a, b) => a - b);
  assert.deepEqual(issued, [50, 51, 52]);

  // Verify viem's reset() alone is NOT sufficient (regression guard — if a
  // future viem version starts clearing nonceMap on reset, this assertion
  // catches the change so the production resetSubmitterNonceManager() helper
  // can be simplified back to a plain reset() call).
  nonceManager.reset({ address: ADDRESS, chainId: CHAIN_ID });
  await new Promise((r) => setImmediate(r));
  const afterReset = await nonceManager.consume({
    address: ADDRESS,
    chainId: CHAIN_ID,
    client: client as never,
  });
  assert.equal(
    afterReset,
    53,
    "viem's .reset() preserves the nonceMap LRU; if this is ever 50 the production helper can stop recreating the manager",
  );

  // Production recovery: recreate the manager entirely. This is what
  // resetSubmitterNonceManager() does in apps/channel-api/src/services/tag.ts.
  nonceManager = createNonceManager({ source });
  const afterRecreate = await nonceManager.consume({
    address: ADDRESS,
    chainId: CHAIN_ID,
    client: client as never,
  });
  assert.equal(
    afterRecreate,
    50,
    "after recreating the manager, the next consume must re-read chain rather than continue from the prior issued max",
  );
});

test("nonce-manager: distinct addresses do not share counters", async () => {
  const A: Address = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const B: Address = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const { client } = makeMockClient(7);
  const nonceManager = createNonceManager({ source: makePublicTagClientSource() });

  const [a0, b0, a1, b1] = await Promise.all([
    nonceManager.consume({ address: A, chainId: CHAIN_ID, client: client as never }),
    nonceManager.consume({ address: B, chainId: CHAIN_ID, client: client as never }),
    nonceManager.consume({ address: A, chainId: CHAIN_ID, client: client as never }),
    nonceManager.consume({ address: B, chainId: CHAIN_ID, client: client as never }),
  ]);

  // A and B each get [7, 8]; the addresses don't share a counter.
  assert.deepEqual(
    [a0, a1].sort((x, y) => x - y),
    [7, 8],
  );
  assert.deepEqual(
    [b0, b1].sort((x, y) => x - y),
    [7, 8],
  );
});

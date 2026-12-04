# t4.ag Homepage Messaging Working Doc

**Status:** Working draft  
**Purpose:** Lock homepage messaging for t4.ag main hero, FAQ entry point, and footer language  
**Audience:** Design / frontend / content implementation  
**Positioning:** t4.ag is the first official hashtag registrar and launchpad built on ETS.

---

## Page title

**Hashtag Registrar & Launchpad**

---

## Homepage hero

### Headline
**Register the next great hashtag.**

### Subhead
**Mint a TAG coin, share in trading fees, lock in permanent attribution.**

### Footer
**Powered by ETS, the protocol for tags and tagging records.**

---

## FAQ copy

### What is t4.ag?

t4.ag is a hashtag registrar and launchpad built on ETS.

Search a tag. See whether a coin already exists for it. Mint one when it doesn't.

---

### What is a TAG coin?

A TAG coin is a tokenized hashtag — an onchain currency whose market is tied to a single tag in the ETS ecosystem.

One tag, one coin.

TAG coins launch on Base via Clanker, which deploys the token and opens an instant Uniswap V4 market for it.

---

### Why would I mint one?

Because every trade on your TAG coin pays you — forever. Plus you become the coin's minter of record. Permanently.

---

### What do I actually get when I mint?

Four things:

- **Instant liquidity.** The TAG coin launches via [Clanker](https://clanker.world) into a live Uniswap V4 pool the moment your mint confirms — tradable on Base immediately.
- **Trading fees.** A share of every swap on the coin's Clanker launch pool, for as long as it trades.
- **Launch buy.** Optional — buy any amount of the token supply inside the deploy transaction itself. You're not early, you're first by construction: the market doesn't exist yet when your buy fires, so there's nothing to front-run and no one else has moved the pool. Launch price, no slippage from other buyers.
- **Onchain attribution.** A permanent, indexable record that you are the minter of this hashtag.

---

### How do trading fees work?

Every swap on a TAG coin's Clanker launch pool pays a fee. Clanker's hook routes a share of those fees to the creator and minter as rewards.

Fee rates and the creator/minter split are set per-pool at launch and locked in for the life of the pool — see a tag's mint page for its terms before you mint.

---

### What's the difference between the creator and the minter?

In ETS, a hashtag is registered once and referenced forever. The first use creates a unique onchain tag ID, and every future use across the ecosystem — whether trading or tagging — points back to that same ID. The wallet address that uses it first becomes its **creator**, permanently.

Once registered, anyone can convert the tag into a TAG coin on an official registrar like t4.ag. The wallet address that does is the **minter** — which may or may not be the same as the creator. Either way, the creator is credited automatically and shares in the trading fees.

---

### Can I sell my TAG coin?

Yes. Every TAG coin launches on Base with an open Uniswap V4 market via Clanker. From the moment the mint confirms, the coin is tradable by anyone.

Your fee participation as the minter is a separate, ongoing claim — not something you have to sell.

---

### What chain is this on? Is it live on mainnet?

t4.ag runs on Base. TAG coins launch as Base-native tokens via Clanker.

Right now, t4.ag and the ETS protocol underneath it are live on **Base Sepolia** (testnet) as an MVP / POC. Mainnet is on the roadmap but not yet live — don't treat testnet TAG coins as mainnet assets.

---

### So this is like registering a domain name?

Sort of — but with a twist. Like DNS or ENS, t4.ag lets you look up a unique string, register eligible ones, and keep attribution. But tags are different from names. A domain name points to a single owner or destination. A tag is an identifier used across many contexts, by many parties. So the ETS ecosystem treats hashtags *not as digital real estate, but as currencies*: assets that many can own, use, and participate in.

---

### What is ETS?

ETS is the protocol underneath t4.ag.

It provides the shared onchain system for tags, tagging records, and attribution. t4.ag is one product built on top of that system.

**[Learn more at ETS.xyz →](https://ets.xyz)**

---

## Notes for implementation

- Keep ETS references micro and subordinate to the t4.ag experience.
- Keep Base and Clanker references inside explanatory copy, not hero copy.
- The current homepage structure is directionally correct. This is primarily a messaging/content pass.
- The main needed changes are the hero copy, FAQ page content, and footer text.

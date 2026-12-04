# ETS Product Requirements Document (PRD)
## Tag Token Ignition Scheme

---

## 1. Overview

The **Tag Token Ignition Scheme** defines how tags in the Ethereum Tag Service (ETS) are optionally converted into ERC-20 **Tag Coins**.

ETS operates independently as a global tagging registry. Tokenization is an **opt-in, permissionless layer** that allows any user to **ignite** a tag into a tradable asset.

> Tags exist first. Markets ignite second.

---

## 2. Goals

- Keep ETS core **simple and always functional**
- Enable **permissionless ignition** of any tag into a token
- Avoid unnecessary protocol complexity (no permanent new roles)
- Align incentives for:
  - tag creators
  - tag igniters
  - market participants
- Reduce likelihood of **pump-and-dump dynamics**

---

## 3. Non-Goals

- No requirement that every tag must have a token
- No auction system for tag ownership
- No ongoing royalties for tag igniters
- No centralized curation of which tags can become tokens

---

## 4. Key Concepts

### 4.1 Tag (ETS Core)
A unique string registered in ETS and used in tagging records.

### 4.2 Tag Coin
An ERC-20 token representing the economic layer of a tag.

- Deployed via **Clanker**
- Default supply (e.g. 100M tokens)
- Customizable emission schedule

### 4.3 Ignition
The act of converting an existing ETS tag into a Tag Coin.

- Permissionless
- One-time event per tag

---

## 5. Core Mechanism

### 5.1 Ignition Flow

1. Tag exists in ETS  
2. Tag has no associated Tag Coin  
3. User initiates ignition  
4. Clanker deploys ERC-20 Tag Coin  
5. Tag is permanently linked to Token  
6. Ignition event recorded in ETS graph  

---

### 5.2 Who Can Ignite?

- **Any user**
- No whitelist
- No minimum usage threshold required (MVP assumption)

---

### 5.3 One Tag → One Token

- Each tag can only be ignited **once**
- First ignition wins
- Immutable association: tag → token_address

---

## 6. Incentive Model

### 6.1 Tag Creator (Core Role)

- Ongoing share of tagging fees (lifetime)
- Attribution in ETS graph

---

### 6.2 Tag Igniter (One-Time Contributor)

- One-time allocation of Tag Coin supply
- No ongoing rights
- Recorded in graph

---

## 7. Token Emission Strategy

- Staggered release
- Not fully liquid at launch

---

## 8. Data Model

Tag entity includes:
- creator
- tokenAddress
- ignitedAt
- ignitedBy

---

## 9. UX Flow

- View tag
- If no token → “🔥 Ignite Tag Coin”
- Confirm → deploy → dashboard

---

## 10. Summary

Any tag can become a market — but only if someone ignites it.

**Tags become assets.  
But only when someone lights the match.**

import { Address, Bytes, BigInt as GraphBigInt } from "@graphprotocol/graph-ts";

// Account fixtures
export const CREATOR_ADDRESS = Address.fromString("0x1000000000000000000000000000000000000001");
export const TAGGER_ADDRESS = Address.fromString("0x2000000000000000000000000000000000000002");
export const CHANNEL_OWNER_ADDRESS = Address.fromString("0x3000000000000000000000000000000000000003");
export const CHANNEL_ADDRESS = Address.fromString("0x4000000000000000000000000000000000000004");
export const RELAYER_ADDRESS = Address.fromString("0x5000000000000000000000000000000000000005");
export const PLATFORM_ADDRESS = Address.fromString("0x6000000000000000000000000000000000000006");
export const ADMIN_ADDRESS = Address.fromString("0x7000000000000000000000000000000000000007");
export const ROUTER_PAYER_ADDRESS = Address.fromString("0x7100000000000000000000000000000000000008");

// Contract fixtures (align with Release defaults where relevant)
export const ETS_ADDRESS = Address.fromString("0x0AEE8705DF7fAaA63a76Cd82d7DF65143F086B2b");
export const ETS_ACCESS_CONTROLS_ADDRESS = Address.fromString("0x8F2431ed1FB43d268Aa944399C1a4A81099F82Ac");
export const ETS_TOKEN_ADDRESS = Address.fromString("0xBcDD17ae806CE6084d03BE783db94DEAc3B5dd7f");
export const ETS_TARGET_ADDRESS = Address.fromString("0xB3e4B9A789e1aB04a802599e2e20dA61c0761510");
export const WETH_ADDRESS = Address.fromString("0x4200000000000000000000000000000000000006");
export const CHANNEL_API_POLICY_ADDRESS = Address.fromString("0xC100000000000000000000000000000000000001");
export const CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS = Address.fromString("0xC200000000000000000000000000000000000002");

export const CLANKER_FACTORY_ADDRESS = Address.fromString("0x8000000000000000000000000000000000000008");
export const CLANKER_LP_LOCKER_ADDRESS = Address.fromString("0x9000000000000000000000000000000000000009");
export const TAG_COIN_ADDRESS = Address.fromString("0xAa0000000000000000000000000000000000000A");

// Chain context fixtures
export const DEFAULT_BLOCK_NUMBER = GraphBigInt.fromI32(19000000);
export const DEFAULT_BLOCK_TIMESTAMP = GraphBigInt.fromI32(1717171717);
export const DEFAULT_GAS_PRICE = GraphBigInt.fromString("25000000000");
export const DEFAULT_GAS_USED = GraphBigInt.fromI32(210000);
export const DEFAULT_BLOCK_HASH = Bytes.fromHexString(
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
);
export const DEFAULT_BLOOM = Bytes.fromHexString("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff");

// ETS core fixtures
export const DEFAULT_TAGGING_RECORD_ID = GraphBigInt.fromI32(9001);
export const SECONDARY_TAGGING_RECORD_ID = GraphBigInt.fromI32(9002);
export const DEFAULT_TARGET_ID = GraphBigInt.fromI32(501);
export const SECONDARY_TARGET_ID = GraphBigInt.fromI32(502);
export const DEFAULT_TAG_IDS: GraphBigInt[] = [
  GraphBigInt.fromI32(101),
  GraphBigInt.fromI32(205),
  GraphBigInt.fromI32(309),
];
export const DEFAULT_RECORD_TYPE = "bookmark";
export const DEFAULT_TAGGING_FEE = GraphBigInt.fromString("1000000000000000");

// Tag fixtures
export const DEFAULT_TAG_ID = GraphBigInt.fromI32(808);
export const DEFAULT_TAG_INPUT = "Layer 2 Sponsorship";
export const DEFAULT_TAG_DISPLAY = "Layer 2 Sponsorship";
export const DEFAULT_TAG_MACHINE_NAME = "layer-2-sponsorship";
export const DEFAULT_TAG_CREATED_AT = GraphBigInt.fromI32(1717171818);
export const DEFAULT_TAG_MIN_LENGTH = GraphBigInt.fromI32(2);
export const DEFAULT_TAG_MAX_LENGTH = GraphBigInt.fromI32(32);

// Target fixtures
export const DEFAULT_TARGET_URI = "https://ets.xyz/tag/layer-2-sponsorship";

// Target-data observation fixtures. DEFAULT_TARGET_DATA is the pinned
// ADR-002 "Generic web target" compact bytes (genericWebTargetMetadataBytes
// in packages/channel-api-types/src/targetDataFixtures.ts) and
// DEFAULT_TARGET_DATA_HASH is its pinned keccak256.
export const DEFAULT_TARGET_DATA_VERSION: i32 = 1;
export const DEFAULT_TARGET_DATA = Bytes.fromHexString(
  "0x7b22636f6e74656e74446967657374223a227a516d51366e4c4a766e3356387a57694d51614b386564557a354636753552557a6979747772355a5a653879586b65222c22636f6e74656e7454797065223a22746578742f68746d6c222c226465736372697074696f6e223a22412070726f746f636f6c20666f7220617474726962757461626c652c206f6e636861696e2074616767696e672e222c22696d616765223a22697066733a2f2f62616679626569676479727a74782f6578616d706c652e706e67222c226c616e6775616765223a22656e222c227075626c69736865644174223a22323032362d31302d32335430353a33303a30305a222c2273656d616e74696354797065223a2268747470733a2f2f736368656d612e6f72672f41727469636c65222c227469746c65223a22457468657265756d205461672053657276696365227d",
);
export const DEFAULT_TARGET_DATA_HASH = Bytes.fromHexString(
  "0xc584e70f0cbbb800de7b42517de0c92b0bb87f1c972fad78814e98afc709b315",
);

// Channel fixtures
export const DEFAULT_CHANNEL_NAME = "ETS Test Channel";

// Clanker / TagCoin fixtures
export const DEFAULT_TOKEN_IMAGE = "ipfs://image";
export const DEFAULT_TOKEN_NAME = "ETS Tag Coin";
export const DEFAULT_TOKEN_SYMBOL = "TAG";
export const DEFAULT_TOKEN_METADATA = "ipfs://metadata";
export const DEFAULT_TOKEN_CONTEXT =
  '{"interface":"ETS","platform":"Ethereum Tag Service","messageId":"808","id":"#layer-2-sponsorship"}';
export const DEFAULT_STARTING_TICK: i32 = 0;
export const DEFAULT_POOL_ID = Bytes.fromHexString(
  "0x2222222222222222222222222222222222222222222222222222222222222222",
);
export const DEFAULT_EXTENSIONS_SUPPLY = GraphBigInt.fromI32(0);
export const DEFAULT_EXTENSIONS: Address[] = [];

export const DEFAULT_TRANSFER_VALUE = GraphBigInt.fromString("1000000000000000000");

// Reward fixtures — four-slot layout matching onchain _rewardSlots order
// [creator, minter, channel, protocol] with 20/20/20/40 BPS split on a 1 ETH swap.
export const DEFAULT_REWARD_TOTAL_0 = GraphBigInt.fromString("1000000000000000000");
export const DEFAULT_REWARD_TOTAL_1 = GraphBigInt.fromI32(0);
export const DEFAULT_REWARDS_0: GraphBigInt[] = [
  GraphBigInt.fromString("200000000000000000"), // creator  (0.2 ETH)
  GraphBigInt.fromString("200000000000000000"), // minter   (0.2 ETH)
  GraphBigInt.fromString("200000000000000000"), // channel  (0.2 ETH)
  GraphBigInt.fromString("400000000000000000"), // protocol (0.4 ETH)
];
export const DEFAULT_REWARDS_1: GraphBigInt[] = [
  GraphBigInt.fromI32(0),
  GraphBigInt.fromI32(0),
  GraphBigInt.fromI32(0),
  GraphBigInt.fromI32(0),
];

// Transaction fixtures
export const CREATE_TX_HASH = Bytes.fromHexString("0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
export const UPDATE_TX_HASH = Bytes.fromHexString("0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
export const CORRECTION_TX_HASH = Bytes.fromHexString(
  "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
);
export const ROUTER_REQUEST_TX_HASH = Bytes.fromHexString(
  "0x1212121212121212121212121212121212121212121212121212121212121212",
);
export const CHANNEL_API_REQUEST_HASH = Bytes.fromHexString(
  "0x3434343434343434343434343434343434343434343434343434343434343434",
);
export const TAG_CREATE_TX_HASH = Bytes.fromHexString(
  "0xdddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
);
export const TAG_COIN_DEPLOY_TX_HASH = Bytes.fromHexString(
  "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
);
export const TAG_COIN_MINT_TX_HASH = Bytes.fromHexString(
  "0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd",
);
export const TOKEN_CREATED_TX_HASH = Bytes.fromHexString(
  "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
);
export const CLAIM_REWARDS_TX_HASH = Bytes.fromHexString(
  "0xabababababababababababababababababababababababababababababababab",
);

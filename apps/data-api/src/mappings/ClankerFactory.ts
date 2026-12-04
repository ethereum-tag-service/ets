import { JSONValueKind, json, log } from "@graphprotocol/graph-ts";
import { applyTokenizedState, createTagByPoolId } from "../entities/Tag";
import { TokenCreated } from "../generated/ClankerFactory/ClankerFactory";
import { Tag } from "../generated/schema";
import { TagCoinMetadata as TagCoinMetadataTemplate, TagCoin as TagCoinTemplate } from "../generated/templates";

const STRING_KIND = JSONValueKind.STRING;

/**
 * Handler for TokenCreated events from Clanker v4 factory
 * Enriches TAG with Clanker-specific data (poolId, uri) and creates tracking templates
 *
 * Event flow (Issue #557 Sequential Tag ID Architecture):
 * 1. ETSToken.createTag() emits TagCreated (status=REGISTERED, no coinAddress yet)
 * 2. Temporal Processor deploys coin via Clanker SDK
 * 3. ETSToken.mintTagCoin() emits TagCoinMinted (sets coinAddress, status=TOKENIZED)
 *    (legacy) ETSToken.setTagCoinAddress() emits TagCoinDeployed (sets coinAddress, status=TOKENIZED)
 * 4. Clanker factory emits TokenCreated (this handler adds poolId, uri, templates)
 *
 * This handler uses the tokenContext field to identify ETS tokens and extract tagId.
 * The context is set by the Temporal Processor when calling clanker.deploy():
 * {
 *   interface: "ETS",
 *   platform: "Ethereum Tag Service",
 *   messageId: tagId,  // The sequential tag ID
 *   id: machineName,   // e.g., "#bitcoin"
 * }
 *
 * This approach:
 * - Filters non-ETS tokens efficiently (check interface field)
 * - Works regardless of event ordering (uses tagId directly, not lookup)
 * - Creates templates for ERC-20 Transfer and UpdateImage tracking
 */
export function handleTokenCreated(event: TokenCreated): void {
  const coinAddress = event.params.tokenAddress;
  const tokenContext = event.params.tokenContext;

  log.info("Clanker TokenCreated event received for coin: {}, context length: {}", [
    coinAddress.toHexString(),
    tokenContext.length.toString(),
  ]);

  // Parse tokenContext JSON to check if this is an ETS token
  // Context format: { interface: "ETS", platform: "...", messageId: "tagId", id: "machineName" }
  if (tokenContext.length === 0) {
    log.debug("TokenCreated: empty context, skipping non-ETS token {}", [coinAddress.toHexString()]);
    return;
  }

  const contextResult = json.try_fromString(tokenContext);
  if (contextResult.isError) {
    log.debug("TokenCreated: failed to parse context JSON for {}", [coinAddress.toHexString()]);
    return;
  }

  const contextObj = contextResult.value.toObject();
  if (contextObj === null) {
    log.debug("TokenCreated: context is not an object for {}", [coinAddress.toHexString()]);
    return;
  }

  // Check if this is an ETS token by looking for interface: "ETS"
  const interfaceValue = contextObj.get("interface");
  if (interfaceValue === null || interfaceValue.kind !== STRING_KIND) {
    log.debug("TokenCreated: interface field missing or not a string for {}", [coinAddress.toHexString()]);
    return;
  }
  const interfaceStr = interfaceValue.toString();
  log.info("TokenCreated: interface value='{}', length={}, expected='ETS', expected_length=3", [
    interfaceStr,
    interfaceStr.length.toString(),
  ]);
  // Use includes() as a workaround for potential encoding issues
  if (!interfaceStr.includes("ETS")) {
    log.debug("TokenCreated: not an ETS token (interface='{}'), skipping {}", [
      interfaceStr,
      coinAddress.toHexString(),
    ]);
    return;
  }

  // Extract tagId from messageId field
  const messageIdValue = contextObj.get("messageId");
  if (messageIdValue === null || messageIdValue.kind !== STRING_KIND) {
    log.warning("TokenCreated: ETS token but missing/invalid messageId for {}", [coinAddress.toHexString()]);
    return;
  }

  const tagId = messageIdValue.toString();
  log.info("TokenCreated: identified ETS token, tagId={}, coin={}", [tagId, coinAddress.toHexString()]);

  // Load the Tag directly by ID
  const tag = Tag.load(tagId);
  if (tag === null) {
    // Tag not found - could be from SDK testing with invalid tagIds
    // Use log.warning (not log.error) to avoid halting the subgraph
    log.warning("TokenCreated: Tag not found for tagId={}, coin={} - skipping event", [
      tagId,
      coinAddress.toHexString(),
    ]);
    return;
  }

  // If coinAddress isn't set yet (TagCoinMinted/TagCoinDeployed hasn't fired), set it here
  // This handles the case where TokenCreated is indexed before TagCoinMinted/TagCoinDeployed
  // Use applyTokenizedState to avoid double-counting mintedTagCount
  if (tag.coinAddress === null) {
    applyTokenizedState(tag, coinAddress, event);
    log.info("TokenCreated: set coinAddress for tag (TagCoinMinted/TagCoinDeployed not yet indexed): tagId={}", [
      tagId,
    ]);
  }

  // Add Clanker-specific data
  tag.uri = event.params.tokenMetadata;

  // Store the Uniswap V4 pool ID for swap event filtering
  const poolId = event.params.poolId;
  tag.poolId = poolId;
  tag.save();

  // Create lookup entity for finding Tag by poolId
  createTagByPoolId(poolId, tag.id);

  // Instantiate TagCoin templates to track Transfer and UpdateImage events
  TagCoinTemplate.create(coinAddress);
  TagCoinMetadataTemplate.create(coinAddress);
  log.info("TagCoin templates created for {}", [coinAddress.toHexString()]);

  log.info("TAG {} enriched with Clanker data: poolId={}", [tag.id, poolId.toHexString()]);
}

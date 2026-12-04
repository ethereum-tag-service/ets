# Channel API Legacy ABI Cutover

Last updated: 2026-05-12

## Outcome

The Channel API v1 contract cutover removes the legacy `ETSChannel` tagging-record write ABI from the deployable surface:

- `applyTags((string,string[],string)[])`
- `replaceTags((string,string[],string)[])`
- `removeTags((string,string[],string)[])`
- `applyTagsFor((string,string[],string)[],address)`
- `applyTagsForMany((string,string[],string)[],address[])`
- `applyTagsForManyBestEffort((string,string[],string)[],address[],bytes32[])`

The retained channel write surface is the unified authorized path:

- `quoteAuthorizedRequest(request,payload)`
- `applyTags(request,payload,auth)`
- `replaceTags(request,payload,auth)`
- `removeTags(request,payload,auth)`

Direct self-writes use `IMPLICIT_SELF` attribution with an empty authorization bundle. Sponsored, router-funded, delegated, and asserted writes use the same three-argument entry points with policy-backed authorization.

## Release Gate

The external-consumer audit in `ets-1csp.37` found no external consumers that require a compatibility soak. The direct-removal path is therefore approved, and the conditional wrapper soak in `ets-1csp.42` remains deferred.

`ets-cli` has migrated to the unified envelope. Tagcaster is not a dependency of this cutover. It is an external app adapter: github.com/ethereum-tag-service/tagcaster.

## Operator Checks

Before promoting a deployment, verify:

- The generated `ETSChannel` ABI has no legacy selectors listed above.
- In-repo non-test callers do not submit the removed selectors.
- `ChannelApiPolicyPlugin` is installed on channels that need unified writes.
- `taggerModifyTags()` on `ETS.sol` remains available as the sovereignty escape hatch.

# Technical Debt Tracker

## Deprecations to Remove

None open.

## Future Improvements

None open.

---

## Resolved (verified 2026-11-24)

| Item | Resolution |
|------|------------|
| `AUCTION_ORACLE_ROLE` and `isAuctionOracle()` deprecation | Absent from `contracts/` and the interfaces. The `EVENT_PROCESSOR_ROLE` it was waiting on was itself removed in `ets-ount.6`, along with `isEventProcessor()` and every grant in the deployment scripts; ETS has no role for an offchain writer. |
| `require()` statements in `ETSAccessControls.sol` | No `require()` calls remain in `ETSAccessControls.sol`. |

---

## Notes
- Review this file quarterly
- Remove completed items after verification

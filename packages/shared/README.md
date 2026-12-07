# @ads/shared

Types and constants shared by every package. It has no I/O.

- Enums: `Platform`, `ChangeType`, `ProposalStatus`, `EntityLevel`, `ActorType`, `ErrorCode`
- `Money`: amounts in the account currency's major unit, plus converters (Google micros, Meta offset, TikTok direct)
- Interfaces: `PlatformReader` and `PlatformWriter` (see `docs/design/04-platform-adapters.md`)
- `Result<T, E>` helpers

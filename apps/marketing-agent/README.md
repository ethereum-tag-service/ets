# ETS Marketing & Distribution Agent

An automated content generation and signal harvesting system for the quiet construction phase.

## Installation

```bash
cd apps/marketing-agent
pnpm install
pnpm build
pnpm link  # Makes 'ets-md' command available globally
```

## Quick Start

```bash
# Initialize the system
ets-md init

# Check status
ets-md status

# Harvest signals and generate content
ets-md harvest

# Review and approve content
ets-md approve

# List queued content
ets-md queue list
```

## Commands

### `ets-md --help`
Show all available commands with descriptions.

### `ets-md status`
Display current system status, queue statistics, and rate limits.

### `ets-md harvest [options]`
Harvest signals from various sources and generate content.

Options:
- `-s, --source <type>` - Source to harvest (github|blockchain|all)
- `-d, --dry-run` - Preview without saving
- `-v, --verbose` - Show detailed signal information

### `ets-md approve [options]`
Review and approve queued content for publishing.

Options:
- `-a, --auto` - Auto-approve all content (use with caution)
- `-l, --limit <n>` - Review only N items (default: 10)

### `ets-md queue <subcommand>`
Manage the content queue.

Subcommands:
- `list` - List all queued content
  - `-s, --status <status>` - Filter by status
- `stats` - Show queue statistics
- `clear` - Clear old rejected content
  - `-d, --days <n>` - Clear items older than N days

### `ets-md config [key] [value]`
Manage configuration and settings.

Examples:
```bash
ets-md config                      # Show all config
ets-md config rateLimits.daily     # Get specific value
ets-md config rateLimits.daily 5   # Set value
```

### `ets-md generate [options]`
Generate standalone content without harvesting signals.

Options:
- `-v, --voice <voice>` - Voice to use (etsxyz|mikepaler)
- `-c, --count <n>` - Number of posts to generate

### `ets-md init`
Initialize data directories and default configuration.

## Architecture

### Signal Harvesters
- **GitHub**: Monitors commits, PRs, issues, releases
- **Blockchain**: (Coming soon) Contract events, on-chain activity
- **Development**: (Coming soon) Test results, deployments

### Voice Generators
- **@etsxyz**: Cryptic oracle voice for the protocol
- **@mikepaler**: (Coming soon) Builder's honest reflections

### Content Pipeline
1. **Harvest**: Collect signals from sources
2. **Generate**: Create content using voice generators
3. **Queue**: Store with rate limiting and deduplication
4. **Approve**: Human review and filtering
5. **Publish**: (Coming soon) Post to platforms

## Rate Limits

Default limits (configurable):
- Daily: 3 posts maximum
- Weekly: 10 posts maximum

Overflow content is saved separately when limits are reached.

## Configuration

Configuration is stored in `config/settings.json` after running `ets-md init`.

Key settings:
- `phase`: Current marketing phase
- `rateLimits`: Daily and weekly posting limits
- `voices`: Enable/disable and configure voices
- `harvesters`: Enable/disable signal sources
- `significanceThreshold`: Minimum score for harvesting

## Data Storage

Content is stored as JSON files in:
- `data/queue/` - Pending review
- `data/approved/` - Approved for publishing
- `data/published/` - Successfully published
- `data/rejected/` - Rejected content
- `data/overflow/` - Rate limit overflow

## Development

```bash
# Run in development mode
pnpm dev status

# Type checking
pnpm typecheck

# Clean build
pnpm clean && pnpm build
```

## Philosophy

Mad Max says: "Every signal, a potential story. Every story, a node in the network."

The system follows the quiet construction philosophy:
- Build in silence
- Speak in riddles
- Let curiosity drive discovery
- Quality over quantity

## Current Status

- ✅ CLI framework
- ✅ GitHub harvester
- ✅ @etsxyz voice generator
- ✅ Content queue with rate limiting
- ✅ Approval workflow
- ⏳ @mikepaler voice
- ⏳ Publishing to platforms (needs API keys)
- ⏳ Blockchain harvester
- ⏳ Development harvester
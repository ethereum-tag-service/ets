# Issue #553: Finalize ETS Explorer MVP

## Overview

```yaml
id: #553
status: NOT_STARTED
priority: HIGH
dependencies: ["#544"]
estimated: "4-6 weeks"
objective: "Transform Explorer from trading-focused dashboard to complete ETS protocol explorer surfacing both primitives: Hashtags AND Tagging Records"
architecture_change: "Add Channels section, detail pages for all entities, unified dashboard with both revenue streams"
blocks: ["Production-ready Explorer", "Public launch"]
design_reference: "ArScan (arscan.io) - dark theme, data-centric typography, metric cards with sparklines"
plan_file: ".claude/plans/linked-watching-toucan.md"
scope:
  - "Information architecture redesign (Tags, Channels, Users, Activity)"
  - "Visual design refresh with ArScan-inspired aesthetic"
  - "Collapsible sidebar navigation with icon/label toggle"
  - "Channels section (listing + detail pages) - publishers/curators framing"
  - "Tag detail pages with tagging records (tag-centric view)"
  - "User detail pages with unified activity and earnings"
  - "Dashboard unification showing trading + tagging metrics"
  - "Global search across tags, channels, users"
  - "Theming system with configurable accent colors per theme"
product_decisions:
  tagging_records_view: "Tag-centric (what content was tagged with #X)"
  channels_framing: "Publishers/Curators (creator economy, not technical)"
  dashboard: "Unified view showing both trading AND tagging metrics"
  detail_pages: "Dedicated pages (not modals) - shareable URLs, SEO"
design_direction:
  visual:
    - "Dark theme default, light theme supported"
    - "Configurable accent colors via CSS variables"
    - "Different accent colors for light vs dark mode"
    - "Monospace for addresses/hashes, sans-serif for labels"
  navigation:
    - "Collapsible sidebar (icon-only ↔ icon+label toggle)"
    - "Sections: Dashboard, Tags, Channels, Users, Activity"
  logo: "Text-only stylized 'ETS' (no icon/symbol)"
  patterns:
    - "Global search bar"
    - "Top-right protocol metrics (always visible)"
    - "Metric cards with sparkline charts"
    - "Activity feeds with 'View All' CTAs"
```

---

## Sub-Issues

### SUB_553.1: Information Architecture & Navigation Redesign ✅

```yaml
id: #553.1
status: COMPLETED
priority: HIGH
completion: 100
completed_date: 2025-12-20
dependencies: []
estimated: "2-3 days"
actual: "1 day"
type: "Planning/Design"
objective: "Define navigation structure, page hierarchy, and wireframes"
deliverables:
  - "✅ New navigation structure: Dashboard, Tags, Channels, Users, Activity"
  - "✅ Page routing hierarchy documented"
  - "✅ Data requirements per page defined"
  - "✅ Low-fidelity wireframes for key pages"
routes:
  - "/ - Dashboard"
  - "/tags - Tags listing"
  - "/tags/[address] - Tag detail (includes usage/records)"
  - "/channels - Channels listing"
  - "/channels/[address] - Channel detail"
  - "/users - Users listing/leaderboard"
  - "/users/[address] - User detail"
  - "/activity - Global tagging records feed (optional)"
output: "IA document + wireframes for review before visual design"
artifacts:
  - "apps/explorer/docs/INFORMATION-ARCHITECTURE.md"
```

### SUB_553.2: Visual Design & Component System

```yaml
id: #553.2
status: NOT_STARTED
priority: HIGH
completion: 0
dependencies: ["#553.1"]
estimated: "1 week"
type: "Design"
plugin: "/frontend-design"
objective: "Apply ArScan aesthetic to ETS Explorer with new component system"
deliverables:
  - "Collapsible navigation sidebar (icon-only ↔ icon+label toggle)"
  - "Text-only 'ETS' logo design (stylized, no icon/symbol)"
  - "Global search bar component"
  - "Metric cards with sparklines"
  - "Channel card (for grid/list views)"
  - "Tagging Record row (for activity feeds)"
  - "Tag detail hero section"
  - "User activity timeline"
  - "Revenue breakdown component (trading + tagging)"
  - "Theming system with CSS custom properties"
  - "Different accent colors per theme (configurable)"
design_reference:
  source: "ArScan (arscan.io)"
  theme: "Dark (#0a0a0a backgrounds)"
  accent: "Configurable via CSS variables, suggest options"
  typography: "Monospace for data, sans-serif for labels"
  metrics: "Large bold primary numbers"
  layout: "Generous whitespace, sparkline charts"
output: "Component designs + style guide + theming tokens"
```

### SUB_553.3: Dashboard Unification

```yaml
id: #553.3
status: NOT_STARTED
priority: HIGH
completion: 0
dependencies: ["#553.2"]
estimated: "3-4 days"
type: "Implementation"
objective: "Unified dashboard showing both trading AND tagging metrics"
deliverables:
  - "Persistent top bar with protocol metrics"
  - "Stats grid with both revenue streams (Trading: Volume, Trades, Fees; Tagging: Records, Tags Applied, Fees)"
  - "Sparkline charts in metric cards"
  - "Recent Activity feed (latest tagging records)"
  - "Trending tags + top creators sections"
files_to_modify:
  - "apps/explorer/components/Dashboard.tsx"
  - "apps/explorer/components/StatsCard.tsx (add sparkline support)"
  - "apps/explorer/hooks/useSubgraphData.ts (add tagging metrics queries)"
  - "apps/explorer/components/Navigation.tsx (sidebar redesign)"
files_to_create:
  - "apps/explorer/components/ActivityFeed.tsx"
  - "apps/explorer/components/TopBar.tsx"
new_queries:
  - "Platform tagging stats (taggingRecordCount, taggingFeesRevenueEth)"
  - "Recent tagging records (with target metadata)"
```

### SUB_553.4: Channels Section

```yaml
id: #553.4
status: NOT_STARTED
priority: HIGH
completion: 0
dependencies: ["#553.2"]
estimated: "3-4 days"
type: "Implementation"
objective: "Channels listing and detail pages (publishers/curators framing)"
deliverables:
  - "Channels listing page (/channels) with grid of channel cards"
  - "Channel detail page (/channels/[address]) with hero, tabs"
  - "Show: name, owner, tags published, records created, earnings"
  - "Filterable/sortable listing"
  - "Tabs on detail: Tags Published, Tagging Records, Earnings"
files_to_create:
  - "apps/explorer/pages/channels/index.tsx"
  - "apps/explorer/pages/channels/[address].tsx"
  - "apps/explorer/components/ChannelCard.tsx"
  - "apps/explorer/components/ChannelDetail.tsx"
subgraph_queries:
  - "All channels with stats"
  - "Single channel with related tags and records"
```

### SUB_553.5: Tag Detail Page & Records Integration

```yaml
id: #553.5
status: NOT_STARTED
priority: HIGH
completion: 0
dependencies: ["#553.2"]
estimated: "3-4 days"
type: "Implementation"
objective: "Tag detail page with tagging records (tag-centric usage view)"
deliverables:
  - "Tag detail page (/tags/[address])"
  - "Hero: tag name, creator, channel, created date, status"
  - "Trading stats: volume, trades, price chart (if available)"
  - "Usage section: 'Tagged Content' - list of tagging records"
  - "Each record shows: target (metadata preview), tagger, channel, timestamp"
  - "Earnings breakdown: creator earnings, channel earnings"
files_to_create:
  - "apps/explorer/pages/tags/[address].tsx"
  - "apps/explorer/components/TagDetail.tsx"
  - "apps/explorer/components/TaggingRecordRow.tsx"
  - "apps/explorer/components/TargetPreview.tsx"
subgraph_queries:
  - "Single tag with all stats"
  - "Tagging records for specific tag (with target metadata)"
```

### SUB_553.6: User Profile Enhancement

```yaml
id: #553.6
status: NOT_STARTED
priority: HIGH
completion: 0
dependencies: ["#553.2"]
estimated: "3-4 days"
type: "Implementation"
objective: "User detail page with unified activity and earnings across all roles"
deliverables:
  - "User detail page (/users/[address])"
  - "Hero: address, first seen, role badges (Creator, Tagger, Channel Owner)"
  - "Stats summary: tags created, records created, channels owned"
  - "Earnings breakdown: creator + channel + tagging fee revenue"
  - "Tabs: Created Tags, Tagging Records, Channels Owned, Trading Activity"
files_to_create:
  - "apps/explorer/pages/users/[address].tsx"
  - "apps/explorer/components/UserDetail.tsx"
  - "apps/explorer/components/UserActivityTabs.tsx"
subgraph_queries:
  - "Single user with all relationships"
  - "User's created tags, tagging records, channels, swaps"
```

### SUB_553.7: Global Search

```yaml
id: #553.7
status: NOT_STARTED
priority: MEDIUM
completion: 0
dependencies: ["#553.4", "#553.5", "#553.6"]
estimated: "2-3 days"
type: "Implementation"
objective: "Search across tags, users, and channels with typeahead"
deliverables:
  - "Search bar in top bar/header"
  - "Search across: tags (by name), users (by address), channels (by name/address)"
  - "Typeahead suggestions"
  - "Navigate to appropriate detail page on selection"
files_to_create:
  - "apps/explorer/components/GlobalSearch.tsx"
  - "apps/explorer/hooks/useSearch.ts"
```

---

## Progress Summary

| Sub-Issue | Status | Description |
|-----------|--------|-------------|
| 553.1 | ✅ COMPLETED | Information Architecture |
| 553.2 | ⏳ NOT_STARTED | Visual Design & Components |
| 553.3 | ⏳ NOT_STARTED | Dashboard Unification |
| 553.4 | ⏳ NOT_STARTED | Channels Section |
| 553.5 | ⏳ NOT_STARTED | Tag Detail Page |
| 553.6 | ⏳ NOT_STARTED | User Profile Enhancement |
| 553.7 | ⏳ NOT_STARTED | Global Search |

**Overall: 1/7 complete (14%)**

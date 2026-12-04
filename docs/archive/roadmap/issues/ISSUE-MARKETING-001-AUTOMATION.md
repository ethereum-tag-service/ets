# ISSUE #MARKETING-001: Marketing Agent Automation System

---
status: IN_PROGRESS
parent_epic: Marketing Distribution Roadmap
priority: HIGH
estimated_effort: 2-3 weeks
completion: 15
created_date: 2025-11-03
last_updated: 2025-11-03
---

## Overview

Build comprehensive marketing automation system to generate, queue, and publish content across multiple platforms using AI-driven agents that monitor technical signals and transform them into cultural artifacts.

## Context

The marketing track needs automated content generation to run parallel to product development without requiring constant manual intervention. The system should harvest signals from GitHub, blockchain, and development progress to create authentic, voice-consistent content that makes the protocol feel alive.

## Success Criteria

- [ ] Marketing agent app structure created and functional
- [ ] GitHub commit monitoring generating draft posts
- [ ] Content queue system with approval workflow
- [ ] Voice generators producing consistent output
- [ ] Publishing pipeline connected to social platforms
- [ ] 95%+ uptime for automation system
- [ ] Human-in-loop approval maintaining quality

## Sub-Issues

### SUB-M001.1: Marketing Agent App Structure
**Status**: COMPLETED
**Completion**: 100
**Completed Date**: 2025-11-01
**Duration**: 1 day

**Deliverables**:
- ✅ Decision to build as `/apps/marketing-agent`
- ✅ Architecture design documented in Master Document
- ✅ Technology stack chosen (Node.js, TypeScript, file-based queue initially)

---

### SUB-M001.2: GitHub Signal Harvester
**Status**: IN_PROGRESS
**Completion**: 40
**Estimated Duration**: 3 days
**Started Date**: 2025-11-02
**Blocks**: ["SUB-M001.3", "SUB-M001.4", "SUB-M001.5"]

**Deliverables**:
- [x] Design webhook/polling architecture
- [ ] Implement commit monitoring
- [ ] Parse commit messages for content
- [ ] Generate draft posts from commits
- [ ] Filter for interesting technical signals

**Current Task**: Implementing webhook receivers for GitHub events

---

### SUB-M001.3: Content Queue System
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["SUB-M001.2"]
**Estimated Duration**: 2 days

**Deliverables**:
- [ ] File-based queue structure
- [ ] Queue management CLI
- [ ] Duplicate detection
- [ ] Rate limiting logic (3/day, 10/week)
- [ ] Priority ordering

**Notes**: Start with file-based, migrate to database post-MVP

---

### SUB-M001.4: Voice Generator Implementation
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["SUB-M001.2"]
**Estimated Duration**: 3 days

**Deliverables**:
- [ ] @etsxyz voice generator (cryptic oracle)
- [ ] @mikepaler voice generator (honest builder)
- [ ] Tagcaster voice generator (utility focused)
- [ ] Paragraph blog formatter (long-form)
- [ ] Voice consistency testing

**Notes**: Voice guides already documented in Master Document

---

### SUB-M001.5: Publishing Pipeline
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["SUB-M001.3", "SUB-M001.4"]
**Estimated Duration**: 2 days
**Blocks**: ["Launch readiness"]

**Deliverables**:
- [ ] Twitter/X integration (via Typefully or API)
- [ ] Farcaster integration (via Neynar SDK)
- [ ] Paragraph blog integration
- [ ] Error handling and retry logic
- [ ] Publishing confirmation tracking

**Blockers**: Need API keys from user

---

## Technical Architecture

### System Components

1. **Signal Harvesters** (Input Layer)
   - GitHub webhook receiver
   - Blockchain event monitor
   - Development progress tracker

2. **Content Generators** (Processing Layer)
   - Voice-specific generators
   - Template engines
   - Content variation logic

3. **Queue System** (Storage Layer)
   - File-based initially
   - JSON structure for posts
   - Approval states

4. **Publishing Pipeline** (Output Layer)
   - Platform-specific adapters
   - Rate limiting
   - Confirmation tracking

### Data Flow

```
GitHub Events → Harvester → Generator → Queue → Approval → Publisher → Platforms
     ↓              ↓           ↓         ↓        ↓           ↓
   Webhook      Parse/Filter  Apply Voice  Store   Human CLI  Post & Track
```

## Dependencies

### Technical Dependencies
- GitHub API access (webhooks or polling)
- OpenAI/Claude API for content generation
- Platform APIs (Twitter, Farcaster, Paragraph)
- Local file system for queue (initially)

### External Dependencies
- API keys from user (blocking SUB-M001.5)
- Historical content archive (enhances SUB-M001.4)
- Voice calibration feedback (improves SUB-M001.4)

## Risk Analysis

### Risks
1. **Content Quality**: AI-generated content may feel inauthentic
   - Mitigation: Human-in-loop approval, extensive voice guides

2. **Platform API Changes**: Social platforms may change APIs
   - Mitigation: Adapter pattern, multiple platform support

3. **Rate Limiting**: Platforms may throttle posts
   - Mitigation: Built-in rate limits, queue management

4. **Voice Drift**: Voices may become inconsistent over time
   - Mitigation: Regular calibration, template library

## Related Issues

- **MARKETING-002**: Voice Implementation (dependent on SUB-M001.4)
- **MARKETING-003**: Content Archive (enhances voice training)
- **MARKETING-004**: Launch Campaign (requires completed automation)
- **Product #546**: Tagcaster (marketing will promote this)

## Notes

- Start simple with file-based queue, upgrade to database later
- Prioritize @etsxyz voice as it's the protocol's primary voice
- Consider adding Telegram/Discord in Phase 2
- Mad Max philosophy: "The automation should feel like the protocol itself is speaking"

## References

- Marketing Master Document: `/docs/marketing/MASTER-DOCUMENT.md`
- Marketing Roadmap: `/docs/marketing/MARKETING-ROADMAP.md`
- Voice Guides: Section 4-5 of Master Document
- Architecture: Section 7 of Master Document
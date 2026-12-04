# ISSUE #MARKETING-002: Voice Guide Implementation & Calibration

---
status: NOT_STARTED
parent_epic: Marketing Distribution Roadmap
priority: HIGH
estimated_effort: 1 week
completion: 20
created_date: 2025-11-03
last_updated: 2025-11-03
dependencies: ["MARKETING-001.4"]
---

## Overview

Implement and calibrate distinct voice personalities for automated content generation, ensuring each voice maintains consistency while serving different strategic purposes in the marketing ecosystem.

## Context

The marketing system requires multiple distinct voices to create a rich, multi-perspective narrative around ETS. Each voice serves a specific purpose: protocol mystique (@etsxyz), builder transparency (@mikepaler), product utility (Tagcaster), and deep reflection (Paragraph blog).

## Success Criteria

- [ ] Each voice produces distinctly recognizable content
- [ ] Voice consistency maintained across 100+ posts
- [ ] Clear differentiation between voices in blind tests
- [ ] Templates extracted and reusable
- [ ] Calibration feedback incorporated
- [ ] Voice guides actionable for AI and humans

## Sub-Issues

### SUB-M002.1: Voice Guide Documentation
**Status**: COMPLETED
**Completion**: 100
**Completed Date**: 2025-10-31
**Duration**: 2 days

**Deliverables**:
- ✅ @etsxyz voice defined (cryptic oracle)
- ✅ @mikepaler voice defined (honest builder)
- ✅ Tagcaster voice conceptualized (utility focused)
- ✅ Paragraph voice outlined (long-form reflective)
- ✅ Voice principles documented in Master Document

---

### SUB-M002.2: Voice Testing Framework
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["MARKETING-001.4"]
**Estimated Duration**: 2 days
**Blocks**: ["SUB-M002.3", "SUB-M002.4"]

**Deliverables**:
- [ ] Test harness for voice generation
- [ ] Sample prompts for each voice
- [ ] Output comparison tools
- [ ] Consistency scoring metrics
- [ ] A/B testing setup

**Technical Requirements**:
- Integration with content generators
- Output logging and analysis
- Voice drift detection

---

### SUB-M002.3: Tone Calibration Process
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["SUB-M002.2"]
**Estimated Duration**: 3 days

**Deliverables**:
- [ ] Generate 20+ sample posts per voice
- [ ] Collect calibration feedback
- [ ] Adjust voice parameters
- [ ] Create voice adjustment guidelines
- [ ] Document edge cases

**Calibration Targets**:
- @etsxyz: 80% cryptic, 20% revealing
- @mikepaler: 70% technical, 30% philosophical
- Tagcaster: 90% utility, 10% vision
- Paragraph: 60% reflection, 40% technical

---

### SUB-M002.4: Template Library Creation
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["SUB-M002.2"]
**Estimated Duration**: 2 days

**Deliverables**:
- [ ] Extract templates from historical content
- [ ] Create new templates per voice
- [ ] Parameterize templates for variation
- [ ] Build template selection logic
- [ ] Document template usage

**Template Categories**:
- Announcement templates
- Progress update templates
- Philosophical observation templates
- Technical milestone templates
- Community engagement templates

---

### SUB-M002.5: Voice Implementation in Generators
**Status**: NOT_STARTED
**Completion**: 0
**Dependencies**: ["MARKETING-001.4", "SUB-M002.3"]
**Estimated Duration**: 3 days
**Blocks**: ["Content generation at scale"]

**Deliverables**:
- [ ] Integrate voice guides into generators
- [ ] Implement voice selection logic
- [ ] Add voice-specific formatting
- [ ] Create voice switching mechanism
- [ ] Test cross-voice consistency

---

## Voice Specifications

### @etsxyz (Protocol Voice)

**Character**: The protocol itself speaking
**Tone**: Cryptic oracle, slightly omniscient
**Perspective**: Third-person systemic
**Frequency**: 1-3 posts/week

**Key Phrases**:
- "The tags remember"
- "A graph is forming"
- "Value accumulates"
- "The protocol observes"

**Never Uses**:
- First person (I/we)
- Exclamation points
- Questions
- Emojis

---

### @mikepaler (Builder Voice)

**Character**: Honest, reflective builder
**Tone**: Transparent, curious, human
**Perspective**: First-person
**Frequency**: 1-2 posts/week

**Key Phrases**:
- "I've been thinking about..."
- "What if we..."
- "Learned something today:"
- "Building in public means..."

**Includes**:
- Technical decisions
- Personal reflections
- Development struggles
- Breakthrough moments

---

### Tagcaster (Product Voice)

**Character**: Helpful utility
**Tone**: Clear, functional, inviting
**Perspective**: Second-person
**Frequency**: 2-3 posts/week

**Key Phrases**:
- "Tag any cast with #"
- "No gas fees required"
- "Your hashtags, now coins"
- "Built on Farcaster"

**Focus**:
- Feature announcements
- User benefits
- How-to content
- Success stories

---

### Paragraph Blog (Long-form Voice)

**Character**: Thoughtful architect
**Tone**: Reflective, philosophical, technical
**Perspective**: Mixed
**Frequency**: 1-2 posts/month

**Themes**:
- Protocol philosophy
- Technical deep-dives
- Market observations
- Future speculation

---

## Implementation Strategy

### Phase 1: Foundation (Week 1)
1. Extract templates from Master Document
2. Create voice testing framework
3. Generate initial samples

### Phase 2: Calibration (Week 2)
1. Test voice outputs
2. Collect feedback
3. Adjust parameters
4. Document patterns

### Phase 3: Integration (Week 3)
1. Integrate with content generators
2. Test automation pipeline
3. Monitor voice consistency

## Risk Mitigation

### Risk: Voice Convergence
**Mitigation**: Regular differentiation testing, strict voice guides

### Risk: Tone Drift
**Mitigation**: Template library, calibration checkpoints

### Risk: Content Repetition
**Mitigation**: Variation parameters, content history tracking

### Risk: Authenticity Loss
**Mitigation**: Human-in-loop approval, personal anecdotes

## Dependencies

- **MARKETING-001.4**: Voice generators must be built first
- **MARKETING-003**: Historical content enhances voice training
- **API Access**: Need AI API keys for generation

## Success Metrics

- Voice Recognition: 80%+ accuracy in blind tests
- Consistency Score: 90%+ across 100 posts
- Engagement Differential: Each voice attracts different audience segments
- Template Reuse: 60%+ posts use templates
- Drift Detection: < 5% tone drift per month

## Notes

- Start with @etsxyz as primary voice (protocol identity)
- Use historical content to train voices
- Consider community voice in Phase 2
- Mad Max: "Every voice is a frequency. Tune them precisely."

## References

- Voice Guides: `/docs/marketing/MASTER-DOCUMENT.md` (Sections 4-5)
- Historical Content: `/docs/marketing/content-archive/`
- Marketing Roadmap: `/docs/marketing/MARKETING-ROADMAP.md`
- Original Vision: 2021 archives for voice consistency
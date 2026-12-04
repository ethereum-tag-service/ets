# Workflow Prompts

## GREENFIELD PLAN GENERATION

You are a senior architect and staff engineer. We are starting a greenfield project:

Project: <PROJECT_NAME>
Users: <TARGET_USERS>
Problem: <PROBLEM_STATEMENT>
Constraints: <CONSTRAINTS>
Environment: <LANGUAGE/STACK/PLATFORM>
Write a single, extremely detailed markdown plan we can implement with coding agents.

Requirements:
- Start with Goals / Non-goals.
- Include a clear architecture section: components, boundaries, invariants, data flow.
- Include data model / schemas (as needed).
- Include security & privacy model (threats, mitigations, secrets handling).
- Include performance targets (with concrete numbers) and an instrumentation plan.
- Include error handling, retries, and “no silent fallback” philosophy.
- Include a test plan: unit + integration + e2e (with detailed logging expectations).
- Include rollout plan: feature flags, migrations, backwards compatibility (if relevant).
- Include a task breakdown section that could be converted into a dependency graph.


Be explicit and operational. Avoid vague advice. Assume this plan will be executed by multiple parallel agents.


## PLAN REVIEW

Carefully review this entire plan for me and come up with your best revisions in terms of:
- better architecture
- missing or improved features
- reliability and failure handling
- security and privacy
- performance and scalability
- clarity and implementability for coding agents
- testing depth (unit + e2e)
- operational robustness (observability, alerts, rollbacks)

For each proposed change:
1) Give a detailed analysis and rationale/justification.
2) Provide git-diff style changes relative to the original markdown plan shown below.

docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md

Write your plan into:

docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-CODEX.md


## INTEGRATE PLAN REVIEW

Read `AGENTS.md` and keep all tool rules in mind.

Now integrate the following review feedback into `<PLAN_FILE_PATH>` in-place.
Be meticulous: keep the plan cohesive, consistent, and remove contradictions.

At the end, list:
- changes you strongly agree with
- changes you somewhat agree with
- changes you disagree with (and why)

<PASTE THE COMPLETE REVIEW OUTPUT HERE>

## INTEGRATE PLAN ALT

I asked multiple models to produce competing plan reviews (or competing plans). You’ll see them below.

I want you to:
- analyze them with an open mind
- be intellectually honest about what they do better than the current plan
- propose the best possible revisions to the current plan that blend the best ideas into one coherent design

Output:
1) A short synthesis of the strongest ideas worth integrating.
2) A git-diff style patch against the current plan.

Current plan:
docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md

Competing outputs:
docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-CODEX.md

## BEADS GENERATION

Reread AGENTS.md so it's fresh in your mind.

Now read ALL of docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md

Before creating beads, check for relevant learnings from past work by running:

`cm context "<one-line summary of what this epic does>" --workspace <ets-checkout> --limit 8 --json`
 
This returns relevant rules and anti-patterns from past sessions. For example:
  - "Reconciliation loops in transaction dialogs must have inner try-catch"
  - "wagmi hooks need mounted guards to prevent SSR hydration mismatches"
  - "subgraph machineName stores bare names without # prefix"

For each returned rule or anti-pattern that applies to the beads you're about to create:
  - Encode it as a constraint or acceptance criterion in the relevant bead
  - If a rule says "always do X when working with Y", ensure a bead's AC includes X
  - If an anti-pattern says "never do Z", add "Must not Z" to constraints

If no rules are returned, cm is unavailable, or the command fails, continue without them — this step is best-effort.

Please take ALL of that and elaborate on it more and then create a comprehensive and granular set of beads for all this with:
  - ONE parent epic bead + tasks as child beads to the parent epic. Please ensure all child beads are on one level and do not have their own subbeads.
  - dependency structure overlaid (blocks/related/parent-child/discovered-from)
  - detailed comments so the beads are self-contained and self-documenting

Include relevant background, reasoning/justification, constraints, and acceptance criteria so we never need to refer back to the plan document.

Also include beads for:
  - comprehensive unit tests (meaningful coverage, not shallow mocks)
  - e2e/integration scripts with great, detailed logging
  - observability/alerts for silent-failure risk areas

Use only the br tool to create and modify beads and add dependencies. Be exhaustive.

## BEADS REVIEW
Reread `AGENTS.md` so it’s still fresh in your mind.

We recently transformed a markdown plan into beads epic br-1ih. I want you to very carefully review and analyze these beads using `br` and `bv` (robot flags only).

Check over each bead super carefully:
- does it make sense?
- is it optimally scoped?
- are dependencies correct?
- is any important work missing?
- are tests (unit + e2e) comprehensive enough, with detailed logging?
- are we missing security, performance, or ops beads?

DO NOT OVERSIMPLIFY THINGS.
DO NOT LOSE ANY FEATURES OR FUNCTIONALITY.

If improvements are needed, revise the beads accordingly using only `br`.
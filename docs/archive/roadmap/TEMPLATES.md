# Roadmap Templates

Templates for creating new epics and issues in ROADMAP.md.

## Epic Template

```yaml
### EPIC_XXX: Title
```yaml
id: #XXX
status: [NOT_STARTED|IN_PROGRESS|COMPLETED|SUSPENDED]
priority: [CRITICAL|HIGH|MEDIUM|LOW]
dependencies: [list of epic IDs]
estimated: "X-Y weeks"
actual: ""  # Set on completion
objective: "One-sentence goal"
architecture_change: "What's different after this"  # optional
completed_date: YYYY-MM-DD  # Set on completion
blocks_resolved: [list]  # Set on completion
```

## Sub-Issue Template

```yaml
##### SUB_XXX.Y: Title
```yaml
id: #XXX.Y
status: [NOT_STARTED|IN_PROGRESS|COMPLETED|DEFERRED]
priority: [CRITICAL|HIGH|MEDIUM|LOW]
completion: 0-100  # percentage
dependencies: [list of sub-issue IDs]
estimated: "X-Y days"
actual: ""  # Set on completion
deliverables:
  - "Thing 1"
  - "Thing 2"
completed_date: YYYY-MM-DD  # Only when status=COMPLETED
achievements: []  # Only on completion
artifacts: []  # Files/docs created, only on completion
```

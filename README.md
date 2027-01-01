# Cycling coach

A personal, phone-first training app: rolling 14-day plans built from research-backed sessions, sent to a Wahoo or Garmin via Intervals.icu, with post-ride debriefs and a blunt AI coach.

- Spec: `docs/superpowers/specs/2026-11-18-cycling-coach-design.md`
- Build plan: `docs/superpowers/plans/2026-11-18-cycling-coach-build-plan.md`
- Decisions: `docs/decisions.md`
- Evidence: `reports/Cycling training app evidence review.md`

## Develop

```
npm install
npm run check   # typecheck, lint, tests
```

`packages/core` is pure TypeScript with no I/O (session library, workout compiler; validator and metrics to follow) and runs in Node, the browser and Supabase Edge Functions.

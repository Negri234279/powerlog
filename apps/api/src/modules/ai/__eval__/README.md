# Planner evals

`sessions/` and `mesocycles/` measure each planner and compare two states of it;
`shared/` is what both use. The cases (`session-cases.ts`, `mesocycle-cases.ts`) are invented athletes; each says what a coach would
insist on. Every case goes through the app's own `SetPrescriber` or
`MesocycleDesigner`, so any change to
the prompt, the parser or the loads is what gets measured.

```bash
cd apps/api
ANTHROPIC_API_KEY=... pnpm ai:eval:sessions run base        # 3 runs of each case
# change the prompt, the context, the model...
ANTHROPIC_API_KEY=... pnpm ai:eval:sessions run nuevo
pnpm ai:eval:sessions compare base nuevo                    # no key needed
```

For blocks it is the same with `ai:eval:mesocycles`. It is slower (about 25 s a
block), and its cases choose from the whole seeded catalog (`shared/catalog.txt`).

Options for `run`: `--model`, `--provider`, `--runs`, `--case <name>`,
`--reserved`. Results and
the Markdown report go to `apps/api/out/ai-eval/` (git-ignored).

- The score weighs safety 50 %, fit to the athlete 30 % and progression 20 %.
- An unusable answer scores 0. A provider failure is left out.
- A difference smaller than the spread between runs is reported as a tie.
- Cases marked `reserved` stay out of the default run. Use `--reserved` to confirm
  an improvement, never to tune the prompt.
- `compare` scores both runs again with today's rules, so old results stay valid
  after a rule changes (not after a case's data changes).
- The report also says how much the weight moves between runs of the same case.
- Rules catch bad plans; they cannot tell a good plan from a great one.

# Real training

`sessions/real-outcomes.sql` says how accepted plans went once trained, by prompt
version and model. It only reads. Run it against any database with the app's schema:

```bash
docker exec -i <postgres> psql -U <user> -d <db> -f - < apps/api/src/modules/ai/__eval__/sessions/real-outcomes.sql
```

- `completadas_pct` / `falladas_pct`: sets marked done or failed, over the sets proposed.
- `corregidas_pct`: sets whose weight or reps someone changed after accepting.
- `rpe_real_menos_plan`: above 0, plans feel harder than intended; below 0, easier.
- `anterior` groups the plans from before versions were stored.

A refused proposal counts under the version that made it, and regenerating counts as
refusing. With few sessions the numbers say little: look at `series` first.

The version is `SESSION_PLAN_PROMPT_VERSION`. A spec fails when the prompt changes and
the version does not.

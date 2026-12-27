-- How accepted plans turned out once trained, by prompt version and model.
-- Read-only; see "Real training" in ../README.md for how to run and read it.
--
-- It joins the AI and workouts tables, which app code must never do: this is a
-- diagnostic run by hand. Sets are matched by position, so a set deleted or added
-- in the middle shows up as edits.
WITH resolved AS (
    SELECT id, session_id, model, prompt_version, status, updated_at
    FROM ai_plan_drafts
    WHERE status <> 'open'
),
decisions AS (
    SELECT prompt_version, model,
           count(*) AS proposals,
           count(*) FILTER (WHERE status = 'accepted') AS accepted
    FROM resolved
    GROUP BY prompt_version, model
),
-- A set planned twice belongs to the last plan accepted for it.
in_force AS (
    SELECT DISTINCT ON (s.entry_id, s."order")
           r.prompt_version, r.model, r.session_id,
           s.entry_id, s."order", s.planned_weight_kg, s.planned_reps,
           coalesce(s.rpe, 10 - s.rir) AS target_rpe
    FROM resolved r
    JOIN ai_plan_draft_sets s ON s.draft_id = r.id
    WHERE r.status = 'accepted'
    ORDER BY s.entry_id, s."order", r.updated_at DESC
),
trained AS (
    SELECT p.prompt_version, p.model,
           count(DISTINCT p.session_id) AS sessions,
           count(*) AS sets,
           count(*) FILTER (WHERE w.outcome = 'success') AS done,
           count(*) FILTER (WHERE w.outcome = 'failed') AS failed,
           count(*) FILTER (WHERE w.id IS NOT NULL AND (
               w.planned_weight_kg_min IS DISTINCT FROM p.planned_weight_kg
               OR w.planned_weight_kg_max IS DISTINCT FROM p.planned_weight_kg
               OR w.planned_reps_min IS DISTINCT FROM p.planned_reps
               OR w.planned_reps_max IS DISTINCT FROM p.planned_reps
           )) AS edited,
           avg(coalesce(w.rpe, 10 - w.rir) - p.target_rpe) AS rpe_gap,
           count(coalesce(w.rpe, 10 - w.rir) - p.target_rpe) AS rpe_sets
    FROM in_force p
    JOIN workout_sessions ws ON ws.id = p.session_id AND ws.status = 'completed'
    LEFT JOIN workout_sets w ON w.entry_id = p.entry_id AND w."order" = p."order"
    GROUP BY p.prompt_version, p.model
)
SELECT coalesce(d.prompt_version::text, 'anterior') AS version,
       d.model AS modelo,
       d.proposals::int AS propuestas,
       round(100.0 * d.accepted / d.proposals)::int AS aceptadas_pct,
       coalesce(t.sessions, 0)::int AS sesiones_entrenadas,
       coalesce(t.sets, 0)::int AS series,
       round(100.0 * t.done / t.sets)::int AS completadas_pct,
       round(100.0 * t.failed / t.sets)::int AS falladas_pct,
       round(100.0 * t.edited / t.sets)::int AS corregidas_pct,
       round(t.rpe_gap::numeric, 1)::float AS rpe_real_menos_plan,
       coalesce(t.rpe_sets, 0)::int AS series_con_rpe
FROM decisions d
LEFT JOIN trained t ON t.model = d.model AND t.prompt_version IS NOT DISTINCT FROM d.prompt_version
ORDER BY d.prompt_version DESC NULLS LAST, d.model;

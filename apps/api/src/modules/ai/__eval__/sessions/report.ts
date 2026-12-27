import type { PlanDraftSet } from '../../domain/entities/ai-plan-draft.entity'
import { type Comparison, type EvalRun, type Verdict, compareRuns, loadSpread, mean, scoresFor } from './compare-runs'
import type { SessionCase } from './session-cases'

const VERDICT: Record<Verdict, string> = { better: '🟢 mejor', worse: '🔴 peor', tie: '⚪ empate' }

const points = (score: number) => (score * 100).toFixed(0)
const signed = (delta: number) => `${delta >= 0 ? '+' : '−'}${Math.abs(delta * 100).toFixed(1)}`

export function summarise(run: EvalRun) {
    const valid = run.results.filter((result) => result.providerError === null)
    const costs = valid.flatMap((result) => (result.costUsd === null ? [] : [result.costUsd]))
    const names = [...new Set(valid.map((result) => result.caseName))]

    return {
        score: mean(names.map((name) => mean(scoresFor(run, name)))),
        answers: valid.length,
        retried: valid.filter((result) => result.rejections.length > 0).length,
        unusable: valid.filter((result) => result.plan === null).length,
        providerErrors: run.results.length - valid.length,
        // Partial sums would understate the bill, so an unpriced model has no total.
        costUsd: costs.length === valid.length ? costs.reduce((sum, cost) => sum + cost, 0) : null,
        loadSpread: loadSpread(run),
        seconds: mean(valid.map((result) => result.seconds)),
    }
}

/** How often each rule failed, as a count over the answers that were scored. */
export function failuresByRule(run: EvalRun): Map<string, number> {
    const counts = new Map<string, number>()
    for (const result of run.results) {
        for (const check of result.score?.checks ?? []) {
            if (!check.ok) counts.set(check.rule, (counts.get(check.rule) ?? 0) + 1)
        }
    }

    return counts
}

function formatSet(set: PlanDraftSet): string {
    const intensity = set.rpe !== null ? ` @${set.rpe}` : set.rir !== null ? ` RIR ${set.rir}` : ''
    const technique = set.technique
        ? ` + ${set.technique.kind} ${set.technique.segments
              .map((segment) => `${segment.plannedWeightKg ?? '='}×${segment.plannedReps ?? '—'}`)
              .join(' → ')}`
        : ''

    return `${set.plannedWeightKg ?? '—'} kg × ${set.plannedReps ?? '—'}${intensity}${technique}`
}

/** A cell of a Markdown table: one line, and no pipe of the model's own. */
const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

function planCell(run: EvalRun, testCase: SessionCase): string {
    const results = run.results.filter((result) => result.caseName === testCase.name)
    const result = results.find((entry) => entry.plan !== null)
    if (!result?.plan) return results[0]?.providerError ? 'error del proveedor' : 'sin plan válido'

    const { plan } = result
    const lines = testCase.context.exercises.flatMap((exercise) => [
        `**${exercise.name}**`,
        ...plan.sets.filter((set) => set.entryId === exercise.entryId).map(formatSet),
    ])

    return [...lines, '', `_${plan.rationale}_`].map(cell).join('<br>')
}

function problemsCell(run: EvalRun, caseName: string): string {
    const results = run.results.filter((result) => result.caseName === caseName)
    const problems = new Set(
        results.flatMap((result) => [
            ...(result.score?.checks ?? []).flatMap((check) => (check.detail ? [check.detail] : [])),
            ...result.rejections.map((reason) => `rechazada: ${reason}`),
        ]),
    )

    return problems.size === 0 ? 'nada' : [...problems].map(cell).join('<br>')
}

export function describeVerdict({ delta, margin, verdict }: Comparison): string {
    const range = Number.isFinite(margin)
        ? `margen de ruido ±${(margin * 100).toFixed(1)}`
        : 'faltan casos para saberlo'

    return `${VERDICT[verdict]}: ${signed(delta)} puntos (${range})`
}

/** The whole comparison as Markdown: verdict, numbers, and both plans side by side. */
export function renderReport(a: EvalRun, b: EvalRun, cases: readonly SessionCase[]): string {
    const comparison = compareRuns(a, b)
    const sa = summarise(a)
    const sb = summarise(b)
    const rulesA = failuresByRule(a)
    const rulesB = failuresByRule(b)
    const percent = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)} %`)
    const cost = (value: number | null) => (value === null ? '—' : `${value.toFixed(4)} $`)

    const lines = [
        `# ${b.label} frente a ${a.label}`,
        '',
        `**${describeVerdict(comparison)}**`,
        '',
        'La nota (0-100) solo mide reglas: detecta planes malos, no distingue uno bueno de uno excelente.',
        '',
        `| | ${a.label} | ${b.label} |`,
        '|---|---|---|',
        `| Modelo | ${a.model} | ${b.model} |`,
        `| Nota | ${points(comparison.a)} | ${points(comparison.b)} |`,
        `| Respuestas | ${sa.answers} | ${sb.answers} |`,
        `| Rechazadas al menos una vez | ${sa.retried} | ${sb.retried} |`,
        `| Sin plan válido | ${sa.unusable} | ${sb.unusable} |`,
        `| Errores del proveedor (no puntúan) | ${sa.providerErrors} | ${sb.providerErrors} |`,
        `| Variación del peso entre pasadas | ${percent(sa.loadSpread)} | ${percent(sb.loadSpread)} |`,
        `| Coste total | ${cost(sa.costUsd)} | ${cost(sb.costUsd)} |`,
        `| Segundos por plan | ${sa.seconds.toFixed(1)} | ${sb.seconds.toFixed(1)} |`,
        '',
        '## Reglas incumplidas',
        '',
        `| Regla | ${a.label} | ${b.label} |`,
        '|---|---|---|',
        ...[...new Set([...rulesA.keys(), ...rulesB.keys()])]
            .sort()
            .map((rule) => `| ${rule} | ${rulesA.get(rule) ?? 0} | ${rulesB.get(rule) ?? 0} |`),
        '',
        '## Por caso',
        '',
        `| Caso | ${a.label} | ${b.label} | |`,
        '|---|---|---|---|',
        ...comparison.cases.map(
            (entry) =>
                `| ${entry.caseName} | ${points(entry.a)} | ${points(entry.b)} | ${VERDICT[entry.verdict]} (${signed(entry.delta)}) |`,
        ),
    ]

    for (const entry of comparison.cases) {
        const testCase = cases.find((candidate) => candidate.name === entry.caseName)
        if (!testCase) continue
        lines.push(
            '',
            `### ${testCase.name}`,
            '',
            testCase.why,
            '',
            `| ${a.label} | ${b.label} |`,
            '|---|---|',
            `| ${planCell(a, testCase)} | ${planCell(b, testCase)} |`,
            `| **Fallos:** ${problemsCell(a, testCase.name)} | **Fallos:** ${problemsCell(b, testCase.name)} |`,
        )
    }

    return `${lines.join('\n')}\n`
}

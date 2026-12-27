// A manual CLI diagnostic (not app code): console output is the point, and it
// runs outside the DI container. See __eval__/README.md.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { AnthropicProviderClient } from '../../../../ai/anthropic.provider-client'
import { OpenAiProviderClient } from '../../../../ai/openai.provider-client'
import { type AiProvider, isAiProvider } from '../../../../shared/ai-provider'
import { type EvalRun, compareRuns } from './compare-runs'
import { describeVerdict, failuresByRule, renderReport, summarise } from './report'
import { runCase } from './run-case'
import type { EvalCase, EvalSuite } from './suite'

/**
 * The eval command line: measures one planner and compares two states of it. Results are saved by label, so the two sides can be different code:
 * run, change the prompt, run again under another label, compare.
 *
 * Outside CI on purpose: it spends the caller's API key.
 */
const OUT_DIR = join(process.cwd(), 'out/ai-eval')
const usage = (command: string) => `Uso:
  ${command} run <etiqueta> [--model claude-haiku-5-5] [--provider anthropic] [--runs 3] [--case nombre] [--reserved]
  ${command} compare <etiqueta A> <etiqueta B>`

const LABEL = /^[\w.-]+$/
/** Enough to finish soon without tripping a new account's rate limits. */
const CONCURRENCY = 12

function pathFor(name: string): string {
    if (!LABEL.test(name)) throw new Error(`"${name}": usa solo letras, números, punto, guion y guion bajo.`)

    return join(OUT_DIR, name)
}

/** Scores are worked out again, so runs from before a rule changed stay comparable. */
function loadRun<C extends EvalCase, P extends { rationale: string }>(
    suite: EvalSuite<C, P>,
    label: string,
): EvalRun<P> {
    const run = JSON.parse(readFileSync(pathFor(`${label}.json`), 'utf8')) as EvalRun<P>

    return {
        ...run,
        results: run.results.map((result) => {
            const testCase = suite.cases.find((candidate) => candidate.name === result.caseName)

            return testCase && result.plan ? { ...result, score: suite.score(testCase, result.plan) } : result
        }),
    }
}

function apiKeyFor(provider: AiProvider): string {
    const variable = provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'
    // eslint-disable-next-line no-process-env -- a standalone CLI, not app code under DI.
    const key = process.env[variable]
    if (!key) throw new Error(`Falta ${variable} en el entorno.`)

    return key
}

async function run<C extends EvalCase, P extends { rationale: string }>(
    suite: EvalSuite<C, P>,
    label: string,
    options: { model: string; provider: string; runs: number; only: string | undefined; reserved: boolean },
): Promise<void> {
    const file = pathFor(`${label}.json`)
    const { provider, model, runs, only, reserved } = options
    if (!isAiProvider(provider)) throw new Error(`Proveedor desconocido: ${provider}`)
    if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs debe ser un entero mayor que 0.')
    const cases = suite.cases.filter((testCase) =>
        only ? testCase.name === only : (testCase.reserved ?? false) === reserved,
    )
    if (cases.length === 0) {
        throw new Error(`No hay ningún caso "${only}". Casos: ${suite.cases.map((c) => c.name).join(', ')}`)
    }

    const apiKey = apiKeyFor(provider)
    const client = provider === 'anthropic' ? new AnthropicProviderClient() : new OpenAiProviderClient()
    const queue = Array.from({ length: runs }, () => cases).flat()
    const result: EvalRun<P> = { label, model, createdAt: new Date().toISOString(), results: [] }
    console.log(`${cases.length} casos × ${runs} pasadas con ${model}`)

    await Promise.all(
        Array.from({ length: CONCURRENCY }, async () => {
            for (let next = queue.shift(); next; next = queue.shift()) {
                const answer = await runCase(suite, next, { client, model, apiKey })
                result.results.push(answer)
                const score =
                    answer.providerError ?? (answer.score ? (answer.score.total * 100).toFixed(0) : 'sin plan')
                console.log(`  ${next.name}: ${score}${answer.rejections.length > 0 ? ' (con rechazo)' : ''}`)
            }
        }),
    )

    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(file, JSON.stringify(result, null, 2))

    const summary = summarise(result, suite.topLoads)
    const cost = summary.costUsd === null ? 'coste desconocido' : `${summary.costUsd.toFixed(4)} $`
    console.log(
        `\nNota ${(summary.score * 100).toFixed(1)} · ${summary.retried}/${summary.answers} con rechazo · ` +
            `${summary.unusable} sin plan · ${summary.providerErrors} errores del proveedor · ${cost} · ` +
            `${summary.seconds.toFixed(1)} s por plan` +
            (summary.loadSpread === null ? '' : ` · el peso varía un ${(summary.loadSpread * 100).toFixed(1)} %`),
    )
    for (const [rule, count] of [...failuresByRule(result)].sort((x, y) => y[1] - x[1])) {
        console.log(`  ${count}×  ${rule}`)
    }
    console.log(`\nGuardado en ${file}`)
}

function compare<C extends EvalCase, P extends { rationale: string }>(
    suite: EvalSuite<C, P>,
    labelA: string,
    labelB: string,
): void {
    const a = loadRun(suite, labelA)
    const b = loadRun(suite, labelB)
    const file = pathFor(`${labelA}-vs-${labelB}.md`)
    writeFileSync(file, renderReport(suite, a, b))
    console.log(`${labelB} frente a ${labelA}: ${describeVerdict(compareRuns(a, b))}\nInforme en ${file}`)
}

async function main<C extends EvalCase, P extends { rationale: string }>(suite: EvalSuite<C, P>): Promise<void> {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            model: { type: 'string', default: 'claude-haiku-5-5' },
            provider: { type: 'string', default: 'anthropic' },
            runs: { type: 'string', default: '3' },
            case: { type: 'string' },
            reserved: { type: 'boolean', default: false },
        },
    })
    const [command, first, second] = positionals

    if (command === 'run' && first) {
        return run(suite, first, {
            model: values.model,
            provider: values.provider,
            runs: Number(values.runs),
            only: values.case,
            reserved: values.reserved,
        })
    }
    if (command === 'compare' && first && second) return compare(suite, first, second)

    throw new Error(usage(suite.command))
}

export function runCli<C extends EvalCase, P extends { rationale: string }>(suite: EvalSuite<C, P>): void {
    main(suite).catch((error: unknown) => {
        // Message only: a provider error object may carry the request, key included.
        console.error(error instanceof Error ? error.message : 'Error desconocido')
        process.exit(1)
    })
}

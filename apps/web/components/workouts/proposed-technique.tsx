'use client'

import type { Units } from '@/lib/units'
import { formatPlannedSegments, type ProposedTechnique, techniqueFromAi } from '@/lib/workouts/set-technique'
import { TechniqueBadge } from './technique-badge'

/** The high-intensity technique the AI proposes for a set, inside its line. */
export function ProposedTechniqueLine({ technique, units }: { technique: ProposedTechnique | null; units: Units }) {
    const planned = techniqueFromAi(technique)
    if (!technique || !planned) return null

    // Without kilos the share of the main load is what tells a drop from the rest.
    const shares = technique.segments
        .filter((segment) => segment.plannedWeightKg === null && segment.loadPct !== null)
        .map((segment) => `${segment.loadPct}%`)

    return (
        <span className="inline-flex flex-wrap items-baseline gap-x-2">
            <TechniqueBadge kind={technique.kind} />
            <span>
                → {formatPlannedSegments(planned, units)}
                {shares.length > 0 ? ` (${shares.join(' → ')})` : ''}
            </span>
        </span>
    )
}

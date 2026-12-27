'use client'

import { useTranslations } from 'next-intl'

import type { TechniqueKind } from '@/lib/workouts/set-technique'

/** Names the technique of a high-intensity set next to its marks. */
export function TechniqueBadge({ kind }: { kind: string }) {
    const t = useTranslations('workouts')

    return (
        <span className="inline-block whitespace-nowrap rounded-full bg-amber/10 px-2 py-0.5 align-middle font-sans text-[10px] leading-normal text-amber">
            {t(`technique.${kind as TechniqueKind}`)}
        </span>
    )
}

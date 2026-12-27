import { useState, useSyncExternalStore } from 'react'

import { todayLocalIso } from '@/lib/format-date'

/** Check for a new day when the app is brought back to the front, and every
 *  minute in case it is simply left open past midnight. */
function onMaybeNewDay(check: () => void): () => void {
    const timer = setInterval(check, 60_000)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)

    return () => {
        clearInterval(timer)
        document.removeEventListener('visibilitychange', check)
        window.removeEventListener('focus', check)
    }
}

/**
 * Today as YYYY-MM-DD, kept current. An installed app is rarely reloaded: read
 * the date once on mount and it is still Tuesday on Wednesday.
 */
export function useToday(): string {
    return useSyncExternalStore(onMaybeNewDay, todayLocalIso, todayLocalIso)
}

/**
 * State for a date input that starts on today, and follows it until the user
 * picks a day. `reset` goes back to following.
 */
export function useDateFromToday(): { date: string; setDate: (date: string) => void; reset: () => void } {
    const today = useToday()
    const [picked, setPicked] = useState<string | null>(null)

    return { date: picked ?? today, setDate: setPicked, reset: () => setPicked(null) }
}

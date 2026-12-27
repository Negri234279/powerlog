let lastKey = 0

/** Identifies a draft row on screen; never sent to the API. A counter rather than
 *  `crypto.randomUUID`, which browsers only offer over HTTPS or on localhost and
 *  so crashed the editors when opened by LAN address. */
export function newKey(): string {
    lastKey += 1
    return `draft-${lastKey}`
}

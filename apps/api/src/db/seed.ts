import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

import { env, isDev } from '../config/env'
import * as schema from '../database/schema'
import { Argon2PasswordHasher } from '../modules/auth/infrastructure/crypto/argon2-password-hasher'
import { seedDemoData } from './seed-demo-data'

/**
 * `pnpm db:seed` — demo data for local development. Only creates the demo
 * accounts that are missing. Refuses to run outside dev: the password is public.
 */
const DEMO_PASSWORD = 'Powerlog123!'

async function run(): Promise<void> {
    // APP_ENV defaults to dev, so NODE_ENV has to agree before we trust it.
    if (!isDev || env.NODE_ENV === 'production') {
        throw new Error(`refusing to seed demo accounts (APP_ENV=${env.APP_ENV}, NODE_ENV=${env.NODE_ENV})`)
    }

    const pool = new Pool({ connectionString: env.DATABASE_URL })
    try {
        const passwordHash = await new Argon2PasswordHasher().hash(DEMO_PASSWORD)
        const result = await seedDemoData(drizzle(pool, { schema }), { passwordHash, now: new Date() })

        if (result.created.length === 0) {
            console.log('[seed] demo accounts already exist — nothing to do.')
            return
        }
        console.log(`[seed] created ${result.created.length} users and ${result.sessions} workout sessions.`)
        console.log(`[seed] log in with ${result.created.join(', ')} · password: ${DEMO_PASSWORD}`)
    } finally {
        await pool.end()
    }
}

run().catch((error: unknown) => {
    console.error('[seed] failed:', error)
    process.exit(1)
})

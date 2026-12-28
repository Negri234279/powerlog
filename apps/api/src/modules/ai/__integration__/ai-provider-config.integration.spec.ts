import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import * as schema from '../../../database/schema'
import { AiProviderConfigMother } from '../../../../tests/mothers/ai'
import { DrizzleAiProviderConfigRepository } from '../infrastructure/persistence/repositories/drizzle-ai-provider-config.repository'

const NOW = new Date('2026-03-01T00:00:00.000Z')

let container: StartedPostgreSqlContainer
let pool: Pool
let configs: DrizzleAiProviderConfigRepository

beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start()
    pool = new Pool({ connectionString: container.getConnectionUri() })
    const db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: './drizzle' })
    configs = new DrizzleAiProviderConfigRepository(db)
}, 120_000)

afterAll(async () => {
    await pool?.end()
    await container?.stop()
})

describe('DrizzleAiProviderConfigRepository (integration)', () => {
    it('keeps the model chosen for each task on a provider that was already saved', async () => {
        const config = AiProviderConfigMother.anthropic({ model: 'claude-haiku-5-5' })
        await configs.save(config)
        const stored = () => configs.findByUserAndProvider(config.userId, 'anthropic')

        config.setTaskModel('session_plan', 'claude-opus-5-6', NOW)
        config.setTaskModel('mesocycle', 'claude-sonnet-5-6', NOW)
        await configs.save(config)

        expect((await stored())?.modelFor('session_plan')).toBe('claude-opus-5-6')
        expect((await stored())?.modelFor('mesocycle')).toBe('claude-sonnet-5-6')

        config.setTaskModel('session_plan', null, NOW)
        await configs.save(config)

        expect((await stored())?.modelFor('session_plan')).toBe('claude-haiku-5-5')
    })
})

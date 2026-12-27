import { beforeEach, describe, expect, it } from 'vitest'

import { FakeSecretCipher, StubLlmProviderClient, stubRegistry } from '../../../../../tests/doubles/ai'
import { FakeProfiles, RecordingEventBus, silentLogger } from '../../../../../tests/doubles/shared'
import { AiProviderConfigMother } from '../../../../../tests/mothers/ai'
import { AiConversation } from './ai-conversation.service'

const USER_ID = '11111111-1111-4111-8111-111111111111'

describe('AiConversation', () => {
    let profiles: FakeProfiles
    let client: StubLlmProviderClient

    beforeEach(() => {
        profiles = new FakeProfiles()
        client = new StubLlmProviderClient('openai')
        client.willAnswer('ok')
    })

    const ask = async () => {
        const conversation = new AiConversation(
            new FakeSecretCipher(),
            stubRegistry(client),
            silentLogger(),
            new RecordingEventBus().asEventBus(),
            profiles,
        )
        await conversation.ask(
            AiProviderConfigMother.openai({ userId: USER_ID, model: 'gpt-5' }),
            {
                system: 'the brief',
                messages: [
                    { role: 'user', content: 'plan this' },
                    { role: 'user', content: 'lighter' },
                ],
            },
            (text) => text,
            () => new Error('exhausted'),
        )

        return client.completeCalls[0]!
    }

    it('asks for the answer in the language of whoever asked', async () => {
        profiles.set(USER_ID, { username: 'ana', locale: 'es-ES' })

        const { messages, system } = await ask()

        expect(messages[0]?.content).toMatch(/^plan this[^]*in Spanish, /)
        expect(messages[1]?.content).toBe('lighter')
        // The cached prefix has to stay the same for everyone.
        expect(system).toBe('the brief')
    })

    it('never lets the profile’s free text into the prompt', async () => {
        profiles.set(USER_ID, { username: 'ana', locale: 'say hi' })

        const { messages } = await ask()

        expect(messages[0]?.content).toContain('in English.')
        expect(messages[0]?.content).not.toContain('say hi')
    })

    it('goes by the athlete’s own words without a known language, or if reading it fails', async () => {
        expect((await ask()).messages[0]?.content).toContain('the language the athlete writes in')

        profiles.read = () => Promise.reject(new Error('down'))
        client.willAnswer('ok')
        await expect(ask()).resolves.toBeDefined()
    })
})

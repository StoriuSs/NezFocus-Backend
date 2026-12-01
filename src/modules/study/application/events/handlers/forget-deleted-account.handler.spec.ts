import { Logger } from '@nestjs/common'
import { AccountDeletedEvent } from '@/modules/users'
import { FocusSessionRepositoryPort } from '../../../domain'
import { ForgetDeletedAccountHandler } from './forget-deleted-account.handler'

function setUp(forget: () => Promise<void>) {
    const sessions = { forgetAccount: jest.fn(forget) }
    const handler = new ForgetDeletedAccountHandler(sessions as unknown as FocusSessionRepositoryPort)
    return { sessions, handle: () => handler.handle(new AccountDeletedEvent('giang', true)) }
}

describe('ForgetDeletedAccountHandler (REQ-AUTH-09, D-105)', () => {
    it('deletes the study time of an account deleted for good', async () => {
        const { sessions, handle } = setUp(async () => undefined)
        await handle()
        expect(sessions.forgetAccount).toHaveBeenCalledWith('giang')
    })

    it('logs a failure rather than throw: the sweep has already answered', async () => {
        const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
        const { handle } = setUp(async () => Promise.reject(new Error('Postgres is down')))

        await expect(handle()).resolves.toBeUndefined()

        expect(error).toHaveBeenCalled()
        error.mockRestore()
    })
})

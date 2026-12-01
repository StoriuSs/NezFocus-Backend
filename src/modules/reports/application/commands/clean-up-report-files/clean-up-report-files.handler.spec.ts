import { reportWorld } from '../../report-test-world.shared-spec'
import { CleanUpReportFilesCommand } from './clean-up-report-files.command'
import { CleanUpReportFilesHandler } from './clean-up-report-files.handler'

describe('CleanUpReportFilesHandler (D-264)', () => {
    it('deletes the copies whose target went with its server, and forgets only those deleted', async () => {
        const world = reportWorld()
        world.reports.orphanFiles.mockResolvedValue(['reports/t1/f1', 'reports/t1/avatar'])
        world.files.delete.mockImplementation(async (key: string) => {
            if (key.endsWith('avatar')) throw new Error('storage down')
        })
        jest.spyOn(console, 'error').mockImplementation(() => undefined)

        const deleted = await new CleanUpReportFilesHandler(world.reports, world.files).execute(
            new CleanUpReportFilesCommand(new Date())
        )

        expect(deleted).toBe(1)
        expect(world.reports.forgetFiles).toHaveBeenCalledWith(['reports/t1/f1'])
    })
})

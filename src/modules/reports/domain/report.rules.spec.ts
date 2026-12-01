import { ReportRuleError } from './errors/report.errors'
import { nextReportDay, reportDayOf } from './report-day.rules'
import { decideReport, planResolution, reportDescription, sees, statusOf } from './report.rules'

const rule = (run: () => unknown) => {
    try {
        run()
    } catch (error) {
        return error instanceof ReportRuleError ? error.details.rule : String(error)
    }
    return 'none'
}

describe('reportDescription (REQ-SAFE-01, R15, R16)', () => {
    it("keeps a message's reasons for messages and a profile's for profiles", () => {
        expect(reportDescription('message', 'cheating', null)).toBeNull()
        expect(reportDescription('profile', 'impersonation', null)).toBeNull()
        expect(rule(() => reportDescription('message', 'impersonation', null))).toBe('reason_invalid')
        expect(rule(() => reportDescription('profile', 'cheating', null))).toBe('reason_invalid')
    })

    it('trims; asks for one with "other"; takes 500 characters at most', () => {
        expect(reportDescription('message', 'scam', '  Đòi chuyển khoản trước.  ')).toBe('Đòi chuyển khoản trước.')
        expect(reportDescription('message', 'scam', '   ')).toBeNull()
        expect(rule(() => reportDescription('message', 'other', '  '))).toBe('description_required')
        expect(reportDescription('profile', 'other', 'x'.repeat(500))).toHaveLength(500)
        expect(rule(() => reportDescription('profile', 'other', 'x'.repeat(501)))).toBe('description_too_long')
    })
})

describe('planResolution (D-260)', () => {
    it('takes "ignore" alone', () => {
        expect(planResolution('message', [{ type: 'ignore' }])).toEqual([{ type: 'ignore' }])
        expect(rule(() => planResolution('message', [{ type: 'ignore' }, { type: 'delete_message' }]))).toBe(
            'actions_invalid'
        )
        expect(rule(() => planResolution('message', []))).toBe('actions_invalid')
    })

    it('puts the deletion first and one thing done to the person after, as the result reads (R14)', () => {
        expect(planResolution('message', [{ type: 'timeout', seconds: 3600 }, { type: 'delete_message' }])).toEqual([
            { type: 'delete_message' },
            { type: 'timeout', seconds: 3600 }
        ])
        expect(rule(() => planResolution('message', [{ type: 'kick' }, { type: 'ban', deleteMessageDays: 0 }]))).toBe(
            'actions_invalid'
        )
        expect(rule(() => planResolution('message', [{ type: 'delete_message' }, { type: 'delete_message' }]))).toBe(
            'actions_invalid'
        )
    })

    it('deletes no profile', () => {
        expect(rule(() => planResolution('profile', [{ type: 'delete_message' }]))).toBe('actions_invalid')
        expect(planResolution('profile', [{ type: 'kick' }])).toEqual([{ type: 'kick' }])
    })

    it('says ignored or actioned', () => {
        expect(statusOf([{ type: 'ignore' }])).toBe('dismissed')
        expect(statusOf([{ type: 'delete_message' }])).toBe('actioned')
    })
})

describe('sees (D-112)', () => {
    const binh = { userId: 'binh', channelIds: ['hoi-dap'] }

    it('never shows one a report about themselves', () => {
        expect(sees(binh, { userId: 'binh', channelId: 'hoi-dap' })).toBe(false)
        expect(sees(binh, { userId: 'binh', channelId: null })).toBe(false)
    })

    it("shows a message's report only to who views its channel; a profile's to every receiver", () => {
        expect(sees(binh, { userId: 'khanh', channelId: 'hoi-dap' })).toBe(true)
        expect(sees(binh, { userId: 'khanh', channelId: 'bi-mat' })).toBe(false)
        expect(sees(binh, { userId: 'lan', channelId: null })).toBe(true)
    })
})

describe('the day a report counts against (REQ-SAFE-01)', () => {
    it("is the reporter's own day, which ends at their midnight", () => {
        const late = new Date('2026-12-01T16:59:00Z')
        expect(reportDayOf(late, 'Asia/Ho_Chi_Minh')).toBe('2026-12-01')
        expect(reportDayOf(late, 'UTC')).toBe('2026-12-01')
        expect(nextReportDay(late, 'Asia/Ho_Chi_Minh')).toEqual(new Date('2026-12-01T17:00:00Z'))
    })
})

describe('decideReport (R9, D-264)', () => {
    it('adds nothing for one who reported the open target, joins it for another', () => {
        expect(decideReport({ reporterIds: ['phong'] }, 'phong', true)).toBe('duplicate')
        expect(decideReport({ reporterIds: ['phong'] }, 'chi', false)).toBe('add')
    })

    it('opens a target only with its copy made', () => {
        expect(decideReport(null, 'phong', true)).toBe('open')
        expect(decideReport(null, 'phong', false)).toBe('copy_first')
    })
})

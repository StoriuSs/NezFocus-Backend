import { anStudyDays, LEFT_MS, roomSessionTimes, ROUND_ONE_SECONDS, streakOf, uuidV7At } from './demo-world'

/**
 * The demo world keeps the story's numbers (D-262, README › Câu chuyện
 * 21:47): the landing page's words and screenshots say them, so a change
 * here must not slip one.
 */
describe('the demo world', () => {
    const days = anStudyDays()
    const minutes = (day: { room: number; solo: number }) => day.room + day.solo

    it('has An on a streak of 6 days, 14 at the longest', () => {
        expect(streakOf(days)).toEqual({ current: 6, longest: 14 })
    })

    it('counts 39 minutes today, and round 2 adds the 6 since it began: 45', () => {
        const anchor = Date.UTC(2026, 9, 18, 14, 47)
        const { phaseStartedAt } = roomSessionTimes(anchor)
        expect(minutes(days[0])).toBe(39)
        expect(minutes(days[0]) * 60 + Math.floor((anchor - phaseStartedAt) / 1000)).toBe(45 * 60 + 18)
    })

    it('runs the room in round 2 with 18:42 left, since 36:18 before', () => {
        const anchor = Date.UTC(2026, 9, 18, 14, 47)
        const { startedAt, phaseStartedAt, phaseEndsAt } = roomSessionTimes(anchor)
        expect(phaseEndsAt - anchor).toBe(LEFT_MS)
        expect(phaseEndsAt - phaseStartedAt).toBe(25 * 60_000)
        expect(anchor - startedAt).toBe((36 * 60 + 18) * 1000)
        expect(ROUND_ONE_SECONDS).toBe(25 * 60)
    })

    it('sums to 4 h 35 over the story week and to 86 hours in all', () => {
        const week = days.slice(0, 7).reduce((sum, day) => sum + minutes(day), 0) + 6
        expect(week).toBe(4 * 60 + 35)
        expect(days.reduce((sum, day) => sum + minutes(day), 0)).toBe(86 * 60)
    })

    it('makes ids in the order of their times', () => {
        const ids = [3, 1, 2].map((offset) => uuidV7At(Date.UTC(2026, 9, 18) + offset))
        expect([...ids].sort()).toEqual([ids[1], ids[2], ids[0]])
        expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    })
})

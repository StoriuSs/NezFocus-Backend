import { RateLimitRule, RateLimitState } from '@/shared/types/rate-limit.type'

/** Counts the reports of each person per day of their own time zone (REQ-SAFE-01); RateLimiter in production. */
export interface ReportLimitPort {
    /** Count one. */
    hit(rule: RateLimitRule, subject: string): Promise<RateLimitState>
    /** Take back one count: a report that turned out to be nothing new, or refused. */
    release(rule: RateLimitRule, subject: string): Promise<void>
}

export const REPORT_LIMIT = Symbol('ReportLimitPort')

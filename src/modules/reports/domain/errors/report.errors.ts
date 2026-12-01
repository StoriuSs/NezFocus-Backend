import { DomainError } from '@/shared/domain/domain-error'

/** What is wrong with a report or with how a moderator handles one: `data.rule` says which. */
export type ReportRule =
    /** A reason the kind does not have (a profile reported for cheating). */
    | 'reason_invalid'
    /** "Khác" with no description (REQ-SAFE-01). */
    | 'description_required'
    /** Over 500 characters. */
    | 'description_too_long'
    /** One's own message or profile (spec 11 S-MOD-05). */
    | 'own_target'
    /** A system message: no one wrote it. */
    | 'system_message'
    /** Not "ignore" alone, nor at most a deletion and one thing done to the person; a deletion of a profile. */
    | 'actions_invalid'

/** A report or a handling that breaks a rule: 422 `VALIDATION_ERROR` with `data.rule`, as servers' moderation rules. */
export class ReportRuleError extends DomainError {
    readonly kind = 'unprocessable'
    readonly errorKey = 'VALIDATION_ERROR'
    readonly details: { rule: ReportRule }

    constructor(rule: ReportRule) {
        super(`Report rule broken: ${rule}`)
        this.details = { rule }
    }
}

/**
 * Nothing to report or to handle that the person may know of: a message
 * deleted, of a channel they cannot see, of a DM; someone not in the server;
 * a target they do not see (NFR-SEC-05).
 */
export class ReportTargetNotFoundError extends DomainError {
    readonly kind = 'not_found'
    readonly errorKey = 'NOT_FOUND'

    constructor(what: string) {
        super(`Nothing to report or handle: ${what}`)
    }
}

/** No one in the server would see this report (D-113): the dialog says so and offers to block. */
export class ReportNoRecipientError extends DomainError {
    readonly kind = 'conflict'
    readonly errorKey = 'REPORT_NO_RECIPIENT'

    constructor() {
        super('No one in the server may see this report')
    }
}

/** Who closed a target first, when and how, for the one who came second (REPORT-EDGE `resolved-during-dialog`). */
// A type, not an interface: DomainError takes details as a record only with an index signature.
export type ResolvedFirst = {
    resolvedById: string | null
    resolvedAt: string
    via: string
    actions: { type: string; seconds?: number; deleteMessageDays?: number }[]
}

/** Someone else handled it first (REQ-SAFE-01): 409 with who, when and what. */
export class ReportAlreadyResolvedError extends DomainError {
    readonly kind = 'conflict'
    readonly errorKey = 'REPORT_ALREADY_RESOLVED'

    constructor(readonly details: ResolvedFirst) {
        super('This report was already handled')
    }
}

/** The day's 20 reports are used up (REQ-SAFE-01): 429 with `data.reason = "reports"`, `Retry-After` up to the reporter's midnight. */
export class ReportLimitError extends DomainError {
    readonly kind = 'rate_limited'
    readonly errorKey = 'RATE_LIMIT_EXCEEDED'
    readonly details = { reason: 'reports' }

    constructor(readonly retryAfterSeconds: number) {
        super(`Too many reports today. Try again in ${retryAfterSeconds} seconds.`)
    }
}

/** Someone who no longer receives the server's reports, or may not handle them now (timed out). */
export class ReportForbiddenError extends DomainError {
    readonly kind = 'forbidden'
    readonly errorKey = 'FORBIDDEN'

    constructor() {
        super('Not allowed to see or handle the reports of this server')
    }
}

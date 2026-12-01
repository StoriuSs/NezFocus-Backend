import { ReportRuleError } from './errors/report.errors'

/*
 * The rules of reports (REQ-SAFE-01, D-112 → D-114, D-264): what may be
 * reported for which reason, what a moderator may do with one, and who sees
 * which. Pure functions over plain data.
 */

/** What a target is about: a message in a channel of the server, or a member's profile there. */
export type ReportTargetKind = 'message' | 'profile'

/** SRS 7.2: open → dismissed (ignored) / actioned (something done), never back. */
export type ReportTargetStatus = 'open' | 'dismissed' | 'actioned'

export type ReportReason =
    | 'spam'
    | 'cheating'
    | 'harassment'
    | 'sensitive'
    | 'scam'
    | 'offensive_profile'
    | 'impersonation'
    | 'other'

/** The reasons for a message, in the dialog's order (spec 11 S-MOD-05, R16). */
export const MESSAGE_REASONS: readonly ReportReason[] = ['spam', 'cheating', 'harassment', 'sensitive', 'scam', 'other']

/** The reasons for a profile, about its content only (R15). */
export const PROFILE_REASONS: readonly ReportReason[] = ['offensive_profile', 'impersonation', 'spam', 'other']

export const ALL_REASONS: readonly ReportReason[] = [...new Set([...MESSAGE_REASONS, ...PROFILE_REASONS])]

/** At most 20 reports a day of the reporter's own time zone (REQ-SAFE-01). */
export const REPORTS_PER_DAY = 20

/** A report's description: at most 500 characters, required with "other". */
export const DESCRIPTION_MAX_LENGTH = 500

/**
 * The description kept for a report: trimmed, empty is none. The reason
 * must be one of the kind's; "other" needs a description.
 */
export function reportDescription(
    kind: ReportTargetKind,
    reason: ReportReason,
    typed: string | null | undefined
): string | null {
    const reasons = kind === 'message' ? MESSAGE_REASONS : PROFILE_REASONS
    if (!reasons.includes(reason)) throw new ReportRuleError('reason_invalid')
    const description = typed?.trim() ?? ''
    if (description.length > DESCRIPTION_MAX_LENGTH) throw new ReportRuleError('description_too_long')
    if (reason === 'other' && description === '') throw new ReportRuleError('description_required')
    return description === '' ? null : description
}

/** One thing a moderator does with a target (D-260): ignore it, or any of the others, together. */
export type ReportAction =
    | { type: 'ignore' }
    | { type: 'delete_message' }
    | { type: 'timeout'; seconds: number }
    | { type: 'kick' }
    | { type: 'ban'; deleteMessageDays: number }

/** What is done to the person reported, if anything. */
export type PersonAction = Extract<ReportAction, { type: 'timeout' | 'kick' | 'ban' }>

/**
 * Where a target was closed (D-114): on the Reports page, by deleting the
 * message in its channel, or with the recent messages of a ban.
 */
export type ResolvedVia = 'report' | 'channel' | 'ban'

/** How a target was closed: where, and what was done, in order. */
export interface Resolution {
    via: ResolvedVia
    actions: ReportAction[]
}

const PERSON_ACTIONS = new Set(['timeout', 'kick', 'ban'])

export const isPersonAction = (action: ReportAction): action is PersonAction => PERSON_ACTIONS.has(action.type)

/**
 * The actions a moderator asked for, checked and in the order the result
 * reads ("đã xóa tin và tạm khóa 1 giờ"): either "ignore" alone, or deleting
 * the message (a message target only), what is done to the person (one at
 * most), or both.
 */
export function planResolution(kind: ReportTargetKind, asked: ReportAction[]): ReportAction[] {
    if (asked.length === 0) throw new ReportRuleError('actions_invalid')
    if (asked.some((action) => action.type === 'ignore')) {
        if (asked.length > 1) throw new ReportRuleError('actions_invalid')
        return [{ type: 'ignore' }]
    }
    const deletes = asked.filter((action) => action.type === 'delete_message')
    const person = asked.filter(isPersonAction)
    if (deletes.length > 1 || person.length > 1 || deletes.length + person.length !== asked.length) {
        throw new ReportRuleError('actions_invalid')
    }
    if (deletes.length > 0 && kind !== 'message') throw new ReportRuleError('actions_invalid')
    return [...deletes, ...person]
}

/** Ignored, or something done. */
export const statusOf = (actions: ReportAction[]): Exclude<ReportTargetStatus, 'open'> =>
    actions.some((action) => action.type === 'ignore') ? 'dismissed' : 'actioned'

/** Who receives a server's reports, and the channels they view (D-112, D-264): what they see of the queue. */
export interface ReportViewer {
    userId: string
    /** The channels of the server they view: a message's report shows only to those who view its channel. */
    channelIds: string[]
}

/** Where a target is, as far as who may see it goes. */
export interface TargetPlace {
    userId: string
    channelId: string | null
}

/**
 * Whether a viewer sees a target (D-112): never one about themselves, and
 * one about a message only when they view its channel.
 */
export function sees(viewer: ReportViewer, target: TargetPlace): boolean {
    if (target.userId === viewer.userId) return false
    return target.channelId === null || viewer.channelIds.includes(target.channelId)
}

/** What a new report does (REQ-SAFE-01, R9): nothing, join the open target, open one, or ask for the copy first. */
export type ReportDecision = 'duplicate' | 'add' | 'open' | 'copy_first'

/**
 * Decided under the server's lock with what it holds now: one who reported
 * the open target already adds nothing; another joins it; with none open, a
 * target opens, if its copy was made (else the copy must be made first).
 */
export function decideReport(
    open: { reporterIds: string[] } | null,
    reporterId: string,
    copied: boolean
): ReportDecision {
    if (open) return open.reporterIds.includes(reporterId) ? 'duplicate' : 'add'
    return copied ? 'open' : 'copy_first'
}

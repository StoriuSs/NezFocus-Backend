import {
    ReportReason,
    ReportTargetKind,
    ReportTargetStatus,
    ReportViewer,
    Resolution,
    ResolvedVia
} from '../report.rules'

/** A person as the copy keeps them: as shown when reported, the picture a copy of its own (D-264). */
export interface SnapshotPerson {
    id: string
    /** Null for an account deleted or waiting to be then (D-182). */
    username: string | null
    displayName: string | null
    /** The copy's key under `reports/<target id>/`; null without a picture. */
    avatarKey: string | null
    /** The picture's own key then: whether it changed since ("Hồ sơ đã thay đổi sau khi báo cáo"). */
    avatarSourceKey: string | null
}

/** A file of a reported message, its keys those of the copies (D-259). */
export interface SnapshotFile {
    id: string
    filename: string
    size: number
    contentType: string
    storageKey: string
    thumbnailKey: string | null
    width: number | null
    height: number | null
}

/** A reported message as it was (REQ-SAFE-01): its text, the people it names, its files, its author. */
export interface MessageSnapshot {
    kind: 'message'
    author: SnapshotPerson
    content: string
    mentionUsers: { id: string; username: string | null; displayName: string | null }[]
    files: SnapshotFile[]
    createdAt: Date
    editedAt: Date | null
}

/** A reported profile as it was (R15): the person and their bio. */
export interface ProfileSnapshot {
    kind: 'profile'
    person: SnapshotPerson
    bio: string | null
}

export type ReportSnapshot = MessageSnapshot | ProfileSnapshot

/** One person's report of a target. */
export interface ReportRecord {
    id: string
    reporterId: string
    reason: ReportReason
    description: string | null
    createdAt: Date
}

/** A target with its copy and its reports, oldest first. */
export interface ReportTargetRecord {
    id: string
    serverId: string
    kind: ReportTargetKind
    /** Whom it is about. */
    userId: string
    channelId: string | null
    messageId: string | null
    snapshot: ReportSnapshot
    status: ReportTargetStatus
    resolvedById: string | null
    resolvedAt: Date | null
    resolution: Resolution | null
    /** When it was first reported. */
    createdAt: Date
    reports: ReportRecord[]
}

/** What a report is about: a message, or one member's profile in a server. */
export type ReportAbout = { kind: 'message'; messageId: string } | { kind: 'profile'; serverId: string; userId: string }

/** A target to open with the first report of a thing, its files already copied. */
export interface NewReportTarget {
    id: string
    serverId: string
    kind: ReportTargetKind
    userId: string
    channelId: string | null
    messageId: string | null
    snapshot: ReportSnapshot
    /** The keys of its copied files, kept apart so they are deleted after it (D-264). */
    fileKeys: string[]
}

/** One person's report, to add to the open target of a thing or to open one with. */
export interface NewReport {
    reporterId: string
    reason: ReportReason
    description: string | null
}

/** What came of a report (REQ-SAFE-01, D-113). */
export type ReportOutcome =
    /** The reporter had reported it already while open: nothing new, not counted. */
    | { kind: 'duplicate'; targetId: string }
    /** Added to the open target of the thing. */
    | { kind: 'added'; targetId: string }
    /** A new target opened with it; `firstFor`, the receivers who saw no open target before it (D-113). */
    | { kind: 'opened'; targetId: string; firstFor: string[] }
    /** No open target to join, and none given to open: the thing must be copied first. */
    | { kind: 'gone' }

/** A target closed with a deleted message (D-114), and whom to tell. */
export interface ClosedTarget {
    id: string
    serverId: string
    kind: ReportTargetKind
    userId: string
    channelId: string | null
    snapshot: ReportSnapshot
    reporterIds: string[]
}

/**
 * What a claim found (D-264): it is the claimer's now, or was closed already
 * (each with the target as it is after, its reports all there), or it is gone.
 */
export type ClaimResult = { kind: 'claimed' | 'closed'; target: ReportTargetRecord } | { kind: 'missing' }

/**
 * The reports module's tables. Each write takes the server's lock for the
 * queue's rules (one open target per thing, D-113's first report), or the
 * target's row for handling it.
 */
export interface ReportRepositoryPort {
    /** The open target of a thing, with who reported it; null if none. */
    openTargetOf(about: ReportAbout): Promise<{ id: string; reporterIds: string[] } | null>

    /**
     * Under the server's lock: a reporter who reported the thing while open
     * reports nothing new; else the report joins the open target of the
     * thing, or opens `target` with it (none given: `gone`). Opening one
     * tells which of `receivers` saw no open target before (D-113).
     */
    report(
        serverId: string,
        about: ReportAbout,
        target: NewReportTarget | null,
        report: NewReport,
        receivers: ReportViewer[]
    ): Promise<ReportOutcome>

    /** The target, with its reports; null if there is none. */
    findTarget(id: string): Promise<ReportTargetRecord | null>

    /** Open targets the viewer sees, oldest first report first, after `afterId` (D-260: 20 at a time). */
    openPage(
        serverId: string,
        viewer: ReportViewer,
        afterId: string | null,
        limit: number
    ): Promise<{ items: ReportTargetRecord[]; more: boolean }>

    /** Closed targets the viewer sees, the last closed first, by page number (C-40, D-260). */
    closedPage(
        serverId: string,
        viewer: ReportViewer,
        page: number,
        limit: number
    ): Promise<{ items: ReportTargetRecord[]; total: number }>

    /** Of these servers, those with an open target: where to count (GET /me/report-counts). */
    serversWithOpen(serverIds: string[]): Promise<string[]>

    /** How many open targets of the server the viewer sees. */
    countOpen(serverId: string, viewer: ReportViewer): Promise<number>

    /**
     * Closes an open target for `by`, before what is done is done (D-264): a
     * second moderator finds it closed. `resolution` says what is about to be
     * done. Under the server's lock, so a report joining it either is in it
     * or opens a new target.
     */
    claim(id: string, by: string, resolution: Resolution, at: Date): Promise<ClaimResult>

    /**
     * Opens again a target `by` claimed whose action was refused; when a new
     * report opened another target of the thing meanwhile, its reports join
     * that one instead and it goes (D-264).
     */
    release(id: string, by: string): Promise<void>

    /** Writes what was in the end done with a claimed target (a message gone before its deletion). */
    settle(id: string, resolution: Resolution): Promise<void>

    /**
     * Closes the open targets of these messages, deleted by a moderator in
     * their channel or with a ban's recent messages (D-114), each with
     * "delete_message"; none about `by` themselves. What was closed.
     */
    closeOfMessages(messageIds: string[], by: string | null, via: ResolvedVia, at: Date): Promise<ClosedTarget[]>

    /** Up to `limit` keys of copied files whose target is gone (its server removed for good). */
    orphanFiles(limit: number): Promise<string[]>

    /** Forgets these files, deleted from storage. */
    forgetFiles(keys: string[]): Promise<void>
}

export const REPORT_REPOSITORY = Symbol('ReportRepositoryPort')

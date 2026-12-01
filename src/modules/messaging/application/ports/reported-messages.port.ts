/** A person as a reported message shows them: its author, or someone its text names (D-171, D-182). */
export interface ReportedPerson {
    id: string
    /** Null for an account deleted or waiting to be (D-182). */
    username: string | null
    displayName: string | null
    /** The stored picture's key; the application turns it into an address. */
    avatarKey: string | null
}

/** One file of a reported message, by its key in storage (REQ-MSG-04). */
export interface ReportedFile {
    id: string
    filename: string
    size: number
    contentType: string
    storageKey: string
    thumbnailKey: string | null
    /** An image's size, upright; null for any other file. */
    width: number | null
    height: number | null
}

/** A message as a report keeps it (REQ-SAFE-01): what it said and showed when reported. */
export interface ReportedMessage {
    id: string
    channelId: string
    type: 'regular' | 'system'
    /** Null on a system message. */
    author: ReportedPerson | null
    content: string
    /** The people its <@id> tokens name, as they are now. */
    mentionUsers: ReportedPerson[]
    files: ReportedFile[]
    editedAt: Date | null
    createdAt: Date
}

/** What became of a reported message since: edited, or gone (deleted, or removed with its channel). */
export interface ReportedMessageState {
    id: string
    editedAt: Date | null
    deleted: boolean
}

/** A file's read links, as the chat gives them (REQ-MSG-04): they end after an hour. */
export interface ReportedFileView {
    id: string
    filename: string
    size: number
    contentType: string
    width: number | null
    height: number | null
    url: string
    downloadUrl: string
    thumbnailUrl: string | null
}

/**
 * Reported Messages Port: what this module offers reports (REQ-SAFE-01,
 * D-112, D-264), answered from its own tables and with its own rules for
 * links: the message to keep a copy of, what became of it since, and links
 * to the copies of its files, read as the chat reads its own.
 */
export interface ReportedMessagesPort {
    /** The message, not deleted; null if there is none or it was deleted. */
    messageOf(messageId: string): Promise<ReportedMessage | null>

    /** One state per id asked; a message removed for good with its channel is deleted. */
    statesOf(messageIds: string[]): Promise<ReportedMessageState[]>

    /** Links to these files, in order, as the chat signs its own (shown in the browser or saved, by type). */
    fileViews(files: ReportedFile[]): Promise<ReportedFileView[]>
}

export const REPORTED_MESSAGES = Symbol('ReportedMessagesPort')

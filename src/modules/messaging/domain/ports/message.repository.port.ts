import type { StoredEmbed } from '../embed.rules'
import { MessageMentions } from '../mention.rules'
import type { MessageFile } from './attachment.repository.port'

/** Who wrote a message, as the chat shows them. */
export interface MessageAuthor {
    id: string
    /** Null once the account's personal data is erased (REQ-AUTH-09): the chat says "deleted account". */
    username: string | null
    displayName: string | null
    /** The stored picture's key; the application turns it into an address. */
    avatarKey: string | null
}

/**
 * The message a reply answers, as its reply line shows it (C-10 `reply`).
 * Once that message is deleted, only its id is left: the line says "the
 * original message was deleted" (REQ-MSG-05).
 */
export interface RepliedMessage {
    id: string
    /** Null once deleted. */
    author: MessageAuthor | null
    /** Empty once deleted. */
    content: string
    deleted: boolean
    /** The roles it mentions in effect and the people its tokens name, as on a message; none once deleted (D-171). */
    mentionRoleIds: string[]
    mentionUsers: MessageAuthor[]
    /** Its files: how many, and how many images (the line says "sent an image" when there is no text). */
    files: { count: number; images: number }
}

/** A message as the chat reads it. */
export interface MessageRecord {
    id: string
    channelId: string
    type: 'regular' | 'system'
    /** Null on a system message (D-168). */
    author: MessageAuthor | null
    content: string
    /** What a system message reports, and whom it is about (D-168); null on a regular one. */
    systemEvent: string | null
    systemData: Record<string, unknown> | null
    /** The message this one answers; null if none, or if that one was removed for good with its channel. */
    replyTo: RepliedMessage | null
    /** In the channel's pins (REQ-MSG-07): the same for everyone, so events carry it. */
    pinned: boolean
    /**
     * Whom a system message is about (`systemData.userId`, D-168), read like
     * an author (names null once erased, REQ-AUTH-09); null on a regular message, or one naming no one.
     */
    systemUser: MessageAuthor | null
    /**
     * The people a system message names together (`systemData.userIds`: those
     * a task's reminder is for, D-95), in order, read like authors; an id of
     * no account is left out. Empty on any other message.
     */
    systemUsers: MessageAuthor[]
    /** @everyone, in effect (REQ-MSG-03). */
    mentionEveryone: boolean
    /** Whom @here reached as it was sent (D-166): the client marks the message for them (REQ-MSG-09). */
    mentionHereUserIds: string[]
    /** The roles mentioned in effect, in the order written (schema). */
    mentionRoleIds: string[]
    /**
     * The people its <@id> tokens name, in the order written, read as they
     * are now (D-171): anyone the text names, whether or not they could
     * see the channel; an id of no account is left out.
     */
    mentionUsers: MessageAuthor[]
    /** Its files, in the order sent (REQ-MSG-04); none once deleted. */
    attachments: MessageFile[]
    /** Its link previews in the order of their links, those taken away included (REQ-MSG-11, D-266); none once deleted. */
    embeds: StoredEmbed[]
    editedAt: Date | null
    createdAt: Date
}

/** A message found by id, deleted or not: a reply may still answer a deleted one (REQ-MSG-05). */
export interface StoredMessage extends MessageRecord {
    deleted: boolean
}

export interface NewMessage {
    channelId: string
    authorId: string
    content: string
    nonce: string
    /** A regular message of the same channel, checked by the application (the database cannot, schema). */
    replyToId: string | null
    /** Decided by the application (`decideMentions`), those who cannot see the channel left out. */
    mentions: MessageMentions
    /**
     * Files the application found the author may send (`canAttach`), in the
     * order they go in the message. Taken with it only if no other message
     * took one meanwhile: else nothing is saved and AttachmentNotFoundError
     * names those.
     */
    attachmentIds: string[]
}

/**
 * Where a history page starts (SRS 5.1, D-48), ids compared as times
 * (UUIDv7, ARCHITECTURE 2.4):
 * - `latest`: the newest messages;
 * - `before` / `after`: strictly older / newer than that id;
 * - `around`: that id and the messages on both sides of it, whether or not
 *   it still exists (a link to a deleted message opens near where it was).
 */
export type MessageCursor =
    | { kind: 'latest' }
    | { kind: 'before'; id: string }
    | { kind: 'after'; id: string }
    | { kind: 'around'; id: string }

/** A page of history, oldest first, and whether there is more on each side. */
export interface MessagePage {
    items: MessageRecord[]
    hasMoreBefore: boolean
    hasMoreAfter: boolean
}

/**
 * What a task's reminder in its channel keeps (REQ-TASK-04, MSG-08): the
 * task, its title when sent (an old reminder keeps its words), which
 * reminder of which due date, and the people it is for, named in plain words
 * (D-95).
 */
export interface TaskDueData {
    taskId: string
    title: string
    reminder: '24h' | '2h'
    /** ISO time: the due date the reminder is for. With the task and the reminder, it is said once. */
    dueAt: string
    userIds: string[]
}

/**
 * What a study session's message in its room keeps (REQ-MSG-08, D-222):
 * started, by whom (`userId`, the person it is about, D-168) and its cycle
 * when started; ended, and why.
 */
export type StudySessionNotice =
    | {
          event: 'study_session_started'
          userId: string
          sessionId: string
          focusMinutes: number
          shortBreakMinutes: number
      }
    | { event: 'study_session_ended'; sessionId: string; reason: string }

/**
 * What a call's message in its DM keeps (REQ-MSG-08, D-106, D-242): who
 * called (`userId`, the person it is about, D-168: it reads as theirs, so
 * only the callee has it unread, D-173), how it ended, and for how long.
 */
export interface CallEndedNotice {
    userId: string
    callId: string
    status: 'ended' | 'declined' | 'missed' | 'failed'
    /** Only on `missed`: `no_answer`, `cancelled` or `busy`. */
    endReason: string | null
    video: boolean
    /** From answering to the end, in seconds; null when never answered, or failed to connect (D-120). */
    durationSeconds: number | null
}

/** How long before the due date the earliest reminder is said: none is looked for before then. */
export const TASK_DUE_EARLIEST_MS = 24 * 3600_000

/** The messages of channels: the only module that writes them (ARCHITECTURE 9). */
export interface MessageRepositoryPort {
    /**
     * Save a message, unless its author already sent one with this nonce
     * (REQ-MSG-10): then that one comes back, and `created` is false. Two
     * sends of one nonce at once make one message either way, as the
     * database keeps (authorId, nonce) unique. `deleted`: the one that came
     * back was deleted since.
     */
    create(message: NewMessage): Promise<{ message: MessageRecord; created: boolean; deleted: boolean }>
    /** The message this author sent with this nonce, in any channel, deleted or not; null if none. */
    findByNonce(authorId: string, nonce: string): Promise<StoredMessage | null>
    /** The message with this id, deleted ones included; null if there is none. */
    find(id: string): Promise<StoredMessage | null>

    /** The newest message of the channel, deleted or not; null when it has none ("Mark as read", D-173). */
    latestId(channelId: string): Promise<string | null>
    /**
     * Replace the text of a message not deleted, marked edited at `at`, and
     * what it mentions with it (its mention rows written again, D-164), and
     * its link previews (`kept`, those the new text keeps, D-266) only if
     * they are still `seen`; null if it is deleted (or gone) by now, or its
     * previews changed meanwhile.
     */
    edit(
        id: string,
        content: string,
        mentions: MessageMentions,
        embeds: { seen: StoredEmbed[]; kept: StoredEmbed[] },
        at: Date
    ): Promise<MessageRecord | null>
    /**
     * Replace the link previews of a message not deleted, only if its text
     * and previews are still `seen` (an edit, a card taken away or another
     * job meanwhile wins); null if not.
     */
    replaceEmbeds(
        id: string,
        seen: { content: string; embeds: StoredEmbed[] },
        embeds: StoredEmbed[]
    ): Promise<MessageRecord | null>
    /**
     * Delete a message, keeping its row for the replies to it (schema): in
     * one transaction its text and mentions are emptied, its mention rows,
     * reactions and pin removed, its files let go for the clean-up. False if
     * it was deleted (or gone) already.
     */
    remove(id: string, channelId: string, at: Date): Promise<boolean>
    /**
     * Delete up to `limit` regular messages the author sent in the channel
     * from `window.from` to `window.to`, oldest first and after the id
     * `after` (the last of the batch before; null for the first), each as
     * `remove` does, in one transaction (a ban's, D-181). Their ids; fewer
     * than `limit` once none are left.
     */
    removeRecent(
        channelId: string,
        authorId: string,
        window: { from: Date; to: Date },
        after: string | null,
        limit: number,
        at: Date
    ): Promise<string[]>
    /**
     * Write "<userId> joined the server" in the channel (D-83): a system
     * message, who in `systemData` (D-168). Null if the channel is gone by
     * now (deleted since its server named it the welcome channel).
     */
    createMemberJoined(channelId: string, userId: string): Promise<MessageRecord | null>
    /**
     * Write "Còn 24 giờ tới hạn: {title} · {people}" in the task's channel
     * (REQ-TASK-04, MSG-08): a system message, the task and its people in
     * `systemData`. Null if the channel is gone by now, or the same reminder
     * (task, mark, due date) is there already: a job run again says it once.
     */
    createTaskDue(channelId: string, due: TaskDueData): Promise<MessageRecord | null>
    /**
     * Write "{who} đã bắt đầu phiên học 25/5" or "Phiên học đã kết thúc" in a
     * study room's chat (REQ-MSG-08, D-222): a system message, what it says
     * in `systemData`. Null if the channel is gone by now.
     */
    createStudySession(channelId: string, notice: StudySessionNotice): Promise<MessageRecord | null>
    /**
     * Write "{who} đã gọi · Cuộc gọi nhỡ / … / 12 phút" in a DM (REQ-MSG-08,
     * D-106): a system message, the call in `systemData`. Null if the DM is
     * gone by now.
     */
    createCallEnded(channelId: string, notice: CallEndedNotice): Promise<MessageRecord | null>
    /** Up to `limit` messages of the channel from `cursor`; `around` splits them half before, half from the id on. */
    page(channelId: string, cursor: MessageCursor, limit: number): Promise<MessagePage>
    /** The messages among `ids` not deleted, in no order: what inbox items show (D-184). */
    findLive(ids: string[]): Promise<MessageRecord[]>
    /**
     * Who the message's mention rows name (D-164): those mentioned by name and
     * the author it answers, each viewing the channel when it was written.
     */
    mentionedIn(messageId: string): Promise<string[]>
}

export const MESSAGE_REPOSITORY = Symbol('MessageRepositoryPort')

/**
 * Link Preview Queue Port: fetching a message's link previews after it is
 * sent or edited (D-116): the message goes at once, its cards come later
 * over `message.updated`. Run once: a page that fails gives no card (L1).
 */
export interface LinkPreviewQueuePort {
    /** Fetch the cards the message's text still lacks, soon; `at` names this version of its text. */
    fetchLater(messageId: string, at: Date): Promise<void>
}

export const LINK_PREVIEW_QUEUE = Symbol('LinkPreviewQueuePort')

/** Fetch the link previews a message's text still lacks (D-116): the link-previews job. */
export class FetchLinkPreviewsCommand {
    constructor(readonly messageId: string) {}
}

/** Take a message's link preview away for everyone (L6): by its author, or MANAGE_MESSAGES in a server. */
export class RemoveEmbedCommand {
    constructor(
        readonly userId: string,
        readonly messageId: string,
        /** Its place among the message's cards (`EmbedView.index`). */
        readonly index: number
    ) {}
}

/** Delete the link preview pictures no card has used for 24 hours and no message shows (D-266). */
export class CleanUpLinkImagesCommand {
    constructor(readonly now: Date) {}
}

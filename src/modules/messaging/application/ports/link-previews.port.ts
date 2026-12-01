import type { PagePreview } from '../../domain'

/**
 * Link Previews Port: what a page says about itself, for a card (REQ-MSG-11,
 * D-116, D-266). The adapter fetches the page and its picture safely (http /
 * https only, no address inside the network, 3 redirects, 3 seconds), keeps
 * the picture in NezFocus's storage, and remembers each page for 24 hours.
 */
export interface LinkPreviewsPort {
    /**
     * The preview of the page at `url`, or null when there is none: not a page,
     * no title, an address inside the network, an error or too slow. Never
     * throws for the page's faults. Its picture is null when it could not be
     * had (one inside the network, not an image, too large).
     */
    preview(url: string): Promise<PagePreview | null>
    /**
     * Forget up to `limit` pictures no card has taken since `usedBefore` and
     * no message shows any more (D-266): their rows go, in one statement with
     * that check; their keys come back for the caller to delete the files.
     * Fewer than `limit` once none are left.
     */
    takeUnusedImages(usedBefore: Date, limit: number): Promise<string[]>
}

export const LINK_PREVIEWS = Symbol('LinkPreviewsPort')

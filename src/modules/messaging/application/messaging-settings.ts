/** The messaging module's settings, read once from config (src/config/app.config.ts). */
export interface MessagingSettings {
    /**
     * NezFocus's own address (`app.frontendUrl`, as an origin): its links get
     * no preview, the client draws them itself (D-117), so the backend never
     * fetches a page of NezFocus.
     */
    siteOrigin: string
}

export const MESSAGING_SETTINGS = Symbol('MessagingSettings')

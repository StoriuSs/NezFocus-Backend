import { MessageView } from '../services/message-views'

/**
 * A message changed for everyone: its text was edited (REQ-MSG-05; not
 * published when the text did not change), or only its link previews
 * (REQ-MSG-11: found by the job, or one taken away), which concerns no inbox.
 */
export class MessageUpdatedEvent {
    constructor(
        readonly message: MessageView,
        readonly change: 'text' | 'embeds' = 'text'
    ) {}
}

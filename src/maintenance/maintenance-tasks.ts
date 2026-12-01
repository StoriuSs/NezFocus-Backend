import { ConfigService } from '@nestjs/config'
import { ICommand } from '@nestjs/cqrs'
import { CleanUpAuthCommand } from '@/modules/auth'
import { CleanUpAttachmentsCommand, CleanUpLinkImagesCommand } from '@/modules/messaging'
import { CleanUpNotificationsCommand } from '@/modules/notifications'
import { SweepPresenceCommand } from '@/modules/realtime'
import { CleanUpReportFilesCommand } from '@/modules/reports'
import { CleanUpServersCommand } from '@/modules/servers'
import { SweepCallTimersCommand } from '@/modules/social'
import { SweepStudyTimersCommand } from '@/modules/study'
import { SweepDeletedAccountsCommand } from '@/modules/users'
import { ReconcileVoiceRoomsCommand } from '@/modules/voice'

const MINUTE_MS = 60 * 1000

export interface MaintenanceTask {
    /**
     * The schedule's id in Redis, and the name of every job it adds. Renaming
     * one is removing a task and adding another: the old schedule is removed
     * at the next start (MaintenanceConsumer), and the new one starts its own.
     */
    id: string
    everyMs: number
    /** The command that does the work: the module that owns the data owns the job. */
    command: (now: Date, config: ConfigService) => ICommand
}

/**
 * Every periodic job in the app, in one list: what runs and how often. What
 * each one does is its module's command; this only says when.
 *
 * A module that needs one adds a line here, and exports its command from its
 * index.ts.
 */
export const MAINTENANCE_TASKS: MaintenanceTask[] = [
    {
        // Deletes the accounts whose 14 days are over: asked to be deleted,
        // or left incomplete (D-141).
        id: 'deleted-accounts-sweep',
        everyMs: 15 * MINUTE_MS,
        command: (now) => new SweepDeletedAccountsCommand(now)
    },
    {
        // Removes ended sessions and old codes, and finishes a deletion whose
        // event was lost.
        id: 'auth-clean-up',
        everyMs: 60 * MINUTE_MS,
        command: (now) => new CleanUpAuthCommand(now)
    },
    {
        // Deletes for good the servers deleted 30 days ago, and takes out of
        // their servers the deleted accounts whose event was lost.
        id: 'servers-clean-up',
        everyMs: 24 * 60 * MINUTE_MS,
        command: (now) => new CleanUpServersCommand(now)
    },
    {
        // Takes offline the people whose every tab closed or went silent
        // 60 seconds ago (REQ-AUTH-07, D-174).
        id: 'presence-sweep',
        everyMs: 15 * 1000,
        command: (now) => new SweepPresenceCommand(now)
    },
    {
        // Deletes the files no message holds: never sent, 25 hours after
        // their upload, or let go by a deleted message (REQ-MSG-04).
        id: 'attachments-clean-up',
        everyMs: 60 * MINUTE_MS,
        command: (now) => new CleanUpAttachmentsCommand(now)
    },
    {
        // Deletes the inbox items made more than 90 days ago, read or not
        // (REQ-NOTIF-03), and those of accounts deleted for good (D-203).
        id: 'notifications-clean-up',
        everyMs: 24 * 60 * MINUTE_MS,
        command: (now) => new CleanUpNotificationsCommand(now)
    },
    {
        // Deletes the copies of reported files whose report went with its
        // server, removed for good (D-259, D-264).
        id: 'reports-clean-up',
        everyMs: 24 * 60 * MINUTE_MS,
        command: (now) => new CleanUpReportFilesCommand(now)
    },
    {
        // Deletes the link preview pictures no card took for 24 hours and no
        // message shows any more (REQ-MSG-11, D-266).
        id: 'link-images-clean-up',
        everyMs: 24 * 60 * MINUTE_MS,
        command: (now) => new CleanUpLinkImagesCommand(now)
    },
    {
        // Sets who is in which voice room right against LiveKit, whose
        // webhooks can be lost (D-210).
        id: 'voice-reconcile',
        everyMs: MINUTE_MS,
        command: (now) => new ReconcileVoiceRoomsCommand(now)
    },
    {
        // Runs the study timers already due whose job was lost or is late:
        // the end of a session's phase, a room empty 5 minutes, a place away
        // 3 minutes (D-225); and sets every room with a session right: gone,
        // or who is in it (D-227).
        id: 'study-sweep',
        everyMs: MINUTE_MS,
        command: (now) => new SweepStudyTimersCommand(now)
    },
    {
        // Misses the calls still ringing 45 seconds on whose job was lost or
        // is late, so a lost job never keeps two people busy (D-242); runs
        // the media deadlines of active calls whose job was lost, writes the
        // joins and leaves LiveKit's webhooks lost and closes the call rooms
        // no active call has (D-246).
        id: 'call-sweep',
        everyMs: MINUTE_MS,
        command: (now) => new SweepCallTimersCommand(now)
    }
]

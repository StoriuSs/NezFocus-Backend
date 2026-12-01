import { Prisma } from '@/generated/prisma/client'
import {
    ReportAction,
    ReportSnapshot,
    ReportTargetRecord,
    ReportViewer,
    Resolution,
    SnapshotFile,
    SnapshotPerson
} from '../../domain'

/** A target with its reports, oldest first: what every read of one gives. */
export const TARGET = {
    id: true,
    serverId: true,
    kind: true,
    userId: true,
    channelId: true,
    messageId: true,
    snapshot: true,
    status: true,
    resolvedById: true,
    resolvedAt: true,
    resolution: true,
    createdAt: true,
    reports: {
        select: { id: true, reporterId: true, reason: true, description: true, createdAt: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    }
} satisfies Prisma.ReportTargetSelect

export type TargetRow = Prisma.ReportTargetGetPayload<{ select: typeof TARGET }>

/*
 * What `snapshot` and `resolution` keep, keys in camelCase, times as ISO
 * text (JSON). Types, not interfaces: Prisma takes them as JSON only with an
 * index signature.
 */
type PersonData = {
    id: string
    username: string | null
    displayName: string | null
    avatarKey: string | null
    avatarSourceKey: string | null
}
type FileData = {
    id: string
    filename: string
    size: number
    contentType: string
    storageKey: string
    thumbnailKey: string | null
    width: number | null
    height: number | null
}
type SnapshotData =
    | {
          kind: 'message'
          author: PersonData
          content: string
          mentionUsers: { id: string; username: string | null; displayName: string | null }[]
          files: FileData[]
          createdAt: string
          editedAt: string | null
      }
    | { kind: 'profile'; person: PersonData; bio: string | null }
type ResolutionData = { via: Resolution['via']; actions: ReportAction[] }

const personData = (person: SnapshotPerson): PersonData => ({ ...person })
const fileData = (file: SnapshotFile): FileData => ({ ...file })

export function snapshotData(snapshot: ReportSnapshot): SnapshotData {
    if (snapshot.kind === 'profile') {
        return { kind: 'profile', person: personData(snapshot.person), bio: snapshot.bio }
    }
    return {
        kind: 'message',
        author: personData(snapshot.author),
        content: snapshot.content,
        mentionUsers: snapshot.mentionUsers.map((user) => ({ ...user })),
        files: snapshot.files.map(fileData),
        createdAt: snapshot.createdAt.toISOString(),
        editedAt: snapshot.editedAt?.toISOString() ?? null
    }
}

export const resolutionData = ({ via, actions }: Resolution): ResolutionData => ({
    via,
    actions: actions.map((action) => ({ ...action }))
})

const personOf = (data: Partial<PersonData> | undefined): SnapshotPerson => ({
    id: data?.id ?? '',
    username: data?.username ?? null,
    displayName: data?.displayName ?? null,
    avatarKey: data?.avatarKey ?? null,
    avatarSourceKey: data?.avatarSourceKey ?? null
})

function snapshotOf(json: Prisma.JsonValue): ReportSnapshot {
    const data = (json ?? {}) as SnapshotData
    if (data.kind === 'profile') return { kind: 'profile', person: personOf(data.person), bio: data.bio ?? null }
    return {
        kind: 'message',
        author: personOf(data.author),
        content: data.content ?? '',
        mentionUsers: data.mentionUsers ?? [],
        files: data.files ?? [],
        createdAt: new Date(data.createdAt),
        editedAt: data.editedAt ? new Date(data.editedAt) : null
    }
}

const resolutionOf = (json: Prisma.JsonValue | null): Resolution | null => {
    if (!json) return null
    const data = json as Partial<ResolutionData>
    return { via: data.via ?? 'report', actions: data.actions ?? [] }
}

export const toTargetRecord = ({ snapshot, resolution, ...row }: TargetRow): ReportTargetRecord => ({
    ...row,
    snapshot: snapshotOf(snapshot),
    resolution: resolutionOf(resolution)
})

/** The targets of a server one viewer sees (D-112): never about themselves, a message's only in a channel they view. */
export const seenBy = (serverId: string, viewer: ReportViewer): Prisma.ReportTargetWhereInput => ({
    serverId,
    userId: { not: viewer.userId },
    OR: [{ kind: 'profile' }, { channelId: { in: viewer.channelIds } }]
})

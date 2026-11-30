import {
    AccountCompletionInput,
    deletesAt,
    DirectoryUser,
    UserDirectoryPort,
    UsernameTakenError
} from '@/modules/users'
import { AuthSettings } from '../auth-settings'
import { OAuthSettings } from '../oauth-settings'
import {
    AuthEvent,
    AuthEventsPort,
    AuthEventSubject,
    AuthMailerPort,
    CodeEmail,
    EmailLanguage,
    OAuthAttempt,
    OAuthChecks,
    OAuthIdentity,
    OAuthProviderPort,
    OAuthStatePort,
    PasswordHasherPort,
    SessionCachePort,
    TokenServicePort,
    RateLimitPort,
    ServerOwnershipPort
} from '../ports'
import {
    ActiveSession,
    BlockingServer,
    CodeCheck,
    CodePurpose,
    CredentialRepositoryPort,
    OAuthAccountRepositoryPort,
    RevokeReason,
    RotateInput,
    RotationOutcome,
    SessionEnd,
    sessionEndOf,
    SessionRecord,
    SessionRepositoryPort,
    VerificationCodeRepositoryPort
} from '@/modules/auth/domain'
import { RateLimitRule, RateLimitState } from '../rate-limits'
import { CodeIssuer } from '../services/code-issuer'
import { SessionIssuer } from '../services/session-issuer'
import { SignInGate } from '../services/sign-in-gate'
import { SessionEnds } from '../services/session-ends'
import {
    ChangePasswordHandler,
    CompleteAccountHandler,
    DeleteOwnAccountHandler,
    FinishOAuthHandler,
    ForgotPasswordHandler,
    GetSignInMethodsHandler,
    LoginCommand,
    ListSessionsHandler,
    LoginHandler,
    LogoutHandler,
    RefreshHandler,
    ResetPasswordHandler,
    RestoreAccountHandler,
    RevokeOtherSessionsHandler,
    RevokeSessionHandler,
    SendEmailCodeHandler,
    StartOAuthHandler,
    VerifyEmailCodeHandler
} from '..'

/*
 * The world the auth command specs run in: every port of the auth commands
 * as an in-memory stand-in that keeps state (counters, sessions, codes)
 * rather than recording calls, so each test reads as the behaviour it checks:
 * "after five failures the sixth is refused", not "hit was called twice". The
 * Postgres and Redis adapters behind the same ports are covered by
 * test/integration/auth.integration-spec.ts.
 *
 * Named *.shared-spec.ts: tsconfig.build.json leaves it out of the build like
 * any spec, and Jest does not run it as a suite of its own.
 */

export const PASSWORD = 'Harbour-Lantern-42'
export const NEW_PASSWORD = 'Quartz-Meadow-Otter-9'
export const IP = '203.0.113.7'
export const CLIENT = { ip: IP, userAgent: 'jest' }

/** A six-digit code that is not this one. */
export const otherCode = (code: string) => (code === '000000' ? '111111' : '000000')

class FakeDirectory implements UserDirectoryPort {
    users = new Map<string, DirectoryUser>()
    /** What each completed account chose. */
    settings = new Map<string, { timezone: string; language: string }>()
    /** The credentials' hashes: completing writes the password with the rest. */
    passwords?: Map<string, string>
    private next = 1

    add(overrides: Partial<DirectoryUser> = {}): DirectoryUser {
        const user: DirectoryUser = {
            id: `user-${this.next++}`,
            email: 'ada@example.test',
            roles: ['user'],
            username: null,
            displayName: null,
            avatarUrl: null,
            bio: null,
            completedAt: null,
            deletedAt: null,
            deletionRequestedAt: null,
            ...overrides
        }
        this.users.set(user.id, user)
        return user
    }

    async findByEmail(email: string) {
        return [...this.users.values()].find((u) => u.email === email.toLowerCase() && !u.deletedAt) ?? null
    }
    async findByUsername(username: string) {
        return [...this.users.values()].find((user) => user.username === username && !user.deletedAt) ?? null
    }
    async findById(id: string) {
        return this.users.get(id) ?? null
    }
    async create(email: string, displayName: string | null) {
        if (await this.findByEmail(email)) return null
        return this.add({ email, displayName })
    }
    async complete(id: string, input: AccountCompletionInput) {
        const user = this.users.get(id)
        if (!user || user.deletedAt || user.completedAt) return null
        const holder = [...this.users.values()].find((u) => u.username === input.username && !u.deletedAt)
        if (holder) throw new UsernameTakenError(input.username)
        // One write, like the repository's transaction.
        this.passwords?.set(id, input.passwordHash)
        Object.assign(user, {
            displayName: input.displayName,
            username: input.username,
            completedAt: input.completedAt
        })
        this.settings.set(id, { timezone: input.timezone, language: input.language })
        return user
    }
    async languageOf(id: string) {
        return this.settings.get(id)?.language ?? null
    }
    async timeZoneOf(id: string) {
        return this.settings.get(id)?.timezone ?? null
    }
    async presenceOf() {
        return 'online' as const
    }
    async allowingServerMemberMessages(ids: string[]) {
        return ids
    }
    // Social's (D-247), not auth's.
    async studyActivitySettingsOf() {
        return new Map()
    }
    // Conditional, like the repository's statements.
    async requestDeletion(id: string, at: Date) {
        const user = this.users.get(id)
        if (!user || user.deletedAt || !user.completedAt || user.deletionRequestedAt) return null
        user.deletionRequestedAt = at
        return user
    }
    async cancelDeletion(id: string) {
        const user = this.users.get(id)
        if (!user || user.deletedAt || !user.deletionRequestedAt) return false
        user.deletionRequestedAt = null
        return true
    }

    // Not used by auth; servers lists pictures through it.
    async avatarUrl(key: string | null) {
        return key
    }
}

/** The servers that stop a deletion: none until a test names some. */
class FakeServerOwnership implements ServerOwnershipPort {
    blocking: BlockingServer[] = []
    /** Answers for the next checks, in order, before `blocking`: someone joining meanwhile. */
    nextChecks: BlockingServer[][] = []
    /** Whose servers had their invites revoked, in order, and whether their cached record was dropped by then. */
    revoked: { userId: string; cacheCleared: boolean }[] = []
    constructor(private readonly cache: FakeCache) {}
    get revokedFor() {
        return this.revoked.map((revoke) => revoke.userId)
    }
    async serversBlockingDeletion() {
        return this.nextChecks.shift() ?? this.blocking
    }
    async revokeSoloServerInvites(userId: string) {
        this.revoked.push({ userId, cacheCleared: this.cache.changedUsers.includes(userId) })
    }
}

class FakeCredentials implements CredentialRepositoryPort {
    hashes = new Map<string, string>()
    async findHash(userId: string) {
        return this.hashes.get(userId) ?? null
    }
    async setHash(userId: string, hash: string) {
        this.hashes.set(userId, hash)
    }
    async replaceHash(userId: string, expected: string, hash: string) {
        if (this.hashes.get(userId) !== expected) return false
        this.hashes.set(userId, hash)
        return true
    }
    async delete(userId: string) {
        this.hashes.delete(userId)
    }
    async deleteForDeletedAccounts() {
        return 0
    }
}

/** Keeps each event, with whom it concerns. */
class FakeEvents implements AuthEventsPort {
    recorded: { event: AuthEvent; subject?: AuthEventSubject }[] = []
    record(event: AuthEvent, subject?: AuthEventSubject) {
        this.recorded.push({ event, subject })
    }
}

/** "Hashes" by prefixing. */
class FakeHasher implements PasswordHasherPort {
    dummyVerifies = 0
    async hash(password: string) {
        return `hash:${password}`
    }
    async verify(hash: string, password: string) {
        return hash === `hash:${password}`
    }
    async verifyDummy() {
        this.dummyVerifies++
    }
    needsRehash() {
        return false
    }
}

/** Same counting as the shared RateLimiter: `hit` is over past the limit, `check` at it. */
class FakeLimiter implements RateLimitPort {
    counts = new Map<string, number>()
    private key = (rule: RateLimitRule, subject: string) => `${rule.name}:${subject.toLowerCase()}`
    count(rule: RateLimitRule, subject: string) {
        return this.counts.get(this.key(rule, subject)) ?? 0
    }
    async hit(rule: RateLimitRule, subject: string): Promise<RateLimitState> {
        const count = this.count(rule, subject) + 1
        this.counts.set(this.key(rule, subject), count)
        return { count, limited: count > rule.limit, retryAfterSeconds: rule.windowMs / 1000 }
    }
    async check(rule: RateLimitRule, subject: string): Promise<RateLimitState> {
        const count = this.count(rule, subject)
        return { count, limited: count >= rule.limit, retryAfterSeconds: rule.windowMs / 1000 }
    }
    async release(rule: RateLimitRule, subject: string) {
        const count = this.count(rule, subject)
        if (count > 0) this.counts.set(this.key(rule, subject), count - 1)
    }
    async reset(rule: RateLimitRule, subject: string) {
        this.counts.delete(this.key(rule, subject))
    }
}

class FakeTokens implements TokenServicePort {
    private next = 1
    async issueAccessToken(claims: { userId: string; sessionId: string }) {
        return { token: `access:${claims.userId}:${claims.sessionId}`, expiresInSeconds: 900 }
    }
    async verifyAccessToken(): Promise<never> {
        throw new Error('not used by the commands')
    }
    newRefreshToken() {
        const token = `refresh-${this.next++}`
        return { token, hash: this.hashRefreshToken(token) }
    }
    hashRefreshToken(token: string) {
        return `sha:${token}`
    }
    hashVerificationCode(code: string, email: string, purpose: string) {
        return `hmac:${purpose}:${email}:${code}`
    }
}

interface StoredSession extends SessionRecord {
    tokenHash: string
    usedTokens: Map<string, Date>
    revoked?: RevokeReason
    createdAt: Date
    lastUsedAt: Date
    userAgent: string | null
    ip: string | null
}

/**
 * The rotation rules of PrismaSessionRepository, without the row lock; how a
 * session ended by the same domain rule (sessionEndOf), reading the account
 * from the directory.
 */
class FakeSessions implements SessionRepositoryPort {
    sessions: StoredSession[] = []
    private next = 1

    constructor(private readonly directory: FakeDirectory) {}

    private endOf(s: StoredSession, now: Date) {
        const account = this.directory.users.get(s.userId)
        return sessionEndOf(
            {
                revokedAt: s.revoked ? now : null,
                revokedReason: s.revoked ?? null,
                expiresAt: s.expiresAt,
                account: {
                    deletedAt: account?.deletedAt ?? null,
                    deletionRequestedAt: account?.deletionRequestedAt ?? null
                }
            },
            now
        )
    }

    async create(input: Parameters<SessionRepositoryPort['create']>[0]) {
        const now = new Date()
        const session: StoredSession = {
            id: `session-${this.next++}`,
            userId: input.userId,
            expiresAt: input.expiresAt,
            tokenHash: input.refreshTokenHash,
            usedTokens: new Map(),
            createdAt: now,
            lastUsedAt: now,
            userAgent: input.userAgent ?? null,
            ip: input.ip ?? null
        }
        this.sessions.push(session)
        return { id: session.id, userId: session.userId, expiresAt: session.expiresAt }
    }
    async findEnded(id: string, now: Date): Promise<SessionEnd | null> {
        const s = this.sessions.find((x) => x.id === id)
        return s ? (this.endOf(s, now)?.ended ?? null) : null
    }
    async findActive(id: string, now: Date) {
        const s = this.sessions.find((x) => x.id === id && !x.revoked && x.expiresAt > now)
        return s ? { id: s.id, userId: s.userId, expiresAt: s.expiresAt } : null
    }
    async listActive(userId: string, now: Date): Promise<ActiveSession[]> {
        return this.sessions
            .filter((s) => s.userId === userId && !s.revoked && s.expiresAt > now)
            .map(({ id, createdAt, lastUsedAt, userAgent, ip }) => ({ id, createdAt, lastUsedAt, userAgent, ip }))
    }
    async rotate(input: RotateInput): Promise<RotationOutcome> {
        const current = this.sessions.find((s) => s.tokenHash === input.tokenHash)
        const used = this.sessions.find((s) => s.usedTokens.has(input.tokenHash))
        const session = current ?? used
        if (!session) return { kind: 'invalid' }
        const ending = this.endOf(session, input.now)
        if (ending) {
            const { ended, deletionRequestedAt } = ending
            return { kind: 'invalid', ended, deletesAt: deletionRequestedAt && deletesAt(deletionRequestedAt) }
        }
        const record = { id: session.id, userId: session.userId, expiresAt: session.expiresAt }
        if (current) {
            await input.beforeCommit()
            session.usedTokens.set(session.tokenHash, input.now)
            session.tokenHash = input.newTokenHash
            session.lastUsedAt = input.now
            session.ip = input.client?.ip ?? session.ip
            session.userAgent = input.client?.userAgent ?? session.userAgent
            return { kind: 'rotated', session: record }
        }
        const usedAt = session.usedTokens.get(input.tokenHash)!
        if (input.now.getTime() - usedAt.getTime() <= input.graceMs) return { kind: 'grace', session: record }
        session.revoked = 'reuse-detected'
        return { kind: 'reused', session: record }
    }
    async revokeByTokenHash(tokenHash: string, reason: RevokeReason) {
        const s = this.sessions.find((x) => x.tokenHash === tokenHash && !x.revoked)
        if (!s) return null
        s.revoked = reason
        return { sessionId: s.id, userId: s.userId }
    }
    async revokeOne(userId: string, sessionId: string, reason: RevokeReason) {
        const s = this.sessions.find((x) => x.id === sessionId && x.userId === userId)
        if (!s) return false
        s.revoked ??= reason
        return true
    }
    async revokeAllForUser(userId: string, reason: RevokeReason, now: Date, exceptSessionId?: string) {
        const ended = this.sessions.filter(
            (s) => s.userId === userId && !s.revoked && s.expiresAt > now && s.id !== exceptSessionId
        )
        ended.forEach((s) => (s.revoked = reason))
        return ended.map((s) => s.id)
    }
    async deleteEnded() {
        return 0
    }
    async revokeForDeletedAccounts(): Promise<string[]> {
        return []
    }
    async revokeFromBeforeDeletionRequests(): Promise<string[]> {
        return []
    }
    live(userId: string) {
        return this.sessions.filter((s) => s.userId === userId && !s.revoked).map((s) => s.id)
    }
}

/** The rules of PrismaVerificationCodeRepository: one row per address and purpose. */
class FakeCodes implements VerificationCodeRepositoryPort {
    codes = new Map<string, { hash: string; expiresAt: Date; attempts: number; used: boolean }>()
    async replace(email: string, purpose: CodePurpose, codeHash: string, expiresAt: Date) {
        this.codes.set(`${email}:${purpose}`, { hash: codeHash, expiresAt, attempts: 0, used: false })
    }
    async check(email: string, purpose: CodePurpose, codeHash: string, now: Date, max: number): Promise<CodeCheck> {
        const code = this.codes.get(`${email}:${purpose}`)
        if (!code || code.used) return 'wrong'
        // Like the repository: only a wrong guess uses a try.
        if (code.hash === codeHash) return code.expiresAt <= now || code.attempts >= max ? 'expired' : 'right'
        code.attempts++
        if (code.expiresAt <= now || code.attempts > max) return 'expired'
        return code.attempts >= max ? 'expired' : 'wrong'
    }
    async use(email: string, purpose: CodePurpose, codeHash: string) {
        const code = this.codes.get(`${email}:${purpose}`)
        if (!code || code.used || code.hash !== codeHash) return false
        code.used = true
        return true
    }
    async deleteStale() {
        return 0
    }
}

class FakeCache implements SessionCachePort {
    endedSessions: string[] = []
    /** Users whose cached record was dropped. */
    changedUsers: string[] = []
    replacements = new Map<string, string>()
    async invalidateSessions(ids: string[]) {
        this.endedSessions.push(...ids)
    }
    async invalidateUser(id: string) {
        this.changedUsers.push(id)
    }
    async rememberReplacement(oldHash: string, token: string) {
        this.replacements.set(oldHash, token)
    }
    async recallReplacement(oldHash: string) {
        return this.replacements.get(oldHash) ?? null
    }
}

/** Keeps the emails it was asked to send. */
class FakeMailer implements AuthMailerPort {
    codes: { to: string; code: string; purpose: CodePurpose; email: CodeEmail }[] = []
    notices: { to: string; kind: string; language: EmailLanguage }[] = []
    async sendCode(to: string, code: string, purpose: CodePurpose, _minutes: number, email: CodeEmail) {
        this.codes.push({ to, code, purpose, email })
    }
    scheduled: { to: string; deletesAt: Date; timeZone: string; language: EmailLanguage }[] = []
    async sendDeletionScheduled(to: string, deletesAt: Date, timeZone: string, language: EmailLanguage) {
        this.scheduled.push({ to, deletesAt, timeZone, language })
    }
    async sendPasswordChanged(to: string, language: EmailLanguage) {
        this.notices.push({ to, kind: 'password-changed', language })
    }
    async sendPasswordAdded(to: string, language: EmailLanguage) {
        this.notices.push({ to, kind: 'password-added', language })
    }
    async sendSignInMethodAdded(to: string, _provider: string, language: EmailLanguage) {
        this.notices.push({ to, kind: 'sign-in-method-added', language })
    }
    lastCode(to: string, purpose: CodePurpose) {
        return [...this.codes].reverse().find((c) => c.to === to && c.purpose === purpose)?.code
    }
}

/**
 * A provider that answers like Google, minus the network: `finish` checks
 * the code and that the checks are the ones `start` made, as the real
 * library does against the provider.
 */
class FakeProvider implements OAuthProviderPort {
    readonly id = 'google'
    readonly displayName = 'Google'
    identity: OAuthIdentity = { subject: 'google-sub-1', email: 'ada@example.test', emailVerified: true, name: 'Ada' }
    private issued: OAuthChecks[] = []
    async start(redirectUri: string) {
        const n = this.issued.length + 1
        const checks = { state: `state-${n}`, nonce: `nonce-${n}`, codeVerifier: `verifier-${n}` }
        this.issued.push(checks)
        return {
            authorizationUrl: `https://accounts.example/authorize?state=${checks.state}&redirect_uri=${redirectUri}`,
            checks
        }
    }
    async finish(callbackUrl: URL, redirectUri: string, checks: OAuthChecks) {
        if (callbackUrl.origin + callbackUrl.pathname !== redirectUri) throw new Error('redirect_uri mismatch')
        if (callbackUrl.searchParams.get('code') !== 'good-code') throw new Error('invalid_grant')
        if (!this.issued.some((c) => c.state === checks.state && c.nonce === checks.nonce))
            throw new Error('bad checks')
        return this.identity
    }
}

class FakeOAuthState implements OAuthStatePort {
    attempts = new Map<string, OAuthAttempt>()
    async save(attempt: OAuthAttempt) {
        this.attempts.set(attempt.checks.state, attempt)
    }
    async take(state: string) {
        const found = this.attempts.get(state)
        this.attempts.delete(state)
        return found ?? null
    }
}

class FakeOAuthAccounts implements OAuthAccountRepositoryPort {
    links: { userId: string; provider: string; subject: string }[] = []
    async providersOf(userId: string) {
        return [...new Set(this.links.filter((l) => l.userId === userId).map((l) => l.provider))].sort()
    }
    async findUserId(provider: string, subject: string) {
        return this.links.find((l) => l.provider === provider && l.subject === subject)?.userId ?? null
    }
    async link(userId: string, provider: string, subject: string) {
        const existing = await this.findUserId(provider, subject)
        if (existing) return existing === userId
        this.links.push({ userId, provider, subject })
        return true
    }
    async deleteForUser(userId: string) {
        this.links = this.links.filter((l) => l.userId !== userId)
    }
    async deleteForDeletedAccounts() {
        return 0
    }
}

const oauthSettings: OAuthSettings = { callbackBaseUrl: 'https://api.example.test/api/v1/auth', attemptTtlSeconds: 600 }

const settings: AuthSettings = {
    accessTokenTtlSeconds: 900,
    sessionTtlDays: 30,
    codeTtlMinutes: 10,
    codeMaxAttempts: 5,
    refreshGraceMs: 10_000
}

/**
 * A handler that answers first and finishes some work after (forgot-password
 * queues its email after answering): `execute` here also waits for that work,
 * so a test can read what was sent. In-memory ports settle within one turn.
 */
function waitingForAfterwork<C>(handler: { execute(command: C): Promise<void> }) {
    return {
        async execute(command: C): Promise<void> {
            await handler.execute(command)
            await new Promise<void>((resolve) => setImmediate(resolve))
        }
    }
}

export function setup() {
    const directory = new FakeDirectory()
    const credentials = new FakeCredentials()
    directory.passwords = credentials.hashes
    const hasher = new FakeHasher()
    const limiter = new FakeLimiter()
    const tokens = new FakeTokens()
    const sessions = new FakeSessions(directory)
    const codes = new FakeCodes()
    const cache = new FakeCache()
    /** What other modules would hear of sessions ending (the realtime module cuts their sockets off). */
    const sessionsEnded: string[][] = []
    /** Every event other modules would hear, in the order they were published. */
    const heard: string[] = []
    const sessionEnds = new SessionEnds(cache, {
        publish: (event: { sessionIds: string[] }) => {
            sessionsEnded.push(event.sessionIds)
            heard.push(event.constructor.name)
        }
    } as never)
    const mailer = new FakeMailer()
    const events = new FakeEvents()
    /** Events other modules would hear, besides sessions ending (an account waiting to be deleted). */
    const published: object[] = []
    const bus = {
        publish: (event: object) => {
            published.push(event)
            heard.push(event.constructor.name)
        }
    } as never
    const codeIssuer = new CodeIssuer(codes, tokens, mailer, settings)
    const sessionIssuer = new SessionIssuer(sessions, tokens, settings)
    const google = new FakeProvider()
    const oauthState = new FakeOAuthState()
    const oauthAccounts = new FakeOAuthAccounts()
    const gate = new SignInGate(sessionIssuer)
    const servers = new FakeServerOwnership(cache)
    const forgot = new ForgotPasswordHandler(directory, credentials, limiter, codeIssuer)

    return {
        events,
        directory,
        credentials,
        hasher,
        limiter,
        sessions,
        codes,
        cache,
        sessionsEnded,
        published,
        heard,
        mailer,
        google,
        oauthState,
        oauthAccounts,
        servers,
        startOAuth: new StartOAuthHandler([google], oauthState, oauthSettings),
        finishOAuth: new FinishOAuthHandler(
            [google],
            oauthState,
            oauthSettings,
            oauthAccounts,
            directory,
            mailer,
            events,
            gate
        ),
        sendCode: new SendEmailCodeHandler(directory, limiter, codeIssuer),
        verifyCode: new VerifyEmailCodeHandler(directory, limiter, events, codeIssuer, gate),
        login: new LoginHandler(directory, credentials, hasher, limiter, events, gate),
        logout: new LogoutHandler(sessions, tokens, sessionEnds, bus),
        refresh: new RefreshHandler(sessions, tokens, cache, sessionEnds, events, settings),
        listSessions: new ListSessionsHandler(sessions),
        signInMethods: new GetSignInMethodsHandler(credentials, oauthAccounts),
        revokeSession: new RevokeSessionHandler(sessions, sessionEnds),
        revokeOtherSessions: new RevokeOtherSessionsHandler(sessions, sessionEnds),
        /** Forgot password, waiting for the email it queues after answering. */
        forgot: waitingForAfterwork(forgot),
        /** Forgot password as the route sees it: done when it answers. */
        forgotAnswer: forgot,
        deleteAccount: new DeleteOwnAccountHandler(
            directory,
            credentials,
            sessions,
            cache,
            sessionEnds,
            hasher,
            limiter,
            servers,
            mailer,
            events,
            bus
        ),
        restore: new RestoreAccountHandler(directory, cache, events),
        reset: new ResetPasswordHandler(
            directory,
            credentials,
            sessions,
            hasher,
            cache,
            sessionEnds,
            mailer,
            limiter,
            events,
            codeIssuer,
            gate
        ),
        change: new ChangePasswordHandler(directory, credentials, sessions, hasher, sessionEnds, mailer, limiter),
        complete: new CompleteAccountHandler(directory, credentials, hasher, cache, mailer),

        /** An account with a password. */
        account(overrides: Partial<DirectoryUser> = {}, password = PASSWORD) {
            const user = directory.add(overrides)
            credentials.hashes.set(user.id, `hash:${password}`)
            return user
        },

        /** An account made with Google: no password, a Google link. */
        googleAccount(overrides: Partial<DirectoryUser> = {}) {
            const user = directory.add(overrides)
            oauthAccounts.links.push({ userId: user.id, provider: 'google', subject: `google-sub-${user.id}` })
            return user
        }
    }
}

export type World = ReturnType<typeof setup>

export const signIn = (w: World, email = 'ada@example.test', password = PASSWORD) =>
    w.login.execute(new LoginCommand(email, password, CLIENT))

/** The session a sign-in with a provider ended in. */
export function sessionOf<T extends { session: { accessToken: string } }>(outcome: T) {
    return outcome.session
}

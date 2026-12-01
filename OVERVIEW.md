# A tour of the starter

Read this once and you will know what is in this repository, how the pieces
fit, and where to look for anything. It links out rather than repeating: each
section ends with the page that goes deep.

If you are impatient: [GETTING_STARTED.md](./GETTING_STARTED.md) has it
running in about ten minutes, and you can come back.

- [What this is](#what-this-is)
- [Is it the right starting point for you?](#is-it-the-right-starting-point-for-you)
- [What actually runs](#what-actually-runs)
- [The life of one request](#the-life-of-one-request)
- [How signing in works](#how-signing-in-works)
- [How the code is arranged](#how-the-code-is-arranged)
- [What is already handled for you](#what-is-already-handled-for-you)
- [The operational half](#the-operational-half)
- [Where things live](#where-things-live)
- [Doing the usual things](#doing-the-usual-things)
- [The decisions, and why](#the-decisions-and-why)
- [What this is not](#what-this-is-not)
- [A reading order](#a-reading-order)

## What this is

A NestJS API you could put in front of real users this week.

`nest new` gives you a web framework. Everything between that and a service
you would trust on a Friday afternoon (the authentication, the rate limiting,
the database migrations, the health checks, the backups, the alerting, the
deploys that roll themselves back) is the part that takes months, and it is
the part that is already here.

Concretely, what you get on top of Nest:

| | |
| --- | --- |
| **Sign-in you own** | Emailed codes (one flow for sign-up and sign-in) and passwords, sessions with a refresh cookie, Google sign-in, rate limits. No identity server to run |
| **An architecture that survives growth** | Hexagonal layers and CQRS, with twelve modules: `users` (the small worked example), the larger `auth`, `servers` (use cases grouped by area), `permissions` (the two ports `servers` asks), `realtime` (sockets: a gateway, and the port every module sends events through), `messaging` (messages in channels, grouped by area like `servers`), `tasks` (the Task Boards of channels, grouped the same way), `notifications` (the inbox, which other modules write to through its `NOTIFIER` port), `voice` (voice and video rooms, whose media LiveKit carries) and `study` (study sessions, Solo, the seconds studied each day, streaks; so far the counting of the seconds studied and Room Sessions started and controlled, their phases moved by timed jobs, with who joins and leaves them, their Host and an empty room, and the Solo) and `social` (friends, blocks, direct messages and one-to-one calls; so far its tables, friends, blocks, direct messages and the calls, with their LiveKit rooms) and `reports` (reports of a message or a profile in a server, the Reports page, one use case a folder) |
| **The safety net** | Rate limiting, idempotency, request timeouts, graceful shutdown, a two-layer cache |
| **The boring necessities** | Postgres and Prisma, Redis, background jobs, file uploads with image processing, email |
| **Eyes on it** | Metrics, logs, dashboards, alerts to Discord, optional error tracking |
| **A way to ship it** | CI, a published image, one-command deploys with automatic rollback, tested backups |

The paired [React starter](https://github.com/StoriuSs/React-Starter-No-Keycloak) is the
other half: every sign-in screen, settings, and the profile pages. Either runs
without the other.

## Is it the right starting point for you?

**Yes, if** you are building a JSON API for a web or mobile client, you want
users to sign in, you expect it to be maintained for years, and you would
rather spend your first month on your product than on plumbing.

**Probably not, if:**

- **You want to render HTML on the server.** This returns JSON. Next.js or
  Nest with a view engine is a better fit.
- **You want serverless.** This assumes a long-running process with a
  connection pool, an in-process cache and background workers. None of that
  suits a function that starts and stops per request.
- **You need SAML, LDAP, many social logins, or an admin console for support
  staff.** Sign-in here is an emailed code, a password and Google, written into the
  app ([docs/auth/](./docs/auth/README.md)). Use the
  [Keycloak starter](https://github.com/StoriuSs/nest-starter-hexagonal), the
  same stack with an identity server beside it.
- **It is a weekend project you will not deploy.** Half of what is here is for
  running the thing in production. That half will just be in your way.

## What actually runs

On a server, `docker-compose.prod.yaml` runs this, with nginx installed on the
host in front of it:

```mermaid
flowchart TB
    Browser["Browser or mobile client"]

    subgraph stack["One server"]
        Nginx["nginx on the host<br/>TLS, routing, IP allow-lists"]
        App["NestJS API<br/>auth, users, servers, permissions, realtime, messaging, tasks, notifications, voice, study, social, reports"]
        PG[("PostgreSQL")]
        RD[("Redis<br/>sessions cache, queues, limits")]
        Backup["Backup service<br/>nightly dumps"]
        Mon["Monitoring<br/>Prometheus, Grafana,<br/>Loki, Alloy, Alertmanager"]
    end

    subgraph outside["Outside services"]
        SMTP["Email provider, SMTP<br/>codes and notices"]
        Google["Google<br/>sign-in, optional"]
        LiveKit["LiveKit Cloud<br/>voice and video"]
    end

    Browser -->|https| Nginx
    Browser -.->|sign-in page| Google
    Browser -->|room media| LiveKit
    Nginx --> App
    App --> PG
    App --> RD
    App -->|sends mail| SMTP
    App -->|checks the sign-in| Google
    App -->|join tokens, who is in a room| LiveKit
    LiveKit -.->|webhooks| App
    Backup --> PG
    Mon -.->|scrapes and reads logs| App
```

Twelve containers in production, which sounds like a lot until you count what
they are: **four are the application and its data** (the API, Postgres, Redis,
backups) and the other **eight exist only to watch those four**.

If that ratio bothers you, it is one setting. Grafana Cloud takes the metrics
and logs instead, leaving only Alloy to ship them, and eight containers total:

```bash
MONITORING=grafana-cloud
# plus the endpoints and token Grafana Cloud gives you; compose refuses
# to start without them rather than starting blind
```

Only one outside service is required: **an email provider**, because signing
up, signing in by code and password reset all email a code. Google sign-in is
off until you set its keys; S3 storage, Sentry and Grafana Cloud are optional
too.
[docs/setup/README.md](./docs/setup/README.md) lists every one, with the steps
to get its keys.

**In development**, `pnpm docker:dev` runs the same app, database, Redis and
monitoring on your machine, without nginx and the backup service, and adds
**Mailpit**: an inbox that catches every email the app sends, so the sign-in
codes land there and nothing is delivered for real. The tests add **RustFS**
(S3 without an AWS account). So the email and S3 paths can be built and tested
with nothing to sign up for.

→ [docker.md](./docs/docker.md) for what each file does ·
[monitoring.md](./docs/monitoring.md) for the two modes

## The life of one request

This is the diagram worth understanding. Everything else is detail.

```mermaid
sequenceDiagram
    participant C as Client
    participant N as nginx
    participant Th as ThrottlerGuard
    participant Au as AccessTokenGuard
    participant Tr as TransformInterceptor
    participant Id as IdempotencyInterceptor
    participant Ct as UsersController
    participant H as Command/Query handler
    participant Rp as Repository port
    participant DB as PostgreSQL

    C->>N: GET /api/v1/users/me
    N->>Th: with the real client IP
    Th->>Th: within the rate limit? (per user if the token verifies, else per IP)
    Th->>Au: yes
    Au->>Au: @Public()? otherwise verify the token
    Au->>Au: session still live? account not deleted? (Redis, else Postgres)
    Au->>Tr: request.user is set
    Tr->>Id: (wraps the response on the way back)
    Id->>Ct: not an @Idempotent route, pass through
    Ct->>H: queryBus.execute(...)
    H->>Rp: findById(...)
    Rp->>DB: Prisma
    DB-->>Rp: a row
    Rp-->>H: a domain entity
    H-->>Ct: a result
    Ct-->>Tr: plain data
    Tr-->>C: one envelope, meta + data, in snake_case
```

Four things in that picture explain most of the design:

1. **The throttler runs before authentication.** The other way round, the auth
   guard throws on a missing token and anonymous traffic is never rate-limited
   at all, which is the traffic a rate limiter exists for.
2. **The guard checks the session, not just the token.** A signature proves
   the token was issued; one Redis read proves the session behind it has not
   ended since. That is why signing out, changing a password, or deleting an
   account takes effect on the very next request.
3. **The controller does no work.** It hands a command or query to a handler.
4. **Nothing builds the response envelope by hand.** Every success goes through
   one interceptor and every failure through one filter, so the shape cannot
   drift between routes.

→ [auth/sessions-and-tokens.md](./docs/auth/sessions-and-tokens.md) ·
[rate-limit.md](./docs/rate-limit.md) ·
[BACKEND_RESPONSE_HANDLING.md](./docs/BACKEND_RESPONSE_HANDLING.md)

## How signing in works

Two tokens do the work. The **access token** is a short-lived signed note
(15 minutes) that the client sends as `Authorization: Bearer` on every request.
The **refresh token** is a long-lived secret in an `httpOnly` cookie, a cookie
that page scripts cannot read, so a script injected into the web app cannot
steal it. When the access token expires, the web app swaps the cookie for a new
pair.

```mermaid
sequenceDiagram
    participant W as Web app
    participant A as API
    participant M as Email (Mailpit in dev)

    W->>A: POST /auth/email-code {email, language}
    A-->>M: a 6-digit code
    A-->>W: 202, the same for every address
    W->>A: POST /auth/email-code/verify {email, code}
    A-->>W: access token + refresh cookie (the account is made if the address had none)
    W->>A: GET /users/me, Bearer access token
    A-->>W: the profile, with completed
    Note over W,A: completed is false, so other signed-in routes answer ACCOUNT_INCOMPLETE
    W->>A: POST /auth/complete-account {display_name, username, password, timezone, language, terms_accepted}
    A-->>W: 200 (the same access token now works everywhere)
    Note over W,A: 15 minutes later
    W->>A: POST /auth/refresh (the cookie)
    A-->>W: new access token + new cookie
```

The rest builds on that: Google sign-in ends in the same two tokens, and every
sign-in route has its own rate limits.
[docs/auth/flows.md](./docs/auth/flows.md) has each flow step by step;
[docs/auth/concepts.md](./docs/auth/concepts.md) explains the terms if they
are new.

## How the code is arranged

Two ideas, and they are simpler than their names.

### Hexagonal architecture: the database is a detail

Business rules sit in the middle and know nothing about Postgres, Redis,
S3 or HTTP. They talk to **ports** (interfaces) and the outside world
plugs **adapters** into them.

```mermaid
flowchart TD
    P["Presentation<br/>controllers, DTOs, consumers"] --> A
    A["Application<br/>commands, queries, events, ports"] --> D
    I["Infrastructure<br/>Prisma, Redis, BullMQ, S3"] --> A
    I --> D["Domain<br/>entities, rules, errors"]

    style D fill:#0b6b62,color:#ffffff
```

Every arrow is "depends on", and they all point **inwards**. The domain
depends on nothing. That one rule is what makes the business logic testable
without a database and swappable without a rewrite.

### CQRS: one file per thing the app can do

Instead of a `UsersService` that grows to a thousand lines, each operation is
its own small handler:

```
application/commands/update-profile/update-profile.handler.ts
application/commands/upload-avatar/upload-avatar.handler.ts
application/queries/check-username/check-username.handler.ts
```

**Commands** change data, **queries** read it, and **events** are how one
thing that happened causes others without the first one knowing. Deleting an
account (by the users module's sweep, 14 days after its owner asks, D-141)
publishes `AccountDeletedEvent`; a handler in the auth module ends every
session, and the sweep does not know it exists. (The avatar file is the sweep's
own job, not an event's: it keeps the key until the file's removal is queued,
so a crash cannot lose it.)

### The modules

`src/modules/users/` is the small worked example. Every layer, filled in:

```
users/
├── domain/                     # Knows nothing about anything
│   ├── entities/user.entity.ts
│   ├── errors/                 # UsernameTakenError, and friends
│   ├── ports/                  # user.repository.port.ts, user-settings.repository.port.ts
│   ├── username.rules.ts       # The pattern and why it is that narrow
│   ├── profile-text.rules.ts   # Display name and bio, counted in characters, not UTF-16 units
│   └── user-settings.rules.ts  # Theme, language, switches; the time zone once every 24 hours
├── application/                # What the app can do
│   ├── commands/               # One folder per operation
│   ├── queries/
│   ├── events/                 # Published, plus the handlers that listen
│   └── ports/                  # storage, background jobs, user directory
├── infrastructure/             # The outside world, plugged in
│   ├── persistence/            # prisma-user.repository.ts, prisma-user-settings.repository.ts
│   ├── adapters/               # uploads, BullMQ, the user directory for auth
│   └── mappers/user.mapper.ts  # Database row ⇄ domain entity
├── presentation/               # The edge
│   └── http/                   # Controller and DTOs, one class per file
├── index.ts                    # What other modules may import
└── users.module.ts             # Which adapter fills which port
```

`src/modules/auth/` is the same shape at a larger scale, and the example to
read when your module talks to several outside systems:

```
auth/
├── domain/                     # Errors, repository ports, the password policy, reading a user agent, masking an IP
├── application/
│   ├── commands/               # send-email-code, verify-email-code, complete-account, login, refresh, revoke-session, revoke-other-sessions, delete-own-account, finish-oauth, ...
│   ├── queries/                # sign-in options, list sessions
│   ├── events/handlers/        # Reacting to the users module's events
│   ├── services/               # Shared steps: issue a session, check a code, the limits
│   ├── ports/                  # Hasher, tokens, OIDC, mailer, rate limits, ...
│   └── rate-limits.ts          # Every sign-in limit, in one table
├── infrastructure/
│   ├── adapters/               # Argon2, jose (JWT), openid-client, Redis, BullMQ, Prometheus
│   ├── email/                  # The emails: words per language, the layout, the jobs
│   └── persistence/            # The Prisma repositories
├── presentation/
│   ├── http/                   # The /auth routes in five controllers, by topic; DTOs
│   ├── guards/                 # AccessTokenGuard, global
│   ├── rate-limit/             # The throttler's key for signed-in routes
│   └── consumers/              # Sends the emails (the hourly clean-up runs from src/maintenance)
└── auth.module.ts
```

The auth module imports only what the users module publishes in its
`index.ts` — the `USER_DIRECTORY` port, the events it reacts to, the
deletion rule `deletesAt`: the way two modules talk without importing each other's
insides, and an ESLint rule keeps it that way. [docs/auth/in-the-code.md](./docs/auth/in-the-code.md) maps
it file by file.

`src/modules/servers/` (servers, channels, roles, invites, moderation) has
too many use cases for one folder each, so it groups them by area:

```
servers/
├── domain/                     # The rules as pure functions: names, layout, roles, invites, moderation, membership
│   ├── errors/                 # One file per area: server, channel-layout, invite, role, moderation, membership
│   └── ports/                  # The five repository ports
├── application/
│   ├── commands/<area>/        # <area>.commands.ts + <area>.handlers.ts, for server, channel-layout, invite, role, moderation
│   ├── queries/<area>/         # The same, for server, invite, role, moderation
│   ├── events/                 # ServerChangedEvent, MemberChangedEvent: published after each commit, for realtime (D-178)
│   │                           #   and the other modules that follow a server (messaging, tasks, notifications)
│   ├── events/handlers/        # A deleted account leaves its servers (AccountDeletedEvent of users); a moderation and a
│   │                           #   server handed over go in the person's inbox through NOTIFIER (Notify* handlers), and
│   │                           #   joining again reads one's old kick or ban there (NotifyJoinedMemberHandler, D-202)
│   ├── services/               # ChangeLayout, ChangeRoles, Moderate, ChangeMembership: lock, decide, write, clear the
│   │                           #   permission cache, then publish what changed
│   └── ports/                  # Icon storage, file clean-up, invite guess limit, system messages; MEMBERSHIP,
│                               #   CHANNEL_DIRECTORY and ROLE_DIRECTORY, which this module answers for realtime and messaging
│                               #   (MEMBERSHIP also says since when, for where unread starts)
├── infrastructure/
│   ├── persistence/            # The Prisma repositories, auth's SERVER_OWNERSHIP answered (prisma-server-ownership.adapter.ts),
│   │                           #   MEMBERSHIP, CHANNEL_DIRECTORY and ROLE_DIRECTORY answered (prisma-membership /
│   │                           #   prisma-channel-directory / prisma-role-directory.adapter.ts),
│   │                           #   the shared select (membership.selections.ts) and row locks (server-locks.ts)
│   └── adapters/               # Icon storage, BullMQ clean-up, the system messages not written yet
├── presentation/http/          # Five controllers by area, the presenter, one DTO class per file
├── index.ts                    # What other modules may import: MEMBERSHIP, CHANNEL_DIRECTORY, ROLE_DIRECTORY, the two events,
│                               #   the daily clean-up's command
└── servers.module.ts           # ServersModule, and the global ServerOwnershipModule (D-160)
```

`src/modules/permissions/` answers what a member may do in a server. It
publishes two ports in its `index.ts`, `PERMISSION_CHECKER` (ask, served
from Redis) and `PERMISSION_CACHE` (tell it what changed after a commit),
plus the pure rules a write calls on rows it has locked. Its database
reader is `infrastructure/persistence/prisma-access-source.adapter.ts`.
`servers` depends on it, never the reverse. A write in `servers` that changes
roles, members or channels decides on rows it read under a lock, so it calls
those rules itself; one whose outcome does not depend on the hierarchy (a
name, an icon, an invite) asks `PERMISSION_CHECKER`
(`application/services/require-permission.ts`).

`servers` and `auth` need each other, and the code still points one way,
`servers` → `auth` (D-160): handing a server over asks auth's
`CURRENT_PASSWORD` port for the owner's password; deleting an account asks
auth's own `SERVER_OWNERSHIP` port, which `servers` answers from its tables
and gives to every module through the small global `ServerOwnershipModule`,
so `AuthModule` never imports `ServersModule`. It also hears the users
module's `AccountDeletedEvent` (imported from `@/modules/users`) to take a
deleted account out of its servers.

`src/modules/realtime/` is the socket side (SRS 5.2, ARCHITECTURE 3). A
client buys a 30-second, one-use ticket with `POST /realtime/ticket`, then
opens socket.io with it; `presentation/gateways/realtime.gateway.ts` turns
the handshake into one `OpenConnectionCommand`, which spends the ticket,
checks the session is still live (auth's `PRINCIPAL`) and works out the
rooms: the person's, the session's, each server (servers' `MEMBERSHIP`) and
each channel they may view, text or voice (`PERMISSION_CHECKER`; a voice
room's channel carries its list of people, D-205). Other modules send
events through its `EVENT_PUBLISHER` port. It hears auth's
`SessionsEndedEvent` (every way a session ends goes through auth's
`SessionEnds`) and cuts those sessions' sockets off, and auth's
`AccountDeletionRequestedEvent`: the account shows offline at once
(`HideDeletedAccountPresenceHandler`, D-182), not after the 60 seconds a
closed tab is held for. It hears servers'
`ServerChangedEvent` and `MemberChangedEvent` (D-178): it moves the
sockets concerned into the rooms they may be in now (`SOCKET_ROOMS`,
`application/services/room-moves.ts`, the same `serverRooms` rule as on
connecting) and tells the members `<topic>.<action> {server_id}`, after
which each reads the server again. socket.io itself, with
its Redis adapter for several instances, is set up in
`src/shared/infrastructure/websocket/redis-io-adapter.ts`.

Presence lives here too (REQ-AUTH-07, ARCHITECTURE 3.3, D-174). Each tab's
socket is kept in Redis (`redis-presence-store.adapter.ts`) as it connects,
beats every 30 seconds (`heartbeat`), says it is unused (`presence.idle`)
and closes; `application/services/presence.ts` works out what others see
with `domain/presence.rules.ts` (the status chosen in users' settings, read
through `USER_DIRECTORY.presenceOf`) and tells it as `presence.updated` to
the person's servers. `presence-sweep` (src/maintenance, every 15 seconds)
takes offline those not heard from for 60 seconds. Other modules read it:
messaging through `PRESENCE` (@here), notifications through `PRESENCE` too
(whether a kicked or banned person has a live tab, D-187), servers through its own
`PRESENCE_READER` port, answered by the global `PresenceReaderModule` here
(as D-160). Every change to one person runs under their short Redis lock
(`underLock`). A tab's `typing.start` becomes `ReportTypingCommand`, whose
handler publishes `TypingSignalledEvent`: typing is messaging's (D-176).

`src/modules/messaging/` holds the messages of text channels and of voice
rooms' chat (SRS 4.4; a room's chat reads and posts as a text channel, in
the room or not, and has no pins: D-213), grouped by area like `servers`. `POST /channels/{id}/messages` asks servers'
`CHANNEL_DIRECTORY` which server the channel is in, then
`PERMISSION_CHECKER` what the person may do there
(`application/services/channel-access.ts`), counts the message per person
(`sending-limits.ts`, open while Redis is down), saves it (a nonce its author
already used answers with that message) and publishes `MessageCreatedEvent`,
which an event handler sends to the channel's sockets through realtime's
`EVENT_PUBLISHER`. `GET` reads history pages by id (`before`, `after`,
`around`); each message quotes the one it answers (`reply_to`).
`PATCH` / `DELETE /messages/{id}` (a second controller, `message.controller.ts`)
find the message and its channel together (`message-access.ts`: a deleted
message, or one in a channel the person cannot view, is the same 404), edit
or soft-delete it (the row stays, emptied, for the replies to it) and publish
`message.updated` / `message.deleted` the same way. The same controller gives
and takes off reactions (`PUT` / `DELETE /messages/{id}/reactions/{emoji}`,
`GET` for a tooltip's first three names); a third, `pin.controller.ts`, pins
and unpins (`/channels/{id}/pins`). Limits that must hold under concurrent
requests (20 emoji a message, 50 pins a channel) are decided by a pure rule
(`domain/reaction.rules.ts`, `pin.rules.ts`) that the repository calls inside
its transaction, under a lock (the message row; an advisory lock per
channel's pins), the shape of servers' `join`. A pin also saves the system
message "<who> pinned a message" in that transaction. History and the pins
read each message's reactions as the reader sees them (`me`); events carry
`reaction.added` / `reaction.removed` / `pins.updated` instead.

Files (REQ-MSG-04, `attachment.controller.ts`) go from the browser straight to
the storage: `POST /attachments` checks the person may send files in the
channel and the name's type (D-92, D-177) and answers an S3 presigned POST
form (D-165) through `ATTACHMENT_STORAGE`, an adapter over `UploadService`;
`POST /attachments/{id}/complete` reads what arrived and checks it with the
pure `domain/attachment-content.rules.ts` (a signature, the names in an
Office zip, UTF-8 text; an image is decoded for its thumbnail and size), and
deletes a file that is not what its name says. A message takes up to 10
checked files of its sender's, each once: the repository attaches them in
the message's transaction, only those no message holds yet. Every message
carries its files with read links that end after an hour (`GET
/attachments/{id}/url` gives new ones). `attachments-clean-up`
(src/maintenance, hourly) removes the files no message holds and queues their
deletion on `file-cleanup`.

A ban may delete the member's messages of the last day or week (D-181):
servers' `MemberChangedEvent` carries the window, and
`DeleteBannedMessagesLaterHandler` queues a job on messaging's own
`messaging` queue (`MESSAGE_PURGE`, a BullMQ adapter). `MessagingJobsConsumer`
(`presentation/consumers/`) sends `DeleteRecentMessagesCommand`, which goes
through the server's channels (servers' `CHANNEL_DIRECTORY`) and deletes
100 messages at a time, each as a delete from the menu (the repository's
`removeRecent`, rows locked), telling each batch to its channel as
`message.bulk_deleted`. A failed batch fails the job, and the queue runs it
again.

Link previews (REQ-MSG-11, D-116, D-266) come after the message: sending,
and an edit that changes the text, queue a job on its own `link-previews`
queue (`LINK_PREVIEW_QUEUE`, run once, five at a time, dropped after a minute) when the text has a link without a
card; the pure `domain/embed.rules.ts` picks the first 3 different links
outside code, NezFocus's own left out, and says what an edit keeps.
`FetchLinkPreviewsCommand` asks `LINK_PREVIEWS` for each page, writes the
cards to `Message.embeds` only if the text and cards are still those read,
and publishes `message.updated`. The adapter (`link-previews.adapter.ts`)
fetches through `public-http.ts`, the guard against server-side request
forgery: http / https on 80 / 443 only, the host looked up once and every
address checked public (`net.BlockList`), the connection made to exactly
that address, each of 3 redirects checked again, 3 seconds, 1 MB of a page
and 5 MB of a picture. `open-graph.ts` reads the `<meta>` tags; the
picture is made smaller into storage once per address (`LinkImage`), and
each page is kept in Redis for 24 hours. `DELETE /messages/{id}/embeds/{index}`
takes a card away for everyone, checked as a delete; the card keeps its
place. `link-images-clean-up` (daily) forgets the pictures no message shows.

Mentions are tokens in the text (`<@id>`, `<@&id>`, `<#id>`, `@everyone`).
Sending and editing decide them in `application/services/mentions.ts`: the
pure `domain/mention.rules.ts` finds the tokens where the client draws text
(`domain/message-markdown.ts`, a copy of the client's formatting parser: a
token in code or a link counts for nothing, D-172), turns a role the author
may not mention into its name as words (roles come from servers'
`ROLE_DIRECTORY`), keeps @everyone only with MENTION_EVERYONE, and gives a
`MessageMention` row to each person mentioned or answered who may view the
channel, never the sender (D-39, D-164). Every message comes with the people
and roles it names, read as they are now (`mention_users`, `mention_roles`,
D-171); servers' `GET /servers/{id}/roles/mentionable` lists the roles the
composer may suggest.

Unread is worked out when read (D-164): a `ReadState` row keeps only the last
message read, and `read-state.controller.ts` answers `GET /me/read-states`
(every text channel the person may view, server by server, from servers'
`MEMBERSHIP` and `PERMISSION_CHECKER`) and `POST /channels/{id}/ack` (marks a
message of the channel, never back; tells the person's other tabs
`read_state.updated`). One SQL statement per server counts unread messages
and mentions up to 100 (`prisma-read-state.repository.ts`); someone who never
read a channel stands where they joined its server (`domain/read-state.rules.ts`,
D-170). An event handler marks a sent message read for its author (D-173).

`src/modules/tasks/` holds the Task Boards of text channels (SRS 4.7),
grouped by area like `servers` (D-190): `commands/task/`, `commands/assignee/`,
`queries/task/`, `queries/mine/`. Every board route opens the board first
(`application/services/board-access.ts`): servers' `CHANNEL_DIRECTORY` for
the server, then `PERMISSION_CHECKER`, whose cached channels say whether the
board is on (D-189): a channel one may not view is the same 404 as none, a
board that is off a 403 with `reason: task_board_disabled`, and a member timed
out changes nothing (D-188). Who may change what, a due date still ahead
(only when it changes, D-96) and the history each change writes are pure
rules (`domain/task.rules.ts`) that the repository calls on the task under
its row lock (`services/change-task.ts`), the shape of messaging's pins; the
limit of 500 tasks not done a channel is counted under an advisory lock per
channel. Titles are searched without accents through a folded copy
(`titleSearch`, made by `domain/task-text.rules.ts`, a trigram index). Each
write answers with the task as it now is, the same view `task.created` /
`task.updated` carry to the channel's sockets (D-191); the done tasks come 50
at a time after the last one the client holds. The view marks the people who
no longer view the channel and a creator who left the server, read from the
permission cache as it is built (`services/task-views.ts`, D-194). A member
who leaves a server comes off its tasks through the module's own `tasks`
queue (D-195): `UnassignLeftMemberLaterHandler` queues a job on servers'
`MemberChangedEvent` (`TASK_JOBS`, a BullMQ adapter), and `TasksJobsConsumer`
sends `UnassignLeftMemberCommand`, which takes them off every task of the
server in one transaction with a line of history done by no one, unless they
joined again meanwhile. The same queue sends the due-date reminders
(REQ-TASK-04, `commands/reminder/`): after each write
`ScheduleTaskRemindersHandler` sets the marks still ahead, 24 and 2 hours
before (`domain/reminder.rules.ts`), each a delayed job named by the task, the
mark and the due date, and drops those of a due date moved, a task done or
deleted; a board turned on again sets its tasks' reminders again. The job
reads the task again, then writes the inbox items and posts messaging's
`PostTaskDueCommand` over the bus. After each write the people on a task get
their inbox items through `NOTIFIER` (`NotifyTaskPeopleHandler`: given a
task, no one left on it, D-98, D-95); a task deleted names everyone who may
have had one (D-200). The To-do page's `GET /me/tasks` (`queries/mine/`,
D-186) gathers one's tasks from every server: `services/my-boards.ts` reads
the permission cache once per server one has tasks in for the channels one
still views with the board on, the repository filters by them in one query,
and `domain/due-group.rules.ts` puts each task not done in its group by due
date in the time zone of one's settings.

`src/modules/notifications/` holds the inbox (SRS 4.8), grouped by area:
`commands/item/` (a message's items), `commands/task-item/` (a task's items,
which keep its title and due date as they were, D-98), `commands/server-item/`
(a server handed over and a kick, ban or timeout, which keep the server's
name; a kick or ban is read when the person has a tab open, D-187, D-201),
`commands/read/` (the inbox's marks, a channel read, and a server joined
again, which reads one's kick and ban items of it, D-202), `queries/inbox/`. Other modules put items
in only through its `NOTIFIER` port (D-185), given by the global
`NotifierModule`: messaging's `NotifyMessageMentionsHandler` works out after
a message is saved whom it is about (its mention rows, @here, and the
members who view the channel for @everyone and @role, from servers'
`MEMBERSHIP.channelMembers`), and `domain/notification.rules.ts` gives each
one item for the strongest reason, never to the author, adding and taking
off items when the message is edited (D-183, D-188). A deleted message takes
its items with it, and every time a channel is read (ack, or sending there)
its items up to there are read; one for a message already read is written
read (D-199). The inbox reads the permission cache once per server for the
channels one views now, so the page and the unread count filter alike
(`services/inbox.ts`); moderation items show even after one is put out, an
owner item while one is still in the server; the messages its items show come from
`MESSAGE_PREVIEWS`, which messaging answers (D-198). Items older than 90
days go with a daily maintenance task, and an account deleted for good loses
its own inbox at once (`events/handlers/`, users' `AccountDeletedEvent`, D-203).

`src/modules/voice/` holds voice and video rooms (SRS 4.5). LiveKit carries
the media (D-204: a local server in development, the tests and CI, LiveKit
Cloud in production); the module sits behind its `MEDIA_ROOMS` port, which
the `LiveKitMediaRooms` adapter answers: join tokens that grant what one's
permissions allow (D-210), who is in a room, putting a person out. Who is in
which room now is the `VoiceState` table, one row per person, written only
from LiveKit's word: `POST /voice/token` grants a token (putting one out of
any other room first: one connection per account), and the row comes with
LiveKit's webhook (`POST /voice/livekit-webhook`, public but signed, checked
by the `MEDIA_EVENTS` port; each event taken once by its id in Redis,
`EVENT_RECEIPTS`; a late or out-of-order one ignored by the rules in
`domain/voice-state.rules.ts`). Every change to a person's row is decided
under an advisory lock of that person. A maintenance task sets the rows
right against LiveKit every minute (D-210). Each change becomes
`VoiceStateChangedEvent`, and the room's viewers hear the whole list again
(`voice_state.updated` to `channel:<id>`, D-205); the same lists are in the
rooms of `GET /servers`, through servers' `ROOM_PEOPLE` port, answered by
the global `RoomPeopleModule` here. The study module asks who is in a room
through `VOICE_ROOMS` (ids and times only, D-225), and hears each event: a
`left` says whether LiveKit lost the connection (`lost`: its
participant_left, or the reconciliation no longer finding them), which
study keeps 3 minutes (D-215); every other leaving is meant or made, and a
participant_left LiveKit sends because the server put them out or the room
went says so (its disconnect reason). `POST /voice/leave` also publishes
`VoiceLeaveRequestedEvent`, as LiveKit's leave often comes first (D-228). A tab's microphone and camera come over
its socket (`voice.self_state`, D-206), received by realtime and handed on.
Moderators mute, unmute and put people out (`commands/moderation`, D-207):
MUTE_MEMBERS / MOVE_MEMBERS in the room and a higher rank, the mute being a
change of what LiveKit lets the person send: no sound at all, the
microphone and a shared screen's sound. The server puts people out
too (D-212): handlers of servers' `MemberChangedEvent` (kick, ban,
leaving, timeout, a role) and `ServerChangedEvent` (roles, channels, a
deleted channel or server) set each person in its rooms right, telling
them why (`voice.disconnected`); the reconciliation empties the rooms of
deleted channels too, and puts out anyone in a room they may no longer be
in, as a webhook join of such a person does at once. What one person may
send is decided and set one change at a time, under their `voice-media:`
lock (`inMediaTurn` of the repository). Each person in a room's list carries their roles
and whether they own the server, for the moderators' menus (D-205).
A room shares one screen at a time (D-101): the webhooks of a screen's
track mark its person sharing, and a second one meets the partial unique
index of `VoiceState`, so its track is muted at LiveKit and its person told
who shares (`voice.share_rejected`); the reconciliation sets right a screen
whose start or stop was lost.

`src/modules/study/` holds study sessions (SRS 4.6, ARCHITECTURE 5): Room
Sessions in study rooms, Solo sessions, the seconds studied each day and
streaks. So far (M5 L1) its tables and their checks (`study.prisma`, D-216,
D-223: a Solo has one `Participation` like a person in a room, and one open
`Participation` per person keeps anyone from being counted in two sessions),
its settings (`STUDY_MINUTE_MS`, the length of a study minute, shortened only
by the end-to-end tests, D-221) and its queue, `study`, for the timed jobs of
the sessions to come (L3, L4). Since L2 it counts the seconds studied: pure
rules in `domain/` (the overlap of a stay with the focus stretches, split by
the days of the person's zone, 16 hours a day at most, the streak) and one
count written by `infrastructure/persistence/study-counts.ts` in the
transaction of whatever caused it (D-224), its locks in a fixed order;
whoever counts publishes `StudyCountedEvent` after the commit, as does
whoever opens a participation `ParticipationOpenedEvent` (a start with people
present, a join, a Solo; D-232), and the person hears `streak.updated`, its
numbers read again after the commit (`todayOf`, `counted_until` null once in
no session; with `session_seconds`, their seconds in that session, every
stay added, for "31 phút đã học được giữ" before a call, D-255 7b). Since L3a, Room Sessions: started from inside
a study room (`POST /channels/{id}/focus-session`, everyone in the room,
read through voice's `VOICE_ROOMS`, taking part) and controlled
(`POST /focus-sessions/{id}/pause|resume|skip|stop|config`, each sent with
the version the client saw: an older one changes nothing, D-225). The state
machine is pure (`domain/focus-session.rules.ts`); the repository locks the
room (a start) and the session row, decides on it as it is, writes the focus
stretches and counts everyone in the same transaction. After the commit
`FocusSessionChangedEvent` tells the room (`focus_session.*` to
`channel:<id>`, D-222), sets the job that ends the phase on the `study`
queue (`focus-<sessionId>-<version>`, dropped when the version moved on), and
says a start or an end in the room's chat through messaging's
`PostStudySessionCommand`. A phase ends when it was due, not when its job
runs; `study-sweep` (src/maintenance, every minute) runs the phase ends whose
job was lost. Each voice room of `GET /servers` carries its session
(`focus_session`, D-220), through servers' `ROOM_SESSIONS` port, answered by
the global `RoomSessionsModule` here. Since L3b, who is in a session
(`commands/room-presence`): voice's `VoiceStateChangedEvent` opens a
place for one who comes into a room with a session, under the room's lock
as a start takes it; one who leaves is counted and closed at once, one whose
connection was lost is away and keeps their place and their Host 3 minutes
(`away-<participationId>-<sinceMs>`, D-215). A Host gone hands over to
whoever came first of those present who may start (`nextHost`); with none,
the first who may and comes in. Since L6a, a place closed in a Room Session
(a leaving, or the end with them present) publishes `ParticipationClosedEvent`
after the commit, and its person hears `focus_session.left` with their seconds
in the session, every stay added, for the toast of leaving; the Host asks who
would control next (`GET /focus-sessions/{id}/next-host`, the same `nextHost`,
the Host left out) before leaving (D-233). Nobody present marks the room empty
(`FocusSession.emptySince`), and 5 minutes on it ends
(`empty-<sessionId>-<sinceMs>`, D-227). Servers' `ServerChangedEvent`
reads a server's rooms again: one turned off or deleted ends its session.
The sweep runs these timers too when their job was lost, and sets every
room's people against who is really in it. Since L4a, the Solo
(`commands/solo-session`, `POST` / `GET /me/solo-session`): started with the
cycle sent or the last Solo's (25/5 the first time), controlled through the
same routes by its person only, waiting 10 minutes for Học tiếp
(`/focus-sessions/{id}/continue`) once a break ends and ended as expired
when its wait is not taken up, by the same phase job; its person hears
`solo_session.updated`. Becoming a participant of a Room Session ends it in
the same transaction (`joined_room`, D-103), and auth's `SignedOutEvent`
(the Đăng xuất button only) or `AccountDeletionRequestedEvent` ends it too
(`signed_out`, D-229). Since L7a, a Solo carries its seconds counted so far
(`countedSeconds`, its one participation's, read again after the change's
count), so the questions before it yields to a Room Session name its minutes
(D-234). Since L4b, the Stats page (`queries/study-stats`,
`STUDY_STATS_REPOSITORY`): `GET /me/study-stats` gives every number of a week
or month from DailyStudy (the days, the period before, the 4-week grid, the
best other week, the streak), and `GET /me/study-sessions` one's sessions of
it, 20 a page after the last line's session, each room named as one may know
it now through servers' `CHANNEL_DIRECTORY` (D-230).

`src/modules/social/` holds friends, blocks, direct messages and one-to-one
calls (SRS 4.9, ARCHITECTURE 9). So far (M6 L1) its tables and their checks
(`social.prisma`, D-242): a pair of people is one row, smaller id first, for
a friendship and for a conversation; a block has a direction; one open call
per conversation. A conversation's messages are a `Channel` of type `dm` with
no server (D-167, `Channel_dm_check`), so messaging's tables need nothing
new; every read of a server's channels names its server, and servers'
`CHANNEL_DIRECTORY` finds no server for one, so to tasks, voice and study it
is not found (`serverChannelType` in servers' and permissions' adapters says
so to TypeScript). Social writes that `Channel` row with its `DmChannel`, in
one transaction (D-244).

Friends and blocks (M6 L2, D-237, D-242, D-243) group by area like the
modules above: `commands/relationship` (a request by username or from a
profile, accepting, and one route that declines, cancels or unfriends),
`commands/block`, `queries/relationship` (the list, read once, and one
person after a change, D-159) and `queries/person` (`GET /users/lookup`,
`GET /users/{id}/profile`: routes under `users/` in this module, with the
servers two people share from servers' `MEMBERSHIP`). What each action does
is a pure function, `decideRelationship` in `domain/relationship.rules.ts`,
run by the repository under the pair's advisory lock
(`relationship:<low>:<high>`); `services/change-relationship.ts` checks whom
it names (an account waiting to be deleted is asked nothing, D-243) and
counts the day's 50 requests in the sender's time zone. After the commit,
`relationship.*` goes to both people, each as they see the other (someone
blocked only hears the friendship go), and the inbox items go through
notifications' `NOTIFIER`. The module answers realtime's `FRIENDS`
(presence goes to friends too) and notifications' `BLOCK_LIST` (no item for
someone who blocked the one acting; items of people one blocked hidden from
the inbox until unblocked) through the global `FriendsModule` and
`BlockListModule`.

Direct messages (M6 L3, D-238, D-242, D-244) are the areas `commands/dm`
(opening one, made under the pair's lock with its `Channel` row; closing one
on one's side) and `queries/dm` (`GET /me/dms`, one DM for the answer of
`POST /me/dms`, and what other modules ask). Who may message whom is a pure
function, `mayMessage` in `domain/dm.rules.ts` (friends, or a shared server
with a recipient who lets server members write; never across a block or to an
account gone), read for a whole list at once by `services/dm-reach.ts`;
whether a DM shows in one's list is `isShownDm` (never closed, or a message
after the close mark, both on the app's clock, which stamps messages too). A DM's messages go
through messaging's routes: messaging defines `DM_ACCESS`, which this module
answers through `DmAccessModule` (its two people, whether one may still
write, the DMs shown in a list for their unread, whom one blocked so their
messages count neither way, D-250), and gives this module `LAST_MESSAGES`
for the list (a system message with its `systemData`: a call's row). Realtime defines `DM_CHANNELS` (the DM rooms a
socket joins when it connects), answered through `DmChannelsModule`, and
gives `DM_ROOMS` (a new DM's two people into its room at once).

Calls (M6 L4a, D-239, D-242, D-245) are the areas `commands/call` (calling
from a DM, answering, declining, hanging up, the 45 seconds of ringing) and
`queries/call` (one call for the answer of each command, D-159, and
`GET /me/call`: the call one makes or is in, and up to two ringing to one).
What each command does is a pure function of `domain/call.rules.ts`, decided
on the open calls of the people it is about, read under their advisory locks
(`call:<userId>`, smaller id first: being busy is a person's, not a DM's): a
person either makes or is in one call, or is rung by up to two; a call to
someone busy is made missed at once, two calling each other in one DM meet
in one call, a command that comes after the call changed answers it as it
is. Each change raises the call's `version`; a call made ringing gets a job
on the `social` queue (`call-<id>-ring-<version>`), and `call-sweep` misses
those whose job was lost. After the commit (`CallChangedEvent`), `call.*`
goes to the two (`call.ringing` to every tab of the callee), and a call over
writes its `call_ended` message in the DM through messaging's
`PostCallEndedCommand` (the caller's own, so unread for the callee); for a
missed call messaging first writes the callee's `missed_call` item through
`NOTIFIER`, naming that message and keeping whether it was video in its
`data` (`call.video`, D-255 3), then lets the DM hear it, so a tab reading
the DM reads the item with it. A block, or an account starting to wait for
deletion, ends its calls at once.

A call's media (M6 L4b, D-239, D-242, D-246) is the area
`commands/call-media`. Voice stays the one module that speaks to LiveKit:
it gives social the port `CALL_MEDIA` (tokens for the room `call:<id>`,
who is in it, putting a connection out, closing it; the class `CallMedia`
in `voice/application/services`) and turns the webhooks of `call:` rooms
into `CallMediaChangedEvent`. `POST /calls/{id}/join` answers the call and
a token while it is active (none while ringing or over); the token takes
its person out of their voice room first, and a voice room's token ends
the active call one is in, which voice asks of social through
`ACTIVE_CALLS` (social's global `ActiveCallsModule`), and again when the
join's webhook comes (a call answered in another tab meanwhile), or when
the reconciliation writes a join whose webhook was lost: one media
connection per account. Who of the two is in the room is a `CallParticipant` row each,
written under the call's locks by the pure rules of
`domain/call-media.rules.ts` (someone not of the call, or a call not
active, put out); every join or leave that writes a row raises the call's
version and sets its one media job again (`call-<id>-media-<version>`): not both in 15
seconds after answering, `failed`; one out 30 seconds, `ended` at the time
they left. `call-sweep` runs a deadline whose job was lost, writes the
joins and leaves the webhooks lost and closes rooms no active call has; an
active call over closes its room; an ended sign-in session puts its call
connection out (D-214).

The study activity line (M6 L5, D-240, D-247) is the same for every viewer:
the kind of room one is in (`study` or `voice`) and one's Solo, or null when
"Show study activity" is off, the status chosen is invisible, one is in an
active call, or studies nowhere: the pure `activityOf` of
`domain/activity.rules.ts`. The class `StudyActivities` in
`application/services` reads it for a whole list at once (the settings
through users' `USER_DIRECTORY`, the rooms through voice's `VOICE_ROOMS`,
which are study rooms through servers' `CHANNEL_DIRECTORY`, Solos through
study's `SOLO_SESSIONS`, its own active calls). Lists, DMs and profiles carry
it where they carry presence; servers' member list asks for it through
`MEMBER_ACTIVITY` (social's global `MemberActivityModule`). After a change
that may change it (a voice room joined or left, a Solo's change, a status
or the switch saved, a call becoming active or ending, a server's channels
changed), `AnnounceActivityHandler` sends `activity.updated` to each server
of the person and each friend, as presence goes; never a change of someone
hidden (`mayTellActivity`), and read and sent under the person's advisory
lock (`ACTIVITY_LOCK`, `PrismaActivityLock`), so the last line sent is the
one now.

`src/modules/reports/` holds reports of a message or a member's profile in a
server (SRS REQ-SAFE-01, D-112 → D-114, D-259, D-264), one use case a
folder: `commands/create-report`, `resolve-report-target`,
`close-reports-of-deleted-messages`, `clean-up-report-files`;
`queries/get-report-recipients`, `list-report-targets`,
`get-report-counts`. Reports are grouped by what they are about, a
`ReportTarget` (`reports.prisma`): one open per message and per profile
(partial unique indexes), with a copy of the thing taken at its first
report; its files and pictures are copied under `reports/<target id>/`
(D-259) and listed in `ReportFile`, which the daily `reports-clean-up`
empties once a server removed for good took its targets. Who receives a
server's reports, and what of them each sees, is `services/report-access.ts`
(the owner, ADMINISTRATOR, roles with `MANAGE_MESSAGES`; never about
oneself; a message's only to who views its channel). A new report takes the
server's advisory lock (`reports:<serverId>`): the receivers who saw no open
target before get a `reports_pending` item (one a wave, D-113). Handling one
claims the target first, then sends servers' `TimeoutMemberCommand` /
`KickMemberCommand` / `BanMemberCommand` and messaging's
`DeleteMessageCommand` over the bus, so their rules stand; a refusal opens it
again. Messaging gives it `REPORTED_MESSAGES` (the message to copy, what
became of it, links to the copies), and its `MessageDeletedEvent` /
`MessagesBulkDeletedEvent` now say who deleted, so a moderator's deletion
anywhere closes the reports of a message (D-114) and its author's does not.

Copy one of these shapes for your own modules: one folder per use case while
there are few; grouping by area once there are many is the owner's call, so
ask first. There is a step-by-step in
[adding-a-module.md](./docs/adding-a-module.md), and its "Names and places"
table says where each kind of file goes.

→ [hexagonal-architecture.md](./docs/hexagonal-architecture.md) ·
[cqrs-guide.md](./docs/cqrs-guide.md)

## What is already handled for you

The cross-cutting things, mostly in `src/shared/`, and authentication in its
own module. You inherit these without writing anything.

| | What it does for you | Where |
| --- | --- | --- |
| **Authentication** | Sign-up and sign-in by an emailed code (one flow), a "complete your account" step (username, password, time zone, language, Terms) that gates every other signed-in route (`ACCOUNT_INCOMPLETE`, `@AllowIncomplete()`), sign-in with a password, password reset and change. Short access tokens, a rotating refresh cookie that notices when it was stolen, revocation on the next request. Google sign-in, account deletion with the password (`POST /auth/account/delete`), which waits 14 days and can be taken back (`POST /auth/account/restore`, `ACCOUNT_PENDING_DELETION`, `@AllowPendingDeletion()`; D-141). Emails in Vietnamese or English. `@Public()`, `@Roles()`, `@CurrentUser()`. CLI: `pnpm user:promote` | `src/modules/auth/` · [docs/auth/](./docs/auth/README.md) |
| **Rate limiting** | A per-route limit on every route, per user when the request has a valid access token and per IP otherwise (D-135), counted in Redis so the limit is the limit across every instance. On top, the sign-in routes count per address, per IP and per account (`rl:*` keys) | [rate-limit.md](./docs/rate-limit.md) · [auth/rate-limits.md](./docs/auth/rate-limits.md) |
| **Idempotency** | A retried payment or a double-tapped button does the work once. `@Idempotent('1h')` on the route | [idempotency.md](./docs/idempotency.md) |
| **Caching** | Two layers, memory in front of Redis, with a clear rule about which state may use which | [cache.md](./docs/cache.md) |
| **Responses** | One envelope for every success and every error, `camelCase` in the code and `snake_case` on the wire | [BACKEND_RESPONSE_HANDLING.md](./docs/BACKEND_RESPONSE_HANDLING.md) |
| **Validation** | Unknown fields rejected, failures returned as a 422 naming every bad field, nested ones included | [common-utilities.md](./docs/common-utilities.md#pipes) |
| **File uploads** | Size and type enforced while streaming, images converted to WebP with metadata stripped, a concurrency cap so uploads cannot exhaust memory | [upload-module.md](./docs/upload-module.md) |
| **Background jobs** | BullMQ, with retry policies chosen rather than defaulted, and schedules held in Redis so they fire once across instances | [BULLMQ-GUIDE.md](./docs/BULLMQ-GUIDE.md) |
| **Database** | Prisma with migrations, soft delete, a pool that closes properly on shutdown | [prisma-module.md](./docs/prisma-module.md) |
| **Showing people** | Anyone shown to someone else (an author, a member, a ban, an invite's creator) is read through `SHOWN_PERSON` / `shownPerson`, or `shownSql` in raw SQL; a handler holding a user from `UserDirectoryPort` asks `isHidden`. An account deleted, or waiting 14 days to be, has no name, username or picture (D-182). `test:structure` refuses a module outside `users` and `auth` (and maintenance) that selects a name or picture column itself | [`shared/domain/shown-person.ts`](./src/shared/domain/shown-person.ts) · [`shared/infrastructure/persistence/shown-person.ts`](./src/shared/infrastructure/persistence/shown-person.ts) |
| **Email** | Handlebars templates over plain SMTP, sent from a queue. No provider is named anywhere, so any of them works | [core-infrastructure.md](./docs/core-infrastructure.md#email) |
| **Logging** | Structured JSON, one line per request, a `request_id` tying everything together, secrets and codes redacted | [logging.md](./docs/logging.md) |
| **Metrics** | Prometheus, recorded on the matched route so one series does not become a million; sign-in events counted too | [monitoring.md](./docs/monitoring.md) |
| **Health** | Three probes for three different askers: Docker, a load balancer, a human | [core-infrastructure.md](./docs/core-infrastructure.md#health-checks) |
| **Shutdown** | In-flight requests finish, connections close in the right order, the process exits on its own | [graceful-shutdown.md](./docs/graceful-shutdown.md) |
| **API contract** | OpenAPI generated from the code and committed, so a changed response shape shows up in a diff | [openapi.md](./docs/openapi.md) |

Most of these entries exist because the naive version was wrong in a way that
only shows up in production. The pages say which way.

## The operational half

Roughly half of this repository is about running the thing rather than writing
it.

```mermaid
flowchart LR
    Dev["git push"] --> CI["CI<br/>lint, types, tests,<br/>audit, image scan"]
    CI --> Img[("Image tagged<br/>with the commit")]
    Btn["Deploy button,<br/>or ./deploy.sh"]

    subgraph Srv["On the server"]
        direction TB
        Backup["back up first"] --> Migrate["migrate once"]
        Migrate --> Start["start the new release"]
        Start --> Check{"healthy?"}
        Check -->|yes| Keep["promote, prune old releases"]
        Check -->|no| Roll["roll back by itself"]
    end

    Btn --> Backup
    Img -.->|pulled by| Start
```

| | | |
| --- | --- | --- |
| **CI** | Lint, types, unit, e2e and integration tests, a dependency audit, a container scan, and an image tagged with the commit | [ci.md](./docs/ci.md) |
| **Deploys** | One image per commit. Migrations run once, health is checked, and a release that does not come up healthy is rolled back without you | [deploy.md](./docs/deploy.md) |
| **Backups** | Nightly dumps, read back to prove they are readable, copied off the server, with a restore script that has a `verify` mode | [backups.md](./docs/backups.md) |
| **Alerts** | About thirty rules, to Discord, Slack or Teams. Tested with `promtool`, so the rules themselves have tests | [alerts.md](./docs/alerts.md) |
| **Dashboards** | Six of them, self-hosted or Grafana Cloud, switched with one variable | [monitoring.md](./docs/monitoring.md) |
| **Error tracking** | Sentry, off unless you set a key, with the request body scrubbed | [error-tracking.md](./docs/error-tracking.md) |
| **Load testing** | k6 scripts to find the ceiling before your users do | [load-testing.md](./docs/load-testing.md) |
| **Dependencies** | Renovate, grouped weekly, majors held behind your approval | [renovate.md](./docs/renovate.md) |
| **The server itself** | Security updates, fail2ban, swap, the firewall, nginx and TLS | [server.md](./docs/server.md) |

When one box is no longer enough: [scaling.md](./docs/scaling.md) covers moving
Postgres, uploads, Redis and monitoring off it, in the order that pays.

## Where things live

```
├── src/
│   ├── main.ts                 # Bootstrap: pipes, filters, versioning, Swagger
│   ├── app.module.ts           # Global guards and interceptors, in order
│   ├── config/                 # One file per area + the Joi schema
│   ├── health/                 # The three probes
│   ├── modules/auth/           # Sign-in, sessions, Google, account deletion
│   ├── modules/users/          # Profiles, usernames, avatars, settings, deletion
│   ├── modules/servers/        # Servers, channels, roles, invites, moderation
│   ├── modules/permissions/    # What a member may do in a server, cached
│   ├── modules/realtime/       # Socket tickets, the gateway, rooms, sending events, presence
│   ├── modules/messaging/      # Messages in channels: sending, history, editing, deleting, replies, reactions, pins, mentions, unread, files
│   ├── modules/tasks/          # Task Boards: tasks, the people on them, their history, search
│   ├── modules/notifications/  # The inbox: items from mentions, replies, tasks, servers; read rules, the 90-day clean-up, a deleted account's inbox
│   ├── modules/voice/          # Voice and video rooms: LiveKit behind MEDIA_ROOMS, who is in which room
│   ├── modules/study/          # Study sessions in rooms and alone, seconds studied per day, streaks
│   ├── modules/social/         # Friends, blocks, direct messages, one-to-one calls (by area, D-243)
│   ├── modules/reports/        # Reports of a message or a profile, the Reports page (D-112, D-264)
│   ├── maintenance/            # Scheduled jobs (maintenance-tasks.ts)
│   ├── shared/                 # Everything cross-cutting
│   └── bootstrap/              # Scripts: env check, OpenAPI export, user roles, cloud sync, load-test accounts, demo world
├── prisma/                     # Schema (models/auth.prisma, users.prisma, servers.prisma, messaging.prisma, tasks.prisma, notifications.prisma, voice.prisma, study.prisma, social.prisma, reports.prisma) and migrations
├── test/                       # e2e and integration suites
├── k6/                         # Load-test scripts
├── monitoring/                 # Prometheus, Loki, Alloy, Grafana, Alertmanager
├── backup/                     # The backup service and restore.sh
├── nginx/                      # Host nginx template and its bootstrap script
├── deploy.sh                   # Releases, rollback, history
└── docker-compose.{dev,prod}.yaml
```

Where to go for a given change:

| You want to change | Look in |
| --- | --- |
| A setting, or add one | `src/config/`: the `*.config.ts` that reads it **and** `validation.ts` |
| What the database holds | `prisma/models/`, then `pnpm prisma:migrate` |
| Who can reach a route | The decorators on it: `@Public()`, `@Roles()` |
| How sign-in behaves | `src/modules/auth/`, and the settings in `src/config/auth.config.ts` |
| What happens on a request, everywhere | `src/app.module.ts` |
| Rate limits, timeouts, upload limits | `.env.example` documents every one; the sign-in limits are in `src/modules/auth/application/rate-limits.ts` |
| An email's text | The module's `infrastructure/email/templates/`; auth keeps its words in `src/modules/auth/infrastructure/email/email-copy.ts` (per language) and one layout in `templates/email.hbs` |
| A job that runs on a schedule | `src/maintenance/maintenance-tasks.ts` |
| An alert rule or a dashboard | `monitoring/` |

## Doing the usual things

| I want to… | Start here |
| --- | --- |
| Add an endpoint to an existing module | A DTO, a controller method, a handler: [adding-a-module.md](./docs/adding-a-module.md#adding-one-operation) |
| Add a whole feature | [adding-a-module.md](./docs/adding-a-module.md) |
| Add a configuration setting | [environment.md](./docs/environment.md#adding-a-variable): two files, and a test fails if you miss one |
| Turn on Google sign-in | [setup/google-sign-in.md](./docs/setup/google-sign-in.md) |
| Make someone an administrator | `pnpm user:promote <email>`: [auth/accounts.md](./docs/auth/accounts.md) |
| Change the database | [prisma-module.md](./docs/prisma-module.md) |
| Run something in the background | [BULLMQ-GUIDE.md](./docs/BULLMQ-GUIDE.md) |
| Send an email | [core-infrastructure.md](./docs/core-infrastructure.md#email): Mailpit catches it in development |
| Store a file | [file-uploads-and-s3.md](./docs/file-uploads-and-s3.md) |
| Make a route safe to retry | [idempotency.md](./docs/idempotency.md) |
| Write a test | [testing.md](./docs/testing.md) |
| Put it on the internet | [setup/prepare-for-production.md](./docs/setup/prepare-for-production.md), then [deployment-guide.md](./docs/deployment-guide.md) |
| Find out why production is slow | [monitoring.md](./docs/monitoring.md), then [logging.md](./docs/logging.md) |

## The decisions, and why

A starter is a pile of decisions. These are the ones you would otherwise have
to reverse-engineer.

**Authentication the application owns, rather than an identity server.** This
starter is the sibling of the Keycloak one, for projects that would rather not
run a second server with its own database, admin console and upgrade cycle. The
cost is real: password hashing, reset flows, emailed codes, Google
sign-in and session management are code in this repository,
and the CVEs become yours. It is the right trade when you want one deployable
and a sign-in page you control, and the wrong one when you need SAML, LDAP or
an admin console for support staff. See
[docs/auth/security.md](./docs/auth/security.md) for what it defends against,
and what it does not.

**Hexagonal and CQRS, for seven modules.** It looks like a lot of
folders for seven features, and it is. The point is that the eighth, tenth and
twentieth feature go in the same shape, and by then a `UsersService` would have
been a thousand lines nobody wants to open. Learn it on the modules that are
already here.

**`snake_case` on the wire, `camelCase` in the code.** Both conventions are
defensible; having two of them inside one system is not. Conversion happens at
the edge, in one place, and the OpenAPI document is generated from the real
thing so the two cannot drift.

**One envelope for every response.** A client writes the unwrapping once.
Errors carry a machine-readable `type` rather than a sentence, which is what
lets the frontend translate them.

**503 is never sent to error tracking.** It means "a dependency is down or I am
at capacity", something the alerts already tell you, in one message rather
than ten thousand events.

**The session check skips the memory layer.** One instance cannot invalidate
another's memory, so a signed-out session would keep working elsewhere.
Anything that must be the same on every instance lives in Redis only.

**No in-process cron.** A schedule in the process fires on every instance; a
BullMQ job scheduler lives in Redis and fires once. The starter runs one
instance today and will not need rewriting when it runs three.

**Committed OpenAPI.** Generated, not written, and checked in CI. A changed
response shape appears in a pull request diff like any other change.

→ [LESSONS.md](./docs/LESSONS.md) is the longer version: things that went wrong and
what was changed as a result.

## What this is not

Deliberately absent, with a page explaining what each would take:

- Audit logging, feature flags, distributed tracing, circuit breakers, a
  transactional outbox, websockets → [extensions.md](./docs/extensions.md)
- Passkeys (WebAuthn), more social providers → the auth module
  is built to take them; [docs/auth/in-the-code.md](./docs/auth/in-the-code.md)
  says where
- Multi-tenancy, GraphQL, a microservice split: out of scope, and each would
  change the shape of everything above.
- Horizontal scaling **today**: the design is ready for it and
  [scaling.md](./docs/scaling.md) is the path, but the compose files run one
  instance.

## A reading order

**If you just want it running:** [GETTING_STARTED.md](./GETTING_STARTED.md),
then come back. For the full setup with every optional service,
[setup/prepare-for-development.md](./docs/setup/prepare-for-development.md).

**Once it runs and you are starting a real project:**
[making-it-yours.md](./docs/making-it-yours.md), the renaming pass, worth
doing before Docker has created volumes named after this starter.

**If you are new to this stack**, in this order:

1. [hexagonal-architecture.md](./docs/hexagonal-architecture.md): why the folders
2. [cqrs-guide.md](./docs/cqrs-guide.md): commands, queries, events
3. [auth/concepts.md](./docs/auth/concepts.md) and
   [auth/README.md](./docs/auth/README.md): how a request becomes a user
4. [BACKEND_RESPONSE_HANDLING.md](./docs/BACKEND_RESPONSE_HANDLING.md): the envelope
5. [prisma-module.md](./docs/prisma-module.md): the database
6. [adding-a-module.md](./docs/adding-a-module.md): now build something

**If you are experienced and just want the map:** this page, then
[common-utilities.md](./docs/common-utilities.md) for what is already in the shared
layer, then read `src/modules/users/` end to end. It is about 2,400 lines
without its tests, and it shows every pattern the repository uses.
`src/modules/auth/` is the same patterns at full size.

**Before you deploy anything:**
[setup/prepare-for-production.md](./docs/setup/prepare-for-production.md),
[deployment-guide.md](./docs/deployment-guide.md) and [server.md](./docs/server.md).

**When you are on call:** [monitoring.md](./docs/monitoring.md),
[logging.md](./docs/logging.md), [alerts.md](./docs/alerts.md),
[backups.md](./docs/backups.md), [auth/operations.md](./docs/auth/operations.md).

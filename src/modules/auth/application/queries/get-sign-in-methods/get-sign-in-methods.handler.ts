import { Inject } from '@nestjs/common'
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { GetSignInMethodsQuery } from './get-sign-in-methods.query'
import {
    CREDENTIAL_REPOSITORY,
    CredentialRepositoryPort,
    OAUTH_ACCOUNT_REPOSITORY,
    OAuthAccountRepositoryPort
} from '@/modules/auth/domain'

/** How an account can sign in. */
export interface SignInMethodsOf {
    /** It has a password: email-and-password sign-in works. */
    password: boolean
    /** Other providers linked to it, by id (`google`), sorted. */
    providers: string[]
}

/**
 * How the signed-in account signs in, for Settings › Account: the "Google ·
 * Linked" row (S-AUTH-05 › G6, D-261). As the base's route: a provider linked
 * stays listed after its keys are removed from the server, since the link is
 * still there (01-auth.md › edge "Server tắt Google").
 *
 * A complete account always has a password (D-130); the field is the base's,
 * kept so the answer means the same in both.
 */
@QueryHandler(GetSignInMethodsQuery)
export class GetSignInMethodsHandler implements IQueryHandler<GetSignInMethodsQuery> {
    constructor(
        @Inject(CREDENTIAL_REPOSITORY) private readonly credentials: CredentialRepositoryPort,
        @Inject(OAUTH_ACCOUNT_REPOSITORY) private readonly oauthAccounts: OAuthAccountRepositoryPort
    ) {}

    async execute({ userId }: GetSignInMethodsQuery): Promise<SignInMethodsOf> {
        const [hash, providers] = await Promise.all([
            this.credentials.findHash(userId),
            this.oauthAccounts.providersOf(userId)
        ])
        return { password: hash !== null, providers }
    }
}

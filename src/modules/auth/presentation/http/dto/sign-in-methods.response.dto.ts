import { Expose } from 'class-transformer'
import { IsArray, IsBoolean, IsString } from 'class-validator'

/** GET /auth/sign-in-methods: how the signed-in account signs in (D-261). */
export class SignInMethodsResponseDto {
    /** The account has a password: email-and-password sign-in works. */
    @Expose()
    @IsBoolean()
    password: boolean

    /** Other providers linked to the account, by id (`google`), sorted. */
    @Expose()
    @IsArray()
    @IsString({ each: true })
    providers: string[]
}

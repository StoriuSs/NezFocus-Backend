import { Expose } from 'class-transformer'
import { IsOptional, IsString } from 'class-validator'

/** A person on a card: as reported, or who handled it. Nulls for an account deleted (D-182). */
export class ReportPersonResponseDto {
    @Expose()
    @IsString()
    id: string

    @Expose()
    @IsOptional()
    @IsString()
    username: string | null

    @Expose()
    @IsOptional()
    @IsString()
    displayName: string | null

    @Expose()
    @IsOptional()
    @IsString()
    avatarUrl: string | null
}

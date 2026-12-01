import { Expose } from 'class-transformer'
import { IsOptional, IsString } from 'class-validator'

/** Someone a reported message's text names, as when reported (D-171). */
export class ReportMentionedUserResponseDto {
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
}

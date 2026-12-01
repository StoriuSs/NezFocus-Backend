import { Expose } from 'class-transformer'
import { IsInt, IsOptional, IsString } from 'class-validator'

/** A copied file of a reported message, with links that end after an hour, as the chat's (REQ-MSG-04, D-259). */
export class ReportFileResponseDto {
    @Expose()
    @IsString()
    id: string

    @Expose()
    @IsString()
    filename: string

    @Expose()
    @IsInt()
    size: number

    @Expose()
    @IsString()
    contentType: string

    @Expose()
    @IsOptional()
    @IsInt()
    width: number | null

    @Expose()
    @IsOptional()
    @IsInt()
    height: number | null

    @Expose()
    @IsString()
    url: string

    @Expose()
    @IsString()
    downloadUrl: string

    @Expose()
    @IsOptional()
    @IsString()
    thumbnailUrl: string | null
}

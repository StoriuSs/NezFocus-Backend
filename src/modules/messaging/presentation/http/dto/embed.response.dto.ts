import { ApiProperty } from '@nestjs/swagger'
import { Expose, Type } from 'class-transformer'
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, ValidateNested } from 'class-validator'
import { EmbedImageResponseDto } from './embed-image.response.dto'

/** A link preview under a message's text (REQ-MSG-11, C-52, D-266). */
export class EmbedResponseDto {
    /** Its place among the message's cards, those taken away counted: what `DELETE /messages/{id}/embeds/{index}` names. */
    @Expose()
    @IsInt()
    index: number

    /** The link it previews, as written in the text. */
    @Expose()
    @IsString()
    url: string

    /** `large`: a wide picture under the words; `small`: a square one beside them; `text`: none. */
    @Expose()
    @ApiProperty({ enum: ['small', 'large', 'text'] })
    @IsIn(['small', 'large', 'text'])
    kind: 'small' | 'large' | 'text'

    /** `og:site_name`, else the host without `www.`. */
    @Expose()
    @IsString()
    siteName: string

    @Expose()
    @IsString()
    title: string

    /** Only on a `large` card: an article's author, a video's channel. */
    @Expose()
    @ApiProperty({ type: String, nullable: true })
    @IsOptional()
    @IsString()
    author: string | null

    /** Plain words, at most 300 characters. */
    @Expose()
    @ApiProperty({ type: String, nullable: true })
    @IsOptional()
    @IsString()
    description: string | null

    @Expose()
    @ApiProperty({ type: EmbedImageResponseDto, nullable: true })
    @IsOptional()
    @ValidateNested()
    @Type(() => EmbedImageResponseDto)
    image: EmbedImageResponseDto | null

    /** A video's page: its picture shows ▶ and opens the page in a new tab (L5). */
    @Expose()
    @IsBoolean()
    video: boolean
}

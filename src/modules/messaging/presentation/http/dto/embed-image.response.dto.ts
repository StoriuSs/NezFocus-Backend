import { Expose } from 'class-transformer'
import { IsInt, IsString } from 'class-validator'

/** A link preview's picture, in NezFocus's storage (D-116): the browser never asks the outside site. */
export class EmbedImageResponseDto {
    /** Reads the picture (WebP) for an hour, like a file's link; a message read again gives a new one. */
    @Expose()
    @IsString()
    url: string

    /** Its size as stored (at most 800), to keep its place before it loads (C-52). */
    @Expose()
    @IsInt()
    width: number

    @Expose()
    @IsInt()
    height: number
}

import { Type } from 'class-transformer'
import { IsInt, Max, Min } from 'class-validator'
import { MAX_EMBEDS } from '../../../domain'
import { MessageIdParamsDto } from './message-id.params.dto'

/** `/messages/{message_id}/embeds/{index}`: the card's place among the message's (`EmbedResponseDto.index`). */
export class EmbedParamsDto extends MessageIdParamsDto {
    @Type(() => Number)
    @IsInt()
    @Min(0)
    @Max(MAX_EMBEDS - 1)
    index: number
}

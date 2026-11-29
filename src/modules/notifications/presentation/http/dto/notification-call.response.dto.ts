import { Expose } from 'class-transformer'
import { IsBoolean } from 'class-validator'

/**
 * The call of a missed call item, as when the item was made (D-255 3): the
 * client says "Cuộc gọi thoại" or "Cuộc gọi video" (spec 06).
 */
export class NotificationCallResponseDto {
    @Expose()
    @IsBoolean()
    video: boolean
}

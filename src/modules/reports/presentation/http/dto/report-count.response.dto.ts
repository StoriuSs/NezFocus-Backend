import { Expose } from 'class-transformer'
import { IsInt, IsString } from 'class-validator'

/** The open things one sees in one server: the chip and the Badges (R3). */
export class ReportCountResponseDto {
    @Expose()
    @IsString()
    serverId: string

    @Expose()
    @IsInt()
    open: number
}

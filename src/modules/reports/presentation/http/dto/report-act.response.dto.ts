import { Expose } from 'class-transformer'
import { IsBoolean } from 'class-validator'

/** What the viewer may do to the reported person: permission and rank (REQ-ROLE-02, D-264). */
export class ReportActResponseDto {
    @Expose()
    @IsBoolean()
    timeout: boolean

    @Expose()
    @IsBoolean()
    kick: boolean

    @Expose()
    @IsBoolean()
    ban: boolean
}

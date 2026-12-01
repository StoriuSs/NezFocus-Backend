import { IsUUID } from 'class-validator'

/** A server whose reports are read. */
export class ReportServerParamsDto {
    @IsUUID()
    serverId: string
}

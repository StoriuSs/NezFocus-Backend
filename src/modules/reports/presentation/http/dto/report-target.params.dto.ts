import { IsUUID } from 'class-validator'

/** A reported thing, by its target's id. */
export class ReportTargetParamsDto {
    @IsUUID()
    targetId: string
}

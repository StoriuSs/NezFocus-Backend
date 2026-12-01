import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { MESSAGES } from '@/shared/constants'
import { ApiEnvelopeResponse, CurrentUser, Idempotent } from '@/shared/presentation/decorators'
import { AuthenticatedUser, createResponse, ServiceResponse } from '@/shared/types'
import { validateAndTransform } from '@/shared/utils'
import {
    ListReportTargetsQuery,
    ReportTargetPage,
    ResolvedOutcome,
    ResolveReportTargetCommand
} from '../../application'
import { ReportAction } from '../../domain'
import {
    ReportActionRequestDto,
    ReportResolvedResponseDto,
    ReportServerParamsDto,
    ReportTargetListQueryDto,
    ReportTargetPageResponseDto,
    ReportTargetParamsDto,
    ResolveReportTargetRequestDto
} from './dto'

/** Handled things a page holds when left out (C-40, D-90). */
const RESOLVED_PER_PAGE = 50

/** An action as the domain names it: the fields of its type only. */
const actionOf = ({ type, seconds, deleteMessageDays }: ReportActionRequestDto): ReportAction => {
    switch (type) {
        case 'timeout':
            return { type, seconds: seconds! }
        case 'ban':
            return { type, deleteMessageDays: deleteMessageDays! }
        default:
            return { type }
    }
}

/**
 * The Reports page of a server's settings (spec 04 S-SET-08, D-260): its
 * two tabs, and handling one thing. Only for whoever receives the server's
 * reports (MANAGE_MESSAGES).
 */
@ApiTags('reports')
@ApiBearerAuth('bearer')
@Controller({ version: '1' })
export class ReportTargetsController {
    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus
    ) {}

    /**
     * `open`: the things waiting, oldest first report first, 20 at a time
     * after `after` (R22). `resolved`: those handled, the last first, by page.
     */
    @Get('servers/:serverId/report-targets')
    @ApiEnvelopeResponse(ReportTargetPageResponseDto)
    async list(
        @CurrentUser() user: AuthenticatedUser,
        @Param() { serverId }: ReportServerParamsDto,
        @Query() query: ReportTargetListQueryDto
    ): Promise<ServiceResponse<ReportTargetPageResponseDto>> {
        const page: ReportTargetPage = await this.queryBus.execute(
            new ListReportTargetsQuery(
                user.id,
                serverId,
                query.status === 'open'
                    ? { status: 'open', afterId: query.after ?? null }
                    : { status: 'resolved', page: query.page ?? 1, limit: query.limit ?? RESOLVED_PER_PAGE }
            )
        )
        return createResponse(MESSAGES.REPORTS.TARGETS_LISTED, validateAndTransform(ReportTargetPageResponseDto, page))
    }

    /**
     * Handle one thing once (D-260): "ignore", or the message deleted and /
     * or one thing done to its person, through servers' and messaging's own
     * commands and rules. REPORT_ALREADY_RESOLVED, with who and what, when
     * someone was first.
     */
    @Post('report-targets/:targetId/resolve')
    @HttpCode(HttpStatus.OK)
    @Idempotent()
    @ApiEnvelopeResponse(ReportResolvedResponseDto)
    async resolve(
        @CurrentUser() user: AuthenticatedUser,
        @Param() { targetId }: ReportTargetParamsDto,
        @Body() dto: ResolveReportTargetRequestDto
    ): Promise<ServiceResponse<ReportResolvedResponseDto>> {
        const outcome: ResolvedOutcome = await this.commandBus.execute(
            new ResolveReportTargetCommand(user.id, targetId, dto.actions.map(actionOf), dto.reason ?? null)
        )
        return createResponse(
            MESSAGES.REPORTS.TARGET_RESOLVED,
            validateAndTransform(ReportResolvedResponseDto, outcome)
        )
    }
}

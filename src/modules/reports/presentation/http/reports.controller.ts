import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { MESSAGES } from '@/shared/constants'
import { ApiEnvelopeResponse, CurrentUser, Idempotent } from '@/shared/presentation/decorators'
import { AuthenticatedUser, createResponse, ServiceResponse } from '@/shared/types'
import { validateAndTransform } from '@/shared/utils'
import { CreateReportCommand, GetReportCountsQuery, GetReportRecipientsQuery, ReportCount } from '../../application'
import { ReportAbout } from '../../domain'
import {
    CreateReportRequestDto,
    ReportCountsResponseDto,
    ReportRecipientsQueryDto,
    ReportRecipientsResponseDto
} from './dto'

/** A message by its id, or a profile by its server and person: the shape of both routes' input. */
const aboutOf = ({ messageId, serverId, userId }: { messageId?: string; serverId?: string; userId?: string }) =>
    (messageId
        ? { kind: 'message', messageId }
        : { kind: 'profile', serverId: serverId!, userId: userId! }) satisfies ReportAbout as ReportAbout

/**
 * Reporting (REQ-SAFE-01, spec 11 S-MOD-05): whether anyone would receive a
 * report, sending one, and how many things wait for me per server (the chip
 * and Badges, D-260).
 */
@ApiTags('reports')
@ApiBearerAuth('bearer')
@Controller({ version: '1' })
export class ReportsController {
    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus
    ) {}

    /** Whether a report of this would reach anyone (D-113): the dialog asks as it opens. */
    @Get('reports/recipients')
    @ApiEnvelopeResponse(ReportRecipientsResponseDto)
    async recipients(
        @CurrentUser() user: AuthenticatedUser,
        @Query() query: ReportRecipientsQueryDto
    ): Promise<ServiceResponse<ReportRecipientsResponseDto>> {
        const answer: { hasRecipient: boolean } = await this.queryBus.execute(
            new GetReportRecipientsQuery(user.id, aboutOf(query))
        )
        return createResponse(
            MESSAGES.REPORTS.RECIPIENTS_CHECKED,
            validateAndTransform(ReportRecipientsResponseDto, answer)
        )
    }

    /**
     * Report a message or a profile. The same answer for a thing one reported
     * already while it waits (R9): nothing says what the queue holds.
     * REPORT_NO_RECIPIENT when no one would see it (D-113); 429 with
     * `reason: "reports"` past 20 a day.
     */
    @Post('reports')
    @HttpCode(HttpStatus.CREATED)
    @Idempotent()
    @ApiEnvelopeResponse(null)
    async report(
        @CurrentUser() user: AuthenticatedUser,
        @Body() dto: CreateReportRequestDto
    ): Promise<ServiceResponse<null>> {
        await this.commandBus.execute(
            new CreateReportCommand(user.id, aboutOf(dto), dto.reason, dto.description ?? null)
        )
        return createResponse(MESSAGES.REPORTS.REPORT_SENT, null)
    }

    /** Per server where I receive reports and some wait, how many things (D-260). */
    @Get('me/report-counts')
    @ApiEnvelopeResponse(ReportCountsResponseDto)
    async counts(@CurrentUser() user: AuthenticatedUser): Promise<ServiceResponse<ReportCountsResponseDto>> {
        const items: ReportCount[] = await this.queryBus.execute(new GetReportCountsQuery(user.id))
        return createResponse(MESSAGES.REPORTS.COUNTS_FETCHED, validateAndTransform(ReportCountsResponseDto, { items }))
    }
}

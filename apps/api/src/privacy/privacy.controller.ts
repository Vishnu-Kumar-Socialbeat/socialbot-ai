import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ErasureRequest, WorkspaceDeletionRequest } from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { ExportQueue } from './export.queue.js';
import { ExportService } from './export.service.js';
import { PrivacyService } from './privacy.service.js';

const Id = new ParseUUIDPipe();

@Controller('privacy')
export class PrivacyController {
  constructor(
    private readonly exports: ExportService,
    private readonly queue: ExportQueue,
    private readonly privacy: PrivacyService,
    private readonly rl: RateLimitService,
  ) {}

  @Get('exports')
  @RequireAuth({ permission: 'data.export' })
  listExports(@CurrentAuth() a: AuthContext) {
    return this.exports.list(a);
  }

  @Post('exports')
  @RequireAuth({ permission: 'data.export' })
  async requestExport(@CurrentAuth() a: AuthContext, @Req() req: Request) {
    await this.rl.hit(`export:${a.tenant!.id}`, 5, 86_400);
    const job = await this.exports.request(a, req.requestId);
    await this.queue.enqueue({ tenantId: job.tenantId, jobId: job.id });
    return this.exports.list(a);
  }

  @Get('exports/:id/download')
  @RequireAuth({ permission: 'data.export' })
  async download(
    @CurrentAuth() a: AuthContext,
    @Param('id', Id) id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const f = await this.exports.download(a, id, req.requestId);
    const day = f.createdAt.toISOString().slice(0, 10);
    res.setHeader('content-type', 'application/zip');
    res.setHeader(
      'content-disposition',
      `attachment; filename="socialbot-export-${a.tenant!.slug}-${day}.zip"`,
    );
    res.setHeader('cache-control', 'no-store');
    res.send(f.data);
  }

  @Get('requests')
  @RequireAuth({ permission: 'data.erase' })
  history(@CurrentAuth() a: AuthContext) {
    return this.privacy.history(a);
  }

  @Post('erasures')
  @HttpCode(200)
  @RequireAuth({ permission: 'data.erase' })
  async erase(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    await this.rl.hit(`erase:${a.tenant!.id}`, 50, 3600);
    return this.privacy.erase(a, parse(ErasureRequest, body), req.requestId);
  }

  @Get('workspace-deletion')
  @RequireAuth({ permission: 'data.delete_workspace' })
  scheduled(@CurrentAuth() a: AuthContext) {
    return this.privacy.scheduledDeletion(a);
  }

  @Post('workspace-deletion')
  @RequireAuth({ permission: 'data.delete_workspace' })
  schedule(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Req() req: Request) {
    return this.privacy.scheduleWorkspaceDeletion(
      a,
      parse(WorkspaceDeletionRequest, body).confirmName,
      req.requestId,
    );
  }

  @Delete('workspace-deletion')
  @RequireAuth({ permission: 'data.delete_workspace' })
  cancel(@CurrentAuth() a: AuthContext, @Req() req: Request) {
    return this.privacy.cancelWorkspaceDeletion(a, req.requestId);
  }
}

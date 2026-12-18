import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { THEME_ASSET_MAX_BYTES, ThemeAssetKind } from '@socialbot/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RequireAuth } from '../auth/auth.guard.js';
import type { AuthContext } from '../auth/auth.types.js';
import { CurrentAuth } from '../auth/current.js';
import { RateLimitService } from '../common/rate-limit.service.js';
import { parse } from '../common/zod.js';
import { AssetsService } from './assets.service.js';

const UploadBody = z.object({ kind: ThemeAssetKind });

/** Image headers shared with the public widget route: never sniffed, never scriptable. */
export const IMAGE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox",
} as const;

@Controller('bots/:botId/assets')
export class AssetsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly rl: RateLimitService,
  ) {}

  @Post()
  @RequireAuth({ permission: 'bots.manage', active: true })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: THEME_ASSET_MAX_BYTES + 1, files: 1, fields: 2 } }),
  )
  async upload(
    @CurrentAuth() a: AuthContext,
    @Param('botId', ParseUUIDPipe) botId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    await this.rl.hit(`asset:tenant:${a.tenant!.id}`, 30, 3600);
    return this.assets.upload(a, botId, parse(UploadBody, body).kind, file, req.requestId);
  }

  /** Portal preview (works before the assistant is published). */
  @Get(':id')
  @RequireAuth({ permission: 'bots.read' })
  async file(
    @CurrentAuth() a: AuthContext,
    @Param('botId', ParseUUIDPipe) botId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.assets.file(a.tenant!.id, botId, id, a);
    res.set({ ...IMAGE_HEADERS, 'content-type': f.mime, 'cache-control': 'private, max-age=3600' });
    return new StreamableFile(f.data);
  }
}

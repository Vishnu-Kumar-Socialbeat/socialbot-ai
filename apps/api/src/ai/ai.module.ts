import { Global, Module } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { CHAT, CHAT_FALLBACK, EMBEDDER, ENV } from '../infra/tokens.js';
import { AiController } from './ai.controller.js';
import { AnswerService } from './answer.service.js';
import type { ChatProvider } from './chat.js';
import type { Embedder } from './embeddings.js';
import { AiGatewayService } from './gateway.service.js';
import { createChat, createEmbedder, createFallbackChat } from './providers/index.js';

@Global()
@Module({
  controllers: [AiController],
  providers: [
    { provide: EMBEDDER, inject: [ENV], useFactory: (env: ApiEnv): Embedder | null => createEmbedder(env) },
    { provide: CHAT, inject: [ENV], useFactory: (env: ApiEnv): ChatProvider | null => createChat(env) },
    {
      provide: CHAT_FALLBACK,
      inject: [ENV],
      useFactory: (env: ApiEnv): ChatProvider | null => createFallbackChat(env),
    },
    AiGatewayService,
    AnswerService,
  ],
  exports: [EMBEDDER, AiGatewayService, AnswerService],
})
export class AiModule {}

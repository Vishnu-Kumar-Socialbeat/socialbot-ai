import { Global, Module } from '@nestjs/common';
import type { ApiEnv } from '@socialbot/config';
import { EMBEDDER, ENV } from '../infra/tokens.js';
import type { Embedder } from './embeddings.js';
import { createEmbedder } from './providers/index.js';

@Global()
@Module({
  providers: [
    { provide: EMBEDDER, inject: [ENV], useFactory: (env: ApiEnv): Embedder | null => createEmbedder(env) },
  ],
  exports: [EMBEDDER],
})
export class AiModule {}

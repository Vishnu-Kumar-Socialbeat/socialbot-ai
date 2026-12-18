import { Module } from '@nestjs/common';
import { WidgetModule } from '../widget/widget.module.js';
import { DealersController } from './dealers.controller.js';
import { DealersService } from './dealers.service.js';

@Module({ imports: [WidgetModule], controllers: [DealersController], providers: [DealersService] })
export class DealersModule {}

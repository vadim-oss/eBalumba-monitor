import { Module } from '@nestjs/common';
import { SseService } from './sse.service';
import { StreamController } from './stream.controller';

/**
 * Real-time delivery to clients: the SSE endpoint `GET /stream` and the
 * service the other modules publish changes through. Events reach
 * foreground clients over SSE; clients that were offline catch up through
 * `GET /threats/current`.
 */
@Module({
  controllers: [StreamController],
  providers: [SseService],
  exports: [SseService],
})
export class DeliveryModule {}

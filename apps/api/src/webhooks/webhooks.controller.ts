import { Controller, HttpCode, Post, NotImplementedException } from '@nestjs/common';

/**
 * M1 stub. Route and body limit are final (docs/design/07 §3). Signature check, dedupe and
 * the proposal transition land in M2. Until then it refuses every call, so nothing can
 * be mistaken for a real decision.
 */
@Controller('webhooks')
export class WebhooksController {
  @Post('smartboss')
  @HttpCode(501)
  smartboss(): never {
    throw new NotImplementedException({
      error: 'not_implemented',
      detail: 'SmartBoss webhook verification lands in M2 (docs/design/07 §3)',
    });
  }
}

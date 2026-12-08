import { Controller, Get, Inject, Req, UseGuards } from '@nestjs/common';
import { loadOrgSettings, type DbHandle } from '@ads/db';
import { AuthRequest, requireRole, SessionGuard } from '../auth/session.js';
import { DB_HANDLE, STATUS_CONFIG, type StatusConfig } from '../tokens.js';

/** What every page shows in its top bar: demo mode and whether ad changes are stopped. */
@Controller('api/v1/status')
@UseGuards(SessionGuard)
export class StatusController {
  constructor(@Inject(DB_HANDLE) private readonly handle: DbHandle, @Inject(STATUS_CONFIG) private readonly config: StatusConfig) {}

  @Get()
  async status(@Req() req: AuthRequest) {
    const user = requireRole(req.user, ['viewer', 'operator', 'admin', 'owner']);
    const settings = await loadOrgSettings(this.handle.db, user.orgId);
    return { app_mode: this.config.appMode, kill_switch: { global: this.config.globalKillSwitch, org: settings.kill_switch } };
  }
}

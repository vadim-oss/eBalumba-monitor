import { Injectable, Logger } from '@nestjs/common';
import { AppConfig } from '../../common/config/app-config.service';
import { readSeedJson, resolveSeedFile } from '../../database/seed/seed-files';
import { OfficialAlertService } from '../official-alert.service';
import {
  DemoOfficialAlertTimeline,
  demoEventsOutsideLoop,
  demoTimelineStateAt,
  parseDemoOfficialAlertTimeline,
  secondsUntilNextDemoBoundary,
} from './demo-official-alert-timeline';
import { OfficialAlertProvider } from './official-alert-provider.interface';

export const DEMO_OFFICIAL_ALERTS_FILE = 'official-alerts.demo.json';

/**
 * Plays the scripted timeline from `seeds/official-alerts.demo.json` in a
 * loop of OFFICIAL_ALERT_DEMO_LOOP_SEC seconds. On every timeline boundary it
 * sends the full desired state to `OfficialAlertService.upsert`, which turns
 * actual changes into persisted versions and SSE events.
 */
@Injectable()
export class DemoOfficialAlertProvider implements OfficialAlertProvider {
  readonly name = 'demo';
  private readonly logger = new Logger(DemoOfficialAlertProvider.name);
  private timeline: DemoOfficialAlertTimeline | null = null;
  private timer: NodeJS.Timeout | null = null;
  private startedAtMs = 0;

  constructor(
    private readonly officialAlerts: OfficialAlertService,
    private readonly appConfig: AppConfig,
  ) {}

  async start(): Promise<void> {
    const timeline = this.loadTimeline();
    if (!timeline) {
      return;
    }
    const loopSec = this.appConfig.officialAlert.demoLoopSec();
    const outside = demoEventsOutsideLoop(timeline, loopSec);
    if (outside.length > 0) {
      this.logger.warn(
        JSON.stringify({
          event: 'official_alert_demo_events_outside_loop',
          loopSec,
          ignored: outside.length,
        }),
      );
    }
    this.timeline = timeline;
    this.startedAtMs = Date.now();
    this.logger.debug(
      JSON.stringify({
        event: 'official_alert_provider_started',
        provider: this.name,
        timelineEvents: timeline.events.length,
        loopSec,
      }),
    );
    await this.tick();
  }

  stop(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.timeline = null;
    return Promise.resolve();
  }

  private async tick(): Promise<void> {
    const timeline = this.timeline;
    if (!timeline) {
      return;
    }
    const loopMs = this.appConfig.officialAlert.demoLoopSec() * 1000;
    const offsetMs = (Date.now() - this.startedAtMs) % loopMs;
    try {
      await this.officialAlerts.upsert(
        demoTimelineStateAt(timeline, offsetMs / 1000, new Date()),
        this.name,
      );
    } catch (error) {
      this.logger.error(
        JSON.stringify({
          event: 'official_alert_demo_tick_failed',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    if (this.timeline !== timeline) {
      return;
    }
    const nextBoundaryMs =
      secondsUntilNextDemoBoundary(timeline, offsetMs / 1000, loopMs / 1000) *
      1000;
    this.timer = setTimeout(
      () => void this.tick(),
      Math.max(Math.ceil(nextBoundaryMs), 1),
    );
  }

  private loadTimeline(): DemoOfficialAlertTimeline | null {
    const path = resolveSeedFile(
      DEMO_OFFICIAL_ALERTS_FILE,
      this.appConfig.seed.dir(),
    );
    if (!path) {
      this.logger.warn(
        JSON.stringify({
          event: 'official_alert_demo_timeline_missing',
          file: DEMO_OFFICIAL_ALERTS_FILE,
        }),
      );
      return null;
    }
    return parseDemoOfficialAlertTimeline(readSeedJson(path));
  }
}

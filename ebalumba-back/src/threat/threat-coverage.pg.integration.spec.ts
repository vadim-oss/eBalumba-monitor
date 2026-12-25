/**
 * The region coverage filters of `GET /threats/*` and `GET /info/*` on real
 * PostgreSQL, against a small region tree: own events, inherited state-wide
 * events of a coverage parent, and country-wide events of the selection's
 * own country only. Skipped unless POSTGRES_INTEGRATION_TEST=true; runs only
 * in its own it_* schema.
 */
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import {
  createPgIntegrationSchema,
  dropPgIntegrationSchema,
} from '../../test/pg-integration-schema';
import {
  postgresIntegrationEnv,
  SKIP_REASONS,
} from '../common/config/integration-test-env';
import {
  InfoEventStatus,
  InfoHorizon,
  RegionType,
  ThreatScope,
  ThreatStatus,
  ThreatType,
} from '../common/enums';
import { describeWhen } from '../common/testing/describe-when';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { Source } from '../source/entities/source.entity';
import { InfoEvent } from './entities/info-event.entity';
import { InfoEventItem } from './entities/info-event-item.entity';
import { Signal } from './entities/signal.entity';
import { ThreatEvent } from './entities/threat-event.entity';
import { ThreatTypeConfig } from './entities/threat-type-config.entity';
import { InfoService } from './info.service';
import { ThreatService } from './threat.service';

const pgEnv = postgresIntegrationEnv();
const SCHEMA = 'it_threat_coverage';

const ARCADIA = randomUUID();
const BOREALIA = randomUUID();
const LAKESHIRE = randomUUID();
const ARCADIA_CITY = randomUUID();
const EASTMARCH = randomUUID();
const WILLOWBANK = randomUUID();
const NORTHREACH = randomUUID();

describeWhen(pgEnv.enabled, SKIP_REASONS.postgres)(
  'region coverage filters on PostgreSQL',
  () => {
    let dataSource: DataSource;
    let threats: ThreatService;
    let infos: InfoService;
    const threatIds: Record<string, string> = {};
    const infoIds: Record<string, string> = {};

    async function saveRegion(
      id: string,
      name: string,
      type: RegionType,
      parentId: string | null,
      threatCoverageParentId: string | null = null,
    ): Promise<void> {
      const regions = dataSource.getRepository(Region);
      await regions.save(
        regions.create({ id, name, type, parentId, threatCoverageParentId }),
      );
    }

    async function saveThreat(
      key: string,
      scopeType: ThreatScope,
      place: { countryId: string; stateId?: string; communityId?: string },
    ): Promise<void> {
      const events = dataSource.getRepository(ThreatEvent);
      const saved = await events.save(
        events.create({
          threatType: ThreatType.STORM_WIND,
          status: ThreatStatus.ACTIVE,
          scopeType,
          countryId: place.countryId,
          stateId: place.stateId ?? null,
          communityId: place.communityId ?? null,
          startedAt: new Date(),
          lastEvidenceAt: new Date(),
          ttlMinutes: 45,
        }),
      );
      threatIds[key] = saved.id;
    }

    async function saveInfo(
      key: string,
      scopeType: ThreatScope,
      countryId: string,
      stateId: string | null,
    ): Promise<void> {
      const events = dataSource.getRepository(InfoEvent);
      const saved = await events.save(
        events.create({
          status: InfoEventStatus.ACTIVE,
          scopeType,
          countryId,
          stateId,
          horizon: InfoHorizon.SHORT_LIVED,
          lastEvidenceAt: new Date(),
          expiresAt: new Date(Date.now() + 60 * 60_000),
        }),
      );
      infoIds[key] = saved.id;
    }

    beforeAll(async () => {
      dataSource = new DataSource({
        type: 'postgres',
        host: pgEnv.host,
        port: pgEnv.port,
        username: pgEnv.user,
        password: pgEnv.password,
        database: pgEnv.database,
        schema: SCHEMA,
        // The unqualified coverage subqueries (FROM regions) resolve in the test schema.
        extra: { options: `-c search_path=${SCHEMA},public` },
        entities: [
          Region,
          ThreatEvent,
          ThreatTypeConfig,
          InfoEvent,
          InfoEventItem,
          Signal,
          RawMessage,
          Source,
          MessageUnderstandingRun,
        ],
        synchronize: false,
      });
      await dataSource.initialize();
      await dropPgIntegrationSchema(dataSource, SCHEMA);
      await createPgIntegrationSchema(dataSource, SCHEMA);
      await dataSource.synchronize();

      threats = new ThreatService(
        dataSource.getRepository(ThreatEvent),
        dataSource.getRepository(ThreatTypeConfig),
      );
      infos = new InfoService(
        dataSource.getRepository(InfoEvent),
        dataSource.getRepository(InfoEventItem),
        dataSource.getRepository(Signal),
      );

      await saveRegion(ARCADIA, 'Arcadia', RegionType.COUNTRY, null);
      await saveRegion(BOREALIA, 'Borealia', RegionType.COUNTRY, null);
      await saveRegion(LAKESHIRE, 'Lakeshire', RegionType.STATE, ARCADIA);
      await saveRegion(EASTMARCH, 'Eastmarch', RegionType.STATE, ARCADIA);
      await saveRegion(
        ARCADIA_CITY,
        'Arcadia City',
        RegionType.STATE,
        ARCADIA,
        LAKESHIRE,
      );
      await saveRegion(
        WILLOWBANK,
        'Willowbank',
        RegionType.COMMUNITY,
        LAKESHIRE,
      );
      await saveRegion(NORTHREACH, 'Northreach', RegionType.STATE, BOREALIA);

      await saveThreat('lakeshireState', ThreatScope.STATE, {
        countryId: ARCADIA,
        stateId: LAKESHIRE,
      });
      await saveThreat('willowbankCommunity', ThreatScope.COMMUNITY, {
        countryId: ARCADIA,
        stateId: LAKESHIRE,
        communityId: WILLOWBANK,
      });
      await saveThreat('arcadiaCityState', ThreatScope.STATE, {
        countryId: ARCADIA,
        stateId: ARCADIA_CITY,
      });
      await saveThreat('eastmarchState', ThreatScope.STATE, {
        countryId: ARCADIA,
        stateId: EASTMARCH,
      });
      await saveThreat('arcadiaCountry', ThreatScope.COUNTRY, {
        countryId: ARCADIA,
      });
      await saveThreat('borealiaCountry', ThreatScope.COUNTRY, {
        countryId: BOREALIA,
      });

      await saveInfo('arcadiaCountry', ThreatScope.COUNTRY, ARCADIA, null);
      await saveInfo('borealiaCountry', ThreatScope.COUNTRY, BOREALIA, null);
      await saveInfo('lakeshireState', ThreatScope.STATE, ARCADIA, LAKESHIRE);
      await saveInfo('eastmarchState', ThreatScope.STATE, ARCADIA, EASTMARCH);
    });

    afterAll(async () => {
      if (dataSource?.isInitialized) {
        await dropPgIntegrationSchema(dataSource, SCHEMA);
        await dataSource.destroy();
      }
    });

    function keysOf(
      ids: Record<string, string>,
      rows: Array<{ id: string }>,
    ): string[] {
      const found = new Set(rows.map((row) => row.id));
      return Object.entries(ids)
        .filter(([, id]) => found.has(id))
        .map(([key]) => key)
        .sort();
    }

    async function currentThreats(regionIds: string[]): Promise<string[]> {
      return keysOf(threatIds, await threats.findCurrent(regionIds));
    }

    async function currentInfo(regionIds: string[]): Promise<string[]> {
      return keysOf(infoIds, await infos.findCurrent(regionIds));
    }

    it('gives a city-state its own and its coverage parent state-wide events, and its country', async () => {
      await expect(currentThreats([ARCADIA_CITY])).resolves.toEqual([
        'arcadiaCityState',
        'arcadiaCountry',
        'lakeshireState',
      ]);
    });

    it('gives a state its own and its communities events, never the covered city-state', async () => {
      await expect(currentThreats([LAKESHIRE])).resolves.toEqual([
        'arcadiaCountry',
        'lakeshireState',
        'willowbankCommunity',
      ]);
    });

    it('gives a community its own events and the country-wide events of its country', async () => {
      await expect(currentThreats([WILLOWBANK])).resolves.toEqual([
        'arcadiaCountry',
        'willowbankCommunity',
      ]);
    });

    it('limits country-wide events to the country of the selection', async () => {
      await expect(currentThreats([NORTHREACH])).resolves.toEqual([
        'borealiaCountry',
      ]);
      await expect(currentThreats([EASTMARCH])).resolves.toEqual([
        'arcadiaCountry',
        'eastmarchState',
      ]);
    });

    it('gives a selected country the events of that country only', async () => {
      await expect(currentThreats([BOREALIA])).resolves.toEqual([
        'borealiaCountry',
      ]);
    });

    it('applies the same country rule to info events', async () => {
      await expect(currentInfo([LAKESHIRE])).resolves.toEqual([
        'arcadiaCountry',
        'lakeshireState',
      ]);
      await expect(currentInfo([NORTHREACH])).resolves.toEqual([
        'borealiaCountry',
      ]);
    });
  },
);

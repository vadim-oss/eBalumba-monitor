import { LocationAlias } from '../geo/entities/location-alias.entity';
import { Region } from '../geo/entities/region.entity';
import { RawMessage } from '../ingestion/entities/raw-message.entity';
import { Installation } from '../installation/entities/installation.entity';
import { OfficialRegionAlertEntity } from '../official-alert/entities/official-region-alert.entity';
import { UserOfficialAlertLevelPreference } from '../preferences/entities/user-official-alert-level-preference.entity';
import { UserSignalKindPreference } from '../preferences/entities/user-signal-kind-preference.entity';
import { UserThreatPreference } from '../preferences/entities/user-threat-preference.entity';
import { MessageStructureContract } from '../processing/entities/message-structure-contract.entity';
import { MessageUnderstandingRun } from '../processing/entities/message-understanding-run.entity';
import { SourceMessageStructureContract } from '../processing/entities/source-message-structure-contract.entity';
import { UnknownTermCandidate } from '../processing/unknown-mentions/unknown-term-candidate.entity';
import { UnknownTermObservation } from '../processing/unknown-mentions/unknown-term-observation.entity';
import { RagCorpusState } from '../rag/entities/rag-corpus-state.entity';
import { RagExperience } from '../rag/entities/rag-experience.entity';
import { RagShadowEvaluation } from '../rag/entities/rag-shadow-evaluation.entity';
import { RagWorkerDeferral } from '../rag/entities/rag-worker-deferral.entity';
import { Source } from '../source/entities/source.entity';
import { InfoEventItem } from '../threat/entities/info-event-item.entity';
import { InfoEvent } from '../threat/entities/info-event.entity';
import { ThreatOfficialAlertClear } from '../threat/entities/threat-official-alert-clear.entity';
import { Signal } from '../threat/entities/signal.entity';
import { ThreatDetectionRule } from '../threat/entities/threat-detection-rule.entity';
import { ThreatEventEvidence } from '../threat/entities/threat-event-evidence.entity';
import { ThreatEvent } from '../threat/entities/threat-event.entity';
import { ThreatTypeConfig } from '../threat/entities/threat-type-config.entity';

/**
 * Every entity of the application: the schema the migrations must produce.
 * The application, the migration CLI and the migration drift spec all load
 * this list, so a table can only exist when an entity declares it
 * (`database-entities.spec.ts` fails when an `*.entity.ts` is missing here).
 */
export const DATABASE_ENTITIES = [
  InfoEvent,
  InfoEventItem,
  Installation,
  LocationAlias,
  MessageStructureContract,
  MessageUnderstandingRun,
  OfficialRegionAlertEntity,
  RagCorpusState,
  RagExperience,
  RagShadowEvaluation,
  RagWorkerDeferral,
  RawMessage,
  Region,
  Signal,
  Source,
  SourceMessageStructureContract,
  ThreatDetectionRule,
  ThreatEvent,
  ThreatEventEvidence,
  ThreatOfficialAlertClear,
  ThreatTypeConfig,
  UnknownTermCandidate,
  UnknownTermObservation,
  UserOfficialAlertLevelPreference,
  UserSignalKindPreference,
  UserThreatPreference,
] as const;

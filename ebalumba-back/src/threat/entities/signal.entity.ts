import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import {
  ClaimContextRelation,
  ClaimLocationSource,
  InfoHorizon,
  MovementDirection,
  ResolutionMethod,
  SignalKind,
  SignalRetractionReason,
  ThreatAction,
  ThreatType,
} from '../../common/enums';
import { RawMessage } from '../../ingestion/entities/raw-message.entity';
import { MessageUnderstandingRun } from '../../processing/entities/message-understanding-run.entity';
import { LocationResolutionSnapshot } from '../../processing/location-resolution';

@Entity('signals')
@Index(
  'signals_raw_message_claim_fp_uidx',
  ['rawMessageId', 'claimFingerprint'],
  {
    unique: true,
  },
)
export class Signal {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'raw_message_id', type: 'uuid' })
  rawMessageId: string;

  @ManyToOne(() => RawMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'raw_message_id' })
  rawMessage: RawMessage;

  @Column({ name: 'claim_index', type: 'int', default: 0 })
  claimIndex: number;

  @Index()
  @Column({ name: 'claim_fingerprint', type: 'varchar', length: 64 })
  claimFingerprint: string;

  @Column({ name: 'evidence_text', type: 'text', nullable: true })
  evidenceText: string | null;

  @Column({ name: 'relation_confidence', type: 'float', default: 1 })
  relationConfidence: number;

  @Column({ type: 'enum', enum: ThreatAction })
  action: ThreatAction;

  @Column({
    type: 'enum',
    enum: SignalKind,
    default: SignalKind.THREAT,
  })
  kind: SignalKind;

  @Column({
    name: 'threat_type',
    type: 'enum',
    enum: ThreatType,
    nullable: true,
  })
  threatType: ThreatType | null;

  @Column({ name: 'country_ids', type: 'uuid', array: true, default: [] })
  countryIds: string[];

  @Column({ name: 'state_ids', type: 'uuid', array: true, default: [] })
  stateIds: string[];

  @Column({ name: 'community_ids', type: 'uuid', array: true, default: [] })
  communityIds: string[];

  @Column({ name: 'settlement_ids', type: 'uuid', array: true, default: [] })
  settlementIds: string[];

  /**
   * DISTRICT of the claim's place: the district it names, or the district of
   * its community. Part of the event identity: a state-level signal with a
   * district joins or opens that district's event (drawn at the district
   * centre), and a community event records its district.
   */
  @Column({ name: 'district_ids', type: 'uuid', array: true, default: [] })
  districtIds: string[];

  @Column({ name: 'source_confidence', type: 'float' })
  sourceConfidence: number;

  @Column({ name: 'location_confidence', type: 'float' })
  locationConfidence: number;

  @Column({ name: 'threat_confidence', type: 'float' })
  threatConfidence: number;

  @Column({ name: 'total_confidence', type: 'float' })
  totalConfidence: number;

  @Column({
    name: 'resolution_method',
    type: 'enum',
    enum: ResolutionMethod,
  })
  resolutionMethod: ResolutionMethod;

  @Column({ name: 'reasoning_summary', type: 'text', nullable: true })
  reasoningSummary: string | null;

  @Column({ name: 'location_resolution', type: 'jsonb', nullable: true })
  locationResolution: LocationResolutionSnapshot | null;

  @Column({
    name: 'movement_direction',
    type: 'enum',
    enum: MovementDirection,
    nullable: true,
  })
  movementDirection: MovementDirection | null;

  @Column({
    name: 'location_source',
    type: 'enum',
    enum: ClaimLocationSource,
    nullable: true,
  })
  locationSource: ClaimLocationSource | null;

  @Column({
    name: 'context_relation',
    type: 'enum',
    enum: ClaimContextRelation,
    nullable: true,
  })
  contextRelation: ClaimContextRelation | null;

  @Column({ name: 'context_raw_message_id', type: 'uuid', nullable: true })
  contextRawMessageId: string | null;

  @Column({ name: 'reply_depth', type: 'int', nullable: true })
  replyDepth: number | null;

  @Column({
    name: 'info_horizon',
    type: 'enum',
    enum: InfoHorizon,
    nullable: true,
  })
  infoHorizon: InfoHorizon | null;

  @Column({ name: 'forecast_from', type: 'timestamptz', nullable: true })
  forecastFrom: Date | null;

  @Column({ name: 'forecast_to', type: 'timestamptz', nullable: true })
  forecastTo: Date | null;

  @Column({
    name: 'mentioned_models',
    type: 'varchar',
    array: true,
    default: [],
  })
  mentionedModels: string[];

  @Column({
    name: 'message_understanding_run_id',
    type: 'uuid',
    nullable: true,
  })
  messageUnderstandingRunId: string | null;

  @ManyToOne(() => MessageUnderstandingRun, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'message_understanding_run_id' })
  messageUnderstandingRun: MessageUnderstandingRun | null;

  @Column({ name: 'retracted_at', type: 'timestamptz', nullable: true })
  retractedAt: Date | null;

  @Column({
    name: 'retraction_reason',
    type: 'enum',
    enum: SignalRetractionReason,
    nullable: true,
  })
  retractionReason: SignalRetractionReason | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

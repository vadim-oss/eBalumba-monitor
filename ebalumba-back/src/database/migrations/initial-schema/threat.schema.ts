import type { SchemaPart } from './schema-part';

/** Hazard catalogue, detection rules, signals and the aggregated events. */
export const THREAT_SCHEMA: SchemaPart = {
  name: 'threat',
  up: [
    `CREATE TYPE "threat_type_configs_id_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TABLE "threat_type_configs" (
      "id" "threat_type_configs_id_enum" NOT NULL,
      "code" character varying NOT NULL,
      "parent" character varying,
      "display_name" character varying NOT NULL,
      "speech_label" character varying NOT NULL,
      "icon" character varying NOT NULL,
      "map_color" character varying NOT NULL,
      "default_sound" character varying NOT NULL,
      "default_ttl_minutes" integer NOT NULL,
      "severity" integer NOT NULL,
      CONSTRAINT "threat_type_configs_code_key" UNIQUE ("code"),
      CONSTRAINT "threat_type_configs_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE TYPE "threat_detection_rules_match_type_enum" AS ENUM (
      'EXACT', 'REGEX'
    )`,
    `CREATE TYPE "threat_detection_rules_kind_enum" AS ENUM (
      'THREAT', 'INFO'
    )`,
    `CREATE TYPE "threat_detection_rules_threat_type_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TYPE "threat_detection_rules_action_enum" AS ENUM (
      'START', 'UPDATE', 'END', 'UNKNOWN'
    )`,
    `CREATE TYPE "threat_detection_rules_info_horizon_enum" AS ENUM (
      'SHORT_LIVED', 'LONG_LIVED'
    )`,
    `CREATE TYPE "threat_detection_rules_scope_hint_enum" AS ENUM (
      'COUNTRY', 'STATE', 'DISTRICT', 'COMMUNITY', 'SETTLEMENT', 'POINT'
    )`,
    `CREATE TYPE "threat_detection_rules_source_enum" AS ENUM (
      'SEED'
    )`,
    `CREATE TABLE "threat_detection_rules" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "expression" character varying NOT NULL,
      "normalized_expression" character varying,
      "match_type" "threat_detection_rules_match_type_enum" NOT NULL,
      "kind" "threat_detection_rules_kind_enum" NOT NULL,
      "threat_type" "threat_detection_rules_threat_type_enum",
      "action" "threat_detection_rules_action_enum" NOT NULL DEFAULT 'START',
      "info_horizon" "threat_detection_rules_info_horizon_enum",
      "scope_hint" "threat_detection_rules_scope_hint_enum",
      "mentioned_models" character varying array NOT NULL DEFAULT '{}',
      "priority" integer NOT NULL DEFAULT '0',
      "specificity" integer NOT NULL DEFAULT '0',
      "enabled" boolean NOT NULL DEFAULT true,
      "source" "threat_detection_rules_source_enum" NOT NULL DEFAULT 'SEED',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "threat_detection_rules_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE INDEX "threat_detection_rules_enabled_idx"
      ON "threat_detection_rules" ("enabled")`,
    `CREATE UNIQUE INDEX "threat_detection_rules_match_type_normalized_expression_idx"
      ON "threat_detection_rules" ("match_type", "normalized_expression")`,
    `CREATE TYPE "signals_action_enum" AS ENUM (
      'START', 'UPDATE', 'END', 'UNKNOWN'
    )`,
    `CREATE TYPE "signals_kind_enum" AS ENUM ('THREAT', 'INFO')`,
    `CREATE TYPE "signals_threat_type_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TYPE "signals_resolution_method_enum" AS ENUM (
      'RULE', 'DETERMINISTIC', 'ALIAS', 'LOCAL_RAG', 'LLM', 'AGENT'
    )`,
    `CREATE TYPE "signals_movement_direction_enum" AS ENUM (
      'NORTH', 'NORTH_EAST', 'EAST', 'SOUTH_EAST', 'SOUTH',
      'SOUTH_WEST', 'WEST', 'NORTH_WEST'
    )`,
    `CREATE TYPE "signals_location_source_enum" AS ENUM (
      'CURRENT', 'REPLY', 'DEFAULT'
    )`,
    `CREATE TYPE "signals_context_relation_enum" AS ENUM (
      'NONE', 'CONTINUATION', 'REROUTE', 'ADDITIONAL_THREAT'
    )`,
    `CREATE TYPE "signals_info_horizon_enum" AS ENUM (
      'SHORT_LIVED', 'LONG_LIVED'
    )`,
    `CREATE TYPE "signals_retraction_reason_enum" AS ENUM (
      'SOURCE_MESSAGE_EDITED', 'SOURCE_MESSAGE_DELETED', 'REPROCESSED'
    )`,
    `CREATE TABLE "signals" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "raw_message_id" uuid NOT NULL,
      "claim_index" integer NOT NULL DEFAULT '0',
      "claim_fingerprint" character varying(64) NOT NULL,
      "evidence_text" text,
      "relation_confidence" double precision NOT NULL DEFAULT '1',
      "action" "signals_action_enum" NOT NULL,
      "kind" "signals_kind_enum" NOT NULL DEFAULT 'THREAT',
      "threat_type" "signals_threat_type_enum",
      "country_ids" uuid array NOT NULL DEFAULT '{}',
      "state_ids" uuid array NOT NULL DEFAULT '{}',
      "community_ids" uuid array NOT NULL DEFAULT '{}',
      "settlement_ids" uuid array NOT NULL DEFAULT '{}',
      "district_ids" uuid array NOT NULL DEFAULT '{}',
      "source_confidence" double precision NOT NULL,
      "location_confidence" double precision NOT NULL,
      "threat_confidence" double precision NOT NULL,
      "total_confidence" double precision NOT NULL,
      "resolution_method" "signals_resolution_method_enum" NOT NULL,
      "reasoning_summary" text,
      "location_resolution" jsonb,
      "movement_direction" "signals_movement_direction_enum",
      "location_source" "signals_location_source_enum",
      "context_relation" "signals_context_relation_enum",
      "context_raw_message_id" uuid,
      "reply_depth" integer,
      "info_horizon" "signals_info_horizon_enum",
      "forecast_from" TIMESTAMP WITH TIME ZONE,
      "forecast_to" TIMESTAMP WITH TIME ZONE,
      "mentioned_models" character varying array NOT NULL DEFAULT '{}',
      "message_understanding_run_id" uuid,
      "retracted_at" TIMESTAMP WITH TIME ZONE,
      "retraction_reason" "signals_retraction_reason_enum",
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "signals_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "signals_raw_message_id_fkey" FOREIGN KEY ("raw_message_id") REFERENCES "raw_messages"("id") ON DELETE CASCADE,
      CONSTRAINT "signals_message_understanding_run_id_fkey" FOREIGN KEY ("message_understanding_run_id") REFERENCES "message_understanding_runs"("id") ON DELETE SET NULL
    )`,
    `CREATE INDEX "signals_claim_fingerprint_idx"
      ON "signals" ("claim_fingerprint")`,
    `CREATE UNIQUE INDEX "signals_raw_message_claim_fp_uidx"
      ON "signals" ("raw_message_id", "claim_fingerprint")`,
    `CREATE TYPE "threat_events_threat_type_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TYPE "threat_events_status_enum" AS ENUM (
      'ACTIVE', 'ENDED', 'STALE'
    )`,
    `CREATE TYPE "threat_events_scope_type_enum" AS ENUM (
      'COUNTRY', 'STATE', 'DISTRICT', 'COMMUNITY', 'SETTLEMENT', 'POINT'
    )`,
    `CREATE TYPE "threat_events_movement_direction_enum" AS ENUM (
      'NORTH', 'NORTH_EAST', 'EAST', 'SOUTH_EAST', 'SOUTH',
      'SOUTH_WEST', 'WEST', 'NORTH_WEST'
    )`,
    `CREATE TYPE "threat_events_end_reason_enum" AS ENUM (
      'EXPLICIT_SIGNAL', 'OFFICIAL_ALL_CLEAR', 'SOURCE_MESSAGE_EDITED',
      'SOURCE_MESSAGE_DELETED', 'MERGED_REROUTE', 'REPROCESSED'
    )`,
    `CREATE TABLE "threat_events" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "threat_type" "threat_events_threat_type_enum" NOT NULL,
      "status" "threat_events_status_enum" NOT NULL DEFAULT 'ACTIVE',
      "scope_type" "threat_events_scope_type_enum" NOT NULL,
      "country_id" uuid,
      "state_id" uuid,
      "community_id" uuid,
      "district_id" uuid,
      "confidence" double precision NOT NULL DEFAULT '0',
      "started_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "last_evidence_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "ended_at" TIMESTAMP WITH TIME ZONE,
      "version" integer NOT NULL DEFAULT '1',
      "ttl_minutes" integer NOT NULL,
      "movement_direction" "threat_events_movement_direction_enum",
      "end_reason" "threat_events_end_reason_enum",
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "threat_events_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE INDEX "threat_events_district_id_status_idx"
      ON "threat_events" ("district_id", "status")`,
    `CREATE INDEX "threat_events_country_id_status_idx"
      ON "threat_events" ("country_id", "status")`,
    `CREATE INDEX "threat_events_state_id_status_idx"
      ON "threat_events" ("state_id", "status")`,
    `CREATE INDEX "threat_events_community_id_status_idx"
      ON "threat_events" ("community_id", "status")`,
    `CREATE INDEX "threat_events_threat_type_status_idx"
      ON "threat_events" ("threat_type", "status")`,
    `CREATE TABLE "threat_event_evidence" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "threat_event_id" uuid NOT NULL,
      "signal_id" uuid NOT NULL,
      "source_id" uuid NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "threat_event_evidence_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "threat_event_evidence_threat_event_id_fkey" FOREIGN KEY ("threat_event_id") REFERENCES "threat_events"("id") ON DELETE CASCADE,
      CONSTRAINT "threat_event_evidence_signal_id_fkey" FOREIGN KEY ("signal_id") REFERENCES "signals"("id") ON DELETE CASCADE
    )`,
    `CREATE INDEX "threat_event_evidence_signal_id_idx"
      ON "threat_event_evidence" ("signal_id")`,
    `CREATE UNIQUE INDEX "threat_event_evidence_event_signal_uidx"
      ON "threat_event_evidence" ("threat_event_id", "signal_id")`,
    `CREATE TYPE "info_events_status_enum" AS ENUM ('ACTIVE', 'EXPIRED')`,
    `CREATE TYPE "info_events_scope_type_enum" AS ENUM (
      'COUNTRY', 'STATE', 'DISTRICT', 'COMMUNITY', 'SETTLEMENT', 'POINT'
    )`,
    `CREATE TYPE "info_events_horizon_enum" AS ENUM (
      'SHORT_LIVED', 'LONG_LIVED'
    )`,
    `CREATE TABLE "info_events" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "status" "info_events_status_enum" NOT NULL DEFAULT 'ACTIVE',
      "scope_type" "info_events_scope_type_enum" NOT NULL,
      "country_id" uuid,
      "state_id" uuid,
      "horizon" "info_events_horizon_enum" NOT NULL,
      "summary" text,
      "last_evidence_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "version" integer NOT NULL DEFAULT '1',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "info_events_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE INDEX "info_events_state_id_status_idx"
      ON "info_events" ("state_id", "status")`,
    `CREATE INDEX "info_events_country_id_status_idx"
      ON "info_events" ("country_id", "status")`,
    `CREATE INDEX "info_events_horizon_status_idx"
      ON "info_events" ("horizon", "status")`,
    `CREATE TYPE "info_event_items_threat_type_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TABLE "info_event_items" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "info_event_id" uuid NOT NULL,
      "signal_id" uuid NOT NULL,
      "threat_type" "info_event_items_threat_type_enum",
      "forecast_from" TIMESTAMP WITH TIME ZONE,
      "forecast_to" TIMESTAMP WITH TIME ZONE,
      "confidence" double precision NOT NULL DEFAULT '0',
      "mentioned_models" character varying array NOT NULL DEFAULT '{}',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "info_event_items_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "info_event_items_info_event_id_fkey" FOREIGN KEY ("info_event_id") REFERENCES "info_events"("id") ON DELETE CASCADE,
      CONSTRAINT "info_event_items_signal_id_fkey" FOREIGN KEY ("signal_id") REFERENCES "signals"("id") ON DELETE CASCADE
    )`,
    `CREATE UNIQUE INDEX "info_event_items_info_event_id_signal_id_idx"
      ON "info_event_items" ("info_event_id", "signal_id")`,
    `CREATE TYPE "threat_official_alert_clears_official_alert_type_enum" AS ENUM (
      'UNKNOWN', 'SEVERE_WEATHER', 'FLOOD', 'WILDFIRE', 'HAZMAT',
      'RADIATION', 'INFO', 'CUSTOM'
    )`,
    `CREATE TABLE "threat_official_alert_clears" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "official_region_code" character varying NOT NULL,
      "official_alert_type" "threat_official_alert_clears_official_alert_type_enum" NOT NULL,
      "cleared_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "threat_official_alert_clears_official_region_code_offi_99cd2227" UNIQUE ("official_region_code", "official_alert_type"),
      CONSTRAINT "threat_official_alert_clears_pkey" PRIMARY KEY ("id")
    )`,
  ],
  down: [
    'DROP TABLE "threat_official_alert_clears"',
    'DROP TYPE "threat_official_alert_clears_official_alert_type_enum"',
    'DROP TABLE "info_event_items"',
    'DROP TYPE "info_event_items_threat_type_enum"',
    'DROP TABLE "info_events"',
    'DROP TYPE "info_events_horizon_enum"',
    'DROP TYPE "info_events_scope_type_enum"',
    'DROP TYPE "info_events_status_enum"',
    'DROP TABLE "threat_event_evidence"',
    'DROP TABLE "threat_events"',
    'DROP TYPE "threat_events_end_reason_enum"',
    'DROP TYPE "threat_events_movement_direction_enum"',
    'DROP TYPE "threat_events_scope_type_enum"',
    'DROP TYPE "threat_events_status_enum"',
    'DROP TYPE "threat_events_threat_type_enum"',
    'DROP TABLE "signals"',
    'DROP TYPE "signals_retraction_reason_enum"',
    'DROP TYPE "signals_info_horizon_enum"',
    'DROP TYPE "signals_context_relation_enum"',
    'DROP TYPE "signals_location_source_enum"',
    'DROP TYPE "signals_movement_direction_enum"',
    'DROP TYPE "signals_resolution_method_enum"',
    'DROP TYPE "signals_threat_type_enum"',
    'DROP TYPE "signals_kind_enum"',
    'DROP TYPE "signals_action_enum"',
    'DROP TABLE "threat_detection_rules"',
    'DROP TYPE "threat_detection_rules_source_enum"',
    'DROP TYPE "threat_detection_rules_scope_hint_enum"',
    'DROP TYPE "threat_detection_rules_info_horizon_enum"',
    'DROP TYPE "threat_detection_rules_action_enum"',
    'DROP TYPE "threat_detection_rules_threat_type_enum"',
    'DROP TYPE "threat_detection_rules_kind_enum"',
    'DROP TYPE "threat_detection_rules_match_type_enum"',
    'DROP TABLE "threat_type_configs"',
    'DROP TYPE "threat_type_configs_id_enum"',
  ],
};

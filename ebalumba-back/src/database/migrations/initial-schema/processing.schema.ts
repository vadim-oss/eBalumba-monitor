import type { SchemaPart } from './schema-part';

/** Message structure contracts, understanding runs and unknown-term mining. */
export const PROCESSING_SCHEMA: SchemaPart = {
  name: 'processing',
  up: [
    `CREATE TYPE "message_structure_contracts_origin_enum" AS ENUM (
      'SEED'
    )`,
    `CREATE TABLE "message_structure_contracts" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "code" character varying(64) NOT NULL,
      "version" character varying(32) NOT NULL,
      "parser_key" character varying(64) NOT NULL,
      "parser_version" character varying(32) NOT NULL DEFAULT '1',
      "output_schema_version" character varying(32) NOT NULL,
      "enabled" boolean NOT NULL DEFAULT true,
      "priority" integer NOT NULL DEFAULT '0',
      "full_match_required" boolean NOT NULL DEFAULT true,
      "supports_multiple_claims" boolean NOT NULL DEFAULT false,
      "supports_reply_semantics" boolean NOT NULL DEFAULT false,
      "description" text NOT NULL DEFAULT '',
      "config" jsonb,
      "config_hash" character varying(64),
      "definition_hash" character varying(64),
      "origin" "message_structure_contracts_origin_enum" NOT NULL DEFAULT 'SEED',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "message_structure_contracts_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE UNIQUE INDEX "message_structure_contracts_code_version_idx"
      ON "message_structure_contracts" ("code", "version")`,
    `CREATE TYPE "source_message_structure_contracts_origin_enum" AS ENUM (
      'SEED'
    )`,
    `CREATE TABLE "source_message_structure_contracts" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "source_id" uuid NOT NULL,
      "contract_id" uuid NOT NULL,
      "enabled" boolean NOT NULL DEFAULT true,
      "priority_override" integer,
      "origin" "source_message_structure_contracts_origin_enum" NOT NULL DEFAULT 'SEED',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "source_message_structure_contracts_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "source_message_structure_contracts_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE,
      CONSTRAINT "source_message_structure_contracts_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "message_structure_contracts"("id") ON DELETE CASCADE
    )`,
    `CREATE UNIQUE INDEX "source_message_structure_contracts_source_id_contract_id_idx"
      ON "source_message_structure_contracts" ("source_id", "contract_id")`,
    `CREATE TYPE "message_understanding_runs_status_enum" AS ENUM (
      'COMPLETED', 'FAILED', 'MISSING_REPLY_CONTEXT'
    )`,
    `CREATE TYPE "message_understanding_runs_processing_path_enum" AS ENUM (
      'DETERMINISTIC', 'LOCAL_RAG', 'LLM', 'HYBRID'
    )`,
    `CREATE TYPE "message_understanding_runs_rag_gate_decision_enum" AS ENUM (
      'ACCEPTED_ACTIONABLE', 'ACCEPTED_NON_ACTIONABLE', 'REJECTED',
      'UNAVAILABLE'
    )`,
    `CREATE TYPE "message_understanding_runs_message_decision_enum" AS ENUM (
      'ACTIONABLE', 'NON_ACTIONABLE', 'UNRESOLVED'
    )`,
    `CREATE TYPE "message_understanding_runs_message_class_enum" AS ENUM (
      'THREAT', 'INFO', 'WEATHER', 'ADVERTISEMENT', 'NEWS',
      'SITUATION_SUMMARY', 'SERVICE', 'OTHER', 'UNCERTAIN'
    )`,
    `CREATE TYPE "message_understanding_runs_input_contract_kind_enum" AS ENUM (
      'FREE_TEXT', 'TRUSTED_STRUCTURED'
    )`,
    `CREATE TYPE "message_understanding_runs_downstream_stage_enum" AS ENUM (
      'SIGNAL_PERSIST', 'AGGREGATION', 'SSE'
    )`,
    `CREATE TYPE "message_understanding_runs_resolution_method_enum" AS ENUM (
      'RULE', 'DETERMINISTIC', 'ALIAS', 'LOCAL_RAG', 'LLM', 'AGENT'
    )`,
    `CREATE TABLE "message_understanding_runs" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "raw_message_id" uuid NOT NULL,
      "reply_raw_message_id" uuid,
      "status" "message_understanding_runs_status_enum" NOT NULL,
      "processing_path" "message_understanding_runs_processing_path_enum" NOT NULL,
      "pipeline_version" character varying(32) NOT NULL,
      "schema_version" character varying(32) NOT NULL,
      "llm_provider" character varying(64),
      "llm_model" character varying(128),
      "current_message_snapshot" jsonb NOT NULL,
      "reply_context_snapshot" jsonb,
      "extraction_snapshot" jsonb,
      "result_snapshot" jsonb,
      "resolved_claims" jsonb,
      "rejected_claims" jsonb,
      "ambiguous_claims" jsonb,
      "claims_need_llm" boolean NOT NULL DEFAULT false,
      "claims_link_reason" character varying(128) NOT NULL DEFAULT '',
      "llm_skip_reason" character varying(32),
      "rag_gate_decision" "message_understanding_runs_rag_gate_decision_enum",
      "rag_gate_reasons" jsonb,
      "rag_corpus_revision" integer,
      "rag_evaluator_version" character varying(32),
      "rag_gate_config_hash" character varying(64),
      "rag_neighbors" jsonb,
      "rag_duration_ms" integer,
      "message_decision" "message_understanding_runs_message_decision_enum" NOT NULL DEFAULT 'UNRESOLVED',
      "message_class" "message_understanding_runs_message_class_enum" NOT NULL DEFAULT 'UNCERTAIN',
      "decision_confidence" double precision NOT NULL DEFAULT '0',
      "unknown_mentions" jsonb,
      "understanding_evidence" text,
      "source_is_official" boolean NOT NULL DEFAULT false,
      "input_contract_kind" "message_understanding_runs_input_contract_kind_enum" NOT NULL DEFAULT 'FREE_TEXT',
      "input_contract_id" character varying(128),
      "input_contract_version" character varying(32),
      "matched_contract_definition_id" uuid,
      "contract_matched" boolean NOT NULL DEFAULT false,
      "contract_validated" boolean NOT NULL DEFAULT false,
      "deterministic_finalization_eligible" boolean NOT NULL DEFAULT false,
      "deterministic_finalization_reason" character varying(64) NOT NULL DEFAULT 'not_evaluated',
      "parser_diagnostics" jsonb,
      "unconsumed_text_length" integer NOT NULL DEFAULT '0',
      "parser_key" character varying(64),
      "parser_version" character varying(32),
      "structure_hints" jsonb,
      "contract_parse_result" jsonb,
      "duration_ms" integer NOT NULL DEFAULT '0',
      "resolution_method" "message_understanding_runs_resolution_method_enum",
      "node_durations_ms" jsonb,
      "llm_calls" integer NOT NULL DEFAULT '0',
      "llm_cache_hits" integer NOT NULL DEFAULT '0',
      "llm_fallback_uses" integer NOT NULL DEFAULT '0',
      "llm_budget_waits" integer NOT NULL DEFAULT '0',
      "llm_budget_wait_ms" integer NOT NULL DEFAULT '0',
      "llm_batch_size" integer,
      "error" jsonb,
      "downstream_stage" "message_understanding_runs_downstream_stage_enum",
      "downstream_error" jsonb,
      "previous_run_id" uuid,
      "superseded_by_run_id" uuid,
      "superseded_at" TIMESTAMP WITH TIME ZONE,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "message_understanding_runs_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "message_understanding_runs_raw_message_id_fkey" FOREIGN KEY ("raw_message_id") REFERENCES "raw_messages"("id") ON DELETE CASCADE
    )`,
    `CREATE UNIQUE INDEX "message_understanding_runs_current_raw_message_uidx"
      ON "message_understanding_runs" ("raw_message_id") WHERE "superseded_at" IS NULL`,
    `CREATE INDEX "message_understanding_runs_created_at_idx"
      ON "message_understanding_runs" ("created_at")`,
    `CREATE INDEX "message_understanding_runs_raw_message_id_superseded_at_idx"
      ON "message_understanding_runs" ("raw_message_id", "superseded_at")`,
    `CREATE INDEX "message_understanding_runs_raw_message_id_created_at_idx"
      ON "message_understanding_runs" ("raw_message_id", "created_at")`,
    `CREATE TYPE "unknown_term_candidates_semantic_role_enum" AS ENUM (
      'MODEL', 'THREAT_TERM', 'LOCATION', 'WEATHER_PHENOMENON', 'OTHER'
    )`,
    `CREATE TABLE "unknown_term_candidates" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "normalized_text" character varying(80) NOT NULL,
      "variants" jsonb NOT NULL DEFAULT '[]',
      "occurrence_count" integer NOT NULL DEFAULT '0',
      "distinct_source_count" integer NOT NULL DEFAULT '0',
      "actionable_count" integer NOT NULL DEFAULT '0',
      "non_actionable_count" integer NOT NULL DEFAULT '0',
      "threat_type_distribution" jsonb NOT NULL DEFAULT '[]',
      "semantic_role" "unknown_term_candidates_semantic_role_enum" NOT NULL DEFAULT 'OTHER',
      "first_seen_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "last_seen_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "unknown_term_candidates_normalized_uidx" UNIQUE ("normalized_text"),
      CONSTRAINT "unknown_term_candidates_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE TYPE "unknown_term_observations_semantic_role_enum" AS ENUM (
      'MODEL', 'THREAT_TERM', 'LOCATION', 'WEATHER_PHENOMENON', 'OTHER'
    )`,
    `CREATE TYPE "unknown_term_observations_predicted_threat_type_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TYPE "unknown_term_observations_message_class_enum" AS ENUM (
      'THREAT', 'INFO', 'WEATHER', 'ADVERTISEMENT', 'NEWS',
      'SITUATION_SUMMARY', 'SERVICE', 'OTHER', 'UNCERTAIN'
    )`,
    `CREATE TABLE "unknown_term_observations" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "message_understanding_run_id" uuid NOT NULL,
      "raw_message_id" uuid NOT NULL,
      "source_id" uuid NOT NULL,
      "surface_text" character varying(80) NOT NULL,
      "normalized_text" character varying(80) NOT NULL,
      "start" integer NOT NULL,
      "end" integer NOT NULL,
      "semantic_role" "unknown_term_observations_semantic_role_enum" NOT NULL,
      "predicted_threat_type" "unknown_term_observations_predicted_threat_type_enum",
      "prediction_confidence" double precision NOT NULL DEFAULT '0',
      "message_class" "unknown_term_observations_message_class_enum" NOT NULL,
      "evidence" jsonb NOT NULL DEFAULT '{}',
      "event_created" boolean NOT NULL DEFAULT false,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "superseded_at" TIMESTAMP WITH TIME ZONE,
      CONSTRAINT "unknown_term_observations_span_uidx" UNIQUE ("message_understanding_run_id", "start", "end", "normalized_text"),
      CONSTRAINT "unknown_term_observations_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "unknown_term_observations_message_understanding_run_id_fkey" FOREIGN KEY ("message_understanding_run_id") REFERENCES "message_understanding_runs"("id") ON DELETE CASCADE,
      CONSTRAINT "unknown_term_observations_raw_message_id_fkey" FOREIGN KEY ("raw_message_id") REFERENCES "raw_messages"("id") ON DELETE CASCADE
    )`,
    `CREATE INDEX "unknown_term_observations_raw_message_id_idx"
      ON "unknown_term_observations" ("raw_message_id")`,
    `CREATE INDEX "unknown_term_observations_normalized_text_superseded_at_idx"
      ON "unknown_term_observations" ("normalized_text", "superseded_at")`,
  ],
  down: [
    'DROP TABLE "unknown_term_observations"',
    'DROP TYPE "unknown_term_observations_message_class_enum"',
    'DROP TYPE "unknown_term_observations_predicted_threat_type_enum"',
    'DROP TYPE "unknown_term_observations_semantic_role_enum"',
    'DROP TABLE "unknown_term_candidates"',
    'DROP TYPE "unknown_term_candidates_semantic_role_enum"',
    'DROP TABLE "message_understanding_runs"',
    'DROP TYPE "message_understanding_runs_resolution_method_enum"',
    'DROP TYPE "message_understanding_runs_downstream_stage_enum"',
    'DROP TYPE "message_understanding_runs_input_contract_kind_enum"',
    'DROP TYPE "message_understanding_runs_message_class_enum"',
    'DROP TYPE "message_understanding_runs_message_decision_enum"',
    'DROP TYPE "message_understanding_runs_rag_gate_decision_enum"',
    'DROP TYPE "message_understanding_runs_processing_path_enum"',
    'DROP TYPE "message_understanding_runs_status_enum"',
    'DROP TABLE "source_message_structure_contracts"',
    'DROP TYPE "source_message_structure_contracts_origin_enum"',
    'DROP TABLE "message_structure_contracts"',
    'DROP TYPE "message_structure_contracts_origin_enum"',
  ],
};

import type { SchemaPart } from './schema-part';

/** Verified-experience corpus, shadow evaluations and worker deferrals. */
export const RAG_SCHEMA: SchemaPart = {
  name: 'rag',
  up: [
    `CREATE TABLE "rag_corpus_state" (
      "id" integer NOT NULL,
      "revision" integer NOT NULL DEFAULT '1',
      "bootstrap_inputs_hash" character varying(64),
      "bootstrapped_at" TIMESTAMP WITH TIME ZONE,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "rag_corpus_state_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE TYPE "rag_experiences_processing_path_enum" AS ENUM (
      'DETERMINISTIC', 'LOCAL_RAG', 'LLM', 'HYBRID'
    )`,
    `CREATE TYPE "rag_experiences_message_decision_enum" AS ENUM (
      'ACTIONABLE', 'NON_ACTIONABLE', 'UNRESOLVED'
    )`,
    `CREATE TYPE "rag_experiences_message_class_enum" AS ENUM (
      'THREAT', 'INFO', 'WEATHER', 'ADVERTISEMENT', 'NEWS',
      'SITUATION_SUMMARY', 'SERVICE', 'OTHER', 'UNCERTAIN'
    )`,
    `CREATE TYPE "rag_experiences_quality_status_enum" AS ENUM (
      'CANDIDATE', 'VERIFIED', 'REJECTED'
    )`,
    `CREATE TABLE "rag_experiences" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "message_understanding_run_id" uuid NOT NULL,
      "raw_message_id" uuid NOT NULL,
      "source_id" uuid NOT NULL,
      "original_source_id" character varying(256),
      "source_namespace" character varying(256),
      "source_emoji_tokens" jsonb,
      "source_emoji_signature" text,
      "original_external_message_id" character varying(128),
      "dataset_created_at" TIMESTAMP WITH TIME ZONE,
      "normalized_text" text NOT NULL,
      "canonical_text" text NOT NULL DEFAULT '',
      "context_representation" text NOT NULL DEFAULT '',
      "context_representation_version" character varying(32) NOT NULL DEFAULT '4',
      "context_hash" character varying(64) NOT NULL,
      "embedding" vector(384) NOT NULL,
      "location_placeholders" jsonb NOT NULL,
      "claim_skeleton" jsonb NOT NULL,
      "resolved_claims" jsonb NOT NULL,
      "reply_context_metadata" jsonb,
      "processing_path" "rag_experiences_processing_path_enum" NOT NULL,
      "message_decision" "rag_experiences_message_decision_enum",
      "message_class" "rag_experiences_message_class_enum",
      "quality_status" "rag_experiences_quality_status_enum" NOT NULL DEFAULT 'CANDIDATE',
      "retracted_at" TIMESTAMP WITH TIME ZONE,
      "embedding_provider" character varying(64) NOT NULL DEFAULT 'local-transformers',
      "embedding_model" character varying(128) NOT NULL DEFAULT 'Xenova/multilingual-e5-small',
      "embedding_dimensions" integer NOT NULL DEFAULT '384',
      "embedding_version" character varying(64) NOT NULL DEFAULT 'e5-passage-query-v1',
      "canonicalizer_version" character varying(32) NOT NULL DEFAULT '7',
      "skeleton_version" character varying(32) NOT NULL DEFAULT '3',
      "pipeline_version" character varying(32) NOT NULL,
      "schema_version" character varying(32) NOT NULL DEFAULT '3',
      "cluster_id" character varying(128),
      "dataset_split" character varying(32),
      "dataset_version" character varying(64),
      "source_dump_hash" character varying(64),
      "dataset_row_id" character varying(128),
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "rag_experiences_message_understanding_run_id_key" UNIQUE ("message_understanding_run_id"),
      CONSTRAINT "rag_experiences_dataset_row_uidx" UNIQUE ("dataset_version", "source_dump_hash", "dataset_row_id"),
      CONSTRAINT "rag_experiences_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "rag_experiences_message_understanding_run_id_fkey" FOREIGN KEY ("message_understanding_run_id") REFERENCES "message_understanding_runs"("id") ON DELETE CASCADE,
      CONSTRAINT "rag_experiences_raw_message_id_fkey" FOREIGN KEY ("raw_message_id") REFERENCES "raw_messages"("id") ON DELETE CASCADE
    )`,
    `CREATE INDEX "rag_experiences_raw_message_id_idx"
      ON "rag_experiences" ("raw_message_id")`,
    `CREATE INDEX "rag_experiences_source_id_idx"
      ON "rag_experiences" ("source_id")`,
    `CREATE INDEX "rag_experiences_original_source_id_idx"
      ON "rag_experiences" ("original_source_id")`,
    `CREATE INDEX "rag_experiences_source_namespace_idx"
      ON "rag_experiences" ("source_namespace")`,
    `CREATE INDEX "rag_experiences_original_external_message_id_idx"
      ON "rag_experiences" ("original_external_message_id")`,
    `CREATE INDEX "rag_experiences_quality_status_idx"
      ON "rag_experiences" ("quality_status")`,
    `CREATE INDEX "rag_experiences_cluster_id_idx"
      ON "rag_experiences" ("cluster_id")`,
    `CREATE INDEX "rag_experiences_dataset_split_idx"
      ON "rag_experiences" ("dataset_split")`,
    `CREATE INDEX "rag_experiences_created_at_idx"
      ON "rag_experiences" ("created_at")`,
    `CREATE INDEX "rag_experiences_embedding_hnsw_idx"
      ON "rag_experiences" USING hnsw ("embedding" vector_cosine_ops) WITH (m = 16, ef_construction = 64)`,
    `CREATE INDEX "rag_experiences_canonical_text_trgm_idx"
      ON "rag_experiences" USING gin ("canonical_text" gin_trgm_ops)`,
    `CREATE TYPE "rag_shadow_evaluations_gate_decision_enum" AS ENUM (
      'ACCEPTED_ACTIONABLE', 'ACCEPTED_NON_ACTIONABLE', 'REJECTED',
      'UNAVAILABLE'
    )`,
    `CREATE TABLE "rag_shadow_evaluations" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "message_understanding_run_id" uuid NOT NULL,
      "query_experience_id" uuid,
      "evaluator_version" character varying(32) NOT NULL,
      "corpus_revision" integer NOT NULL,
      "embedding_provider" character varying(64) NOT NULL,
      "embedding_model" character varying(128) NOT NULL,
      "embedding_revision" character varying(64) NOT NULL,
      "embedding_dimensions" integer NOT NULL,
      "gate_config_hash" character varying(64) NOT NULL,
      "neighbors" jsonb NOT NULL,
      "retrieval_mode" character varying(16) NOT NULL DEFAULT 'vector',
      "skeleton_consensus" jsonb NOT NULL,
      "candidate_claims" jsonb NOT NULL,
      "gate_decision" "rag_shadow_evaluations_gate_decision_enum" NOT NULL,
      "gate_reasons" jsonb NOT NULL,
      "conflicting_skeleton_margin" double precision,
      "reference_claims" jsonb NOT NULL,
      "exact_match" boolean,
      "mismatch_reasons" jsonb NOT NULL,
      "duration_ms" integer NOT NULL,
      "query_context_representation" text NOT NULL DEFAULT '',
      "query_context_representation_version" character varying(32) NOT NULL,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "rag_shadow_evaluations_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "rag_shadow_evaluations_message_understanding_run_id_fkey" FOREIGN KEY ("message_understanding_run_id") REFERENCES "message_understanding_runs"("id") ON DELETE CASCADE,
      CONSTRAINT "rag_shadow_evaluations_query_experience_id_fkey" FOREIGN KEY ("query_experience_id") REFERENCES "rag_experiences"("id") ON DELETE SET NULL
    )`,
    `CREATE INDEX "rag_shadow_evaluations_message_understanding_run_id_idx"
      ON "rag_shadow_evaluations" ("message_understanding_run_id")`,
    `CREATE INDEX "rag_shadow_evaluations_query_experience_id_idx"
      ON "rag_shadow_evaluations" ("query_experience_id")`,
    `CREATE UNIQUE INDEX "rag_shadow_evaluations_idempotency_uidx"
      ON "rag_shadow_evaluations" ("message_understanding_run_id", "evaluator_version", "corpus_revision", "gate_config_hash")`,
    `CREATE TABLE "rag_worker_deferrals" (
      "message_understanding_run_id" uuid NOT NULL,
      "stage" character varying(16) NOT NULL,
      "next_attempt_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "rag_worker_deferrals_pkey" PRIMARY KEY ("message_understanding_run_id", "stage"),
      CONSTRAINT "rag_worker_deferrals_message_understanding_run_id_fkey" FOREIGN KEY ("message_understanding_run_id") REFERENCES "message_understanding_runs"("id") ON DELETE CASCADE
    )`,
    `CREATE INDEX "rag_worker_deferrals_stage_next_attempt_idx"
      ON "rag_worker_deferrals" ("stage", "next_attempt_at")`,
  ],
  down: [
    'DROP TABLE "rag_worker_deferrals"',
    'DROP TABLE "rag_shadow_evaluations"',
    'DROP TYPE "rag_shadow_evaluations_gate_decision_enum"',
    'DROP TABLE "rag_experiences"',
    'DROP TYPE "rag_experiences_quality_status_enum"',
    'DROP TYPE "rag_experiences_message_class_enum"',
    'DROP TYPE "rag_experiences_message_decision_enum"',
    'DROP TYPE "rag_experiences_processing_path_enum"',
    'DROP TABLE "rag_corpus_state"',
  ],
};

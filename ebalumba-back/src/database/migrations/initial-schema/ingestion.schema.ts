import type { SchemaPart } from './schema-part';

/** Message sources and the raw messages they deliver. */
export const INGESTION_SCHEMA: SchemaPart = {
  name: 'ingestion',
  up: [
    `CREATE TYPE "sources_type_enum" AS ENUM (
      'TELEGRAM', 'HTTP_API', 'DATASET'
    )`,
    `CREATE TABLE "sources" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "name" character varying NOT NULL,
      "type" "sources_type_enum" NOT NULL,
      "external_id" character varying,
      "enabled" boolean NOT NULL DEFAULT true,
      "trust_weight" double precision NOT NULL DEFAULT '0.5',
      "default_region_id" uuid,
      "is_official" boolean NOT NULL DEFAULT false,
      "last_external_message_id" character varying,
      "signatures" text array NOT NULL DEFAULT '{}',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "sources_pkey" PRIMARY KEY ("id")
    )`,
    `CREATE UNIQUE INDEX "sources_type_external_id_idx"
      ON "sources" ("type", "external_id")`,
    `CREATE TYPE "raw_messages_processing_status_enum" AS ENUM (
      'PENDING', 'PROCESSING', 'PROCESSED', 'FAILED', 'SKIPPED',
      'MISSING_REPLY_CONTEXT'
    )`,
    `CREATE TYPE "raw_messages_input_contract_kind_enum" AS ENUM (
      'FREE_TEXT', 'TRUSTED_STRUCTURED'
    )`,
    `CREATE TABLE "raw_messages" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "source_id" uuid NOT NULL,
      "external_message_id" character varying NOT NULL,
      "reply_to_external_message_id" character varying,
      "text" text NOT NULL,
      "normalized_text" text,
      "text_hash" character varying(64),
      "published_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "edited_at" TIMESTAMP WITH TIME ZONE,
      "received_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "processing_status" "raw_messages_processing_status_enum" NOT NULL DEFAULT 'PENDING',
      "retry_count" integer NOT NULL DEFAULT '0',
      "ingest_origin" character varying(8) NOT NULL DEFAULT 'LIVE',
      "next_retry_at" TIMESTAMP WITH TIME ZONE,
      "raw_payload" jsonb,
      "input_contract_kind" "raw_messages_input_contract_kind_enum" NOT NULL DEFAULT 'FREE_TEXT',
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
      "contract_result_snapshot" jsonb,
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "raw_messages_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "raw_messages_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE CASCADE
    )`,
    `CREATE INDEX "raw_messages_source_published_at_idx"
      ON "raw_messages" ("source_id", "published_at")`,
    `CREATE INDEX "raw_messages_processing_status_idx"
      ON "raw_messages" ("processing_status")`,
    `CREATE INDEX "raw_messages_source_id_reply_to_external_message_id_idx"
      ON "raw_messages" ("source_id", "reply_to_external_message_id")`,
    `CREATE UNIQUE INDEX "raw_messages_source_id_external_message_id_idx"
      ON "raw_messages" ("source_id", "external_message_id")`,
  ],
  down: [
    'DROP TABLE "raw_messages"',
    'DROP TYPE "raw_messages_input_contract_kind_enum"',
    'DROP TYPE "raw_messages_processing_status_enum"',
    'DROP TABLE "sources"',
    'DROP TYPE "sources_type_enum"',
  ],
};

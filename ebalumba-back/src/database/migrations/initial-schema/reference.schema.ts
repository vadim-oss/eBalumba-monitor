import type { SchemaPart } from './schema-part';

/** Official alert state. */
export const REFERENCE_SCHEMA: SchemaPart = {
  name: 'reference',
  up: [
    `CREATE TYPE "official_region_alerts_alert_type_enum" AS ENUM (
      'UNKNOWN', 'SEVERE_WEATHER', 'FLOOD', 'WILDFIRE', 'HAZMAT',
      'RADIATION', 'INFO', 'CUSTOM'
    )`,
    `CREATE TYPE "official_region_alerts_alert_level_enum" AS ENUM (
      'RED', 'YELLOW'
    )`,
    `CREATE TABLE "official_region_alerts" (
      "region_code" character varying NOT NULL,
      "region_name" character varying NOT NULL,
      "alert_type" "official_region_alerts_alert_type_enum" NOT NULL,
      "alert_level" "official_region_alerts_alert_level_enum",
      "active" boolean NOT NULL DEFAULT false,
      "active_alerts" jsonb NOT NULL DEFAULT '[]',
      "type_updated_at" jsonb NOT NULL DEFAULT '{}',
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL,
      "version" integer NOT NULL DEFAULT '1',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "record_updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "official_region_alerts_pkey" PRIMARY KEY ("region_code")
    )`,
    `CREATE INDEX "official_region_alerts_updated_at_idx"
      ON "official_region_alerts" ("updated_at")`,
    `CREATE INDEX "official_region_alerts_active_idx"
      ON "official_region_alerts" ("active")`,
  ],
  down: [
    'DROP TABLE "official_region_alerts"',
    'DROP TYPE "official_region_alerts_alert_level_enum"',
    'DROP TYPE "official_region_alerts_alert_type_enum"',
  ],
};

import type { SchemaPart } from './schema-part';

/** Administrative regions and the location alias dictionary. */
export const GEO_SCHEMA: SchemaPart = {
  name: 'geo',
  up: [
    `CREATE TYPE "regions_type_enum" AS ENUM (
      'COUNTRY', 'STATE', 'DISTRICT', 'COMMUNITY', 'SETTLEMENT'
    )`,
    `CREATE TABLE "regions" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "name" character varying NOT NULL,
      "type" "regions_type_enum" NOT NULL,
      "parent_id" uuid,
      "threat_coverage_parent_id" uuid,
      "code" character varying,
      "official_region_code" character varying,
      "district_name" character varying,
      "district_id" uuid,
      "center_name" character varying,
      "center_place_type" character varying,
      "center_code" character varying,
      "geometry" geometry(Geometry,4326),
      "center" geometry(Point,4326),
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "regions_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "regions_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "regions"("id") ON DELETE NO ACTION,
      CONSTRAINT "regions_threat_coverage_parent_id_fkey" FOREIGN KEY ("threat_coverage_parent_id") REFERENCES "regions"("id") ON DELETE SET NULL,
      CONSTRAINT "regions_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "regions"("id") ON DELETE NO ACTION
    )`,
    `CREATE INDEX "regions_threat_coverage_parent_id_idx"
      ON "regions" ("threat_coverage_parent_id")`,
    `CREATE INDEX "regions_official_region_code_idx"
      ON "regions" ("official_region_code")`,
    `CREATE INDEX "regions_type_idx" ON "regions" ("type")`,
    `CREATE INDEX "regions_parent_id_idx" ON "regions" ("parent_id")`,
    `CREATE INDEX "regions_geometry_idx" ON "regions" USING GiST ("geometry")`,
    `CREATE TYPE "location_aliases_kind_enum" AS ENUM (
      'NAME', 'SETTLEMENT', 'NICKNAME', 'ABBREVIATION', 'COLLOQUIAL',
      'MISSPELLING'
    )`,
    `CREATE TYPE "location_aliases_source_enum" AS ENUM (
      'SEED'
    )`,
    `CREATE TABLE "location_aliases" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "phrase" character varying NOT NULL,
      "normalized_phrase" character varying NOT NULL,
      "kind" "location_aliases_kind_enum" NOT NULL DEFAULT 'SETTLEMENT',
      "region_id" uuid NOT NULL,
      "scope_state_name" character varying,
      "scope_district_name" character varying,
      "scope_source_id" uuid,
      "settlement_place_type" character varying,
      "is_community_center" boolean,
      "confidence" double precision NOT NULL DEFAULT '0.5',
      "source" "location_aliases_source_enum" NOT NULL DEFAULT 'SEED',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "last_seen_at" TIMESTAMP WITH TIME ZONE,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "location_aliases_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "location_aliases_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE CASCADE
    )`,
    `CREATE UNIQUE INDEX "location_aliases_normalized_phrase_region_id_idx"
      ON "location_aliases" ("normalized_phrase", "region_id")`,
    `CREATE INDEX "location_aliases_normalized_phrase_idx"
      ON "location_aliases" ("normalized_phrase")`,
    `CREATE INDEX "location_aliases_phrase_idx"
      ON "location_aliases" ("phrase")`,
  ],
  down: [
    'DROP TABLE "location_aliases"',
    'DROP TYPE "location_aliases_source_enum"',
    'DROP TYPE "location_aliases_kind_enum"',
    'DROP TABLE "regions"',
    'DROP TYPE "regions_type_enum"',
  ],
};

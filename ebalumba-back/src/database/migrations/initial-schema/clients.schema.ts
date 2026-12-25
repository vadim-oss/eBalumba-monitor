import type { SchemaPart } from './schema-part';

/** Client installations and their notification preferences. */
export const CLIENTS_SCHEMA: SchemaPart = {
  name: 'clients',
  up: [
    `CREATE TYPE "installations_platform_enum" AS ENUM ('ANDROID', 'WINDOWS')`,
    `CREATE TYPE "installations_location_mode_enum" AS ENUM (
      'MANUAL', 'DETECT_ON_REQUEST', 'FOLLOW_LOCATION'
    )`,
    `CREATE TABLE "installations" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "platform" "installations_platform_enum" NOT NULL DEFAULT 'ANDROID',
      "home_community_id" uuid,
      "current_community_id" uuid,
      "state_id" uuid,
      "location_mode" "installations_location_mode_enum" NOT NULL DEFAULT 'MANUAL',
      "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      "last_seen_at" TIMESTAMP WITH TIME ZONE,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
      CONSTRAINT "installations_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "installations_home_community_id_fkey" FOREIGN KEY ("home_community_id") REFERENCES "regions"("id") ON DELETE NO ACTION,
      CONSTRAINT "installations_current_community_id_fkey" FOREIGN KEY ("current_community_id") REFERENCES "regions"("id") ON DELETE NO ACTION,
      CONSTRAINT "installations_state_id_fkey" FOREIGN KEY ("state_id") REFERENCES "regions"("id") ON DELETE NO ACTION
    )`,
    `CREATE TYPE "user_official_alert_level_preferences_alert_level_enum" AS ENUM (
      'RED', 'YELLOW'
    )`,
    `CREATE TABLE "user_official_alert_level_preferences" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "installation_id" uuid NOT NULL,
      "alert_level" "user_official_alert_level_preferences_alert_level_enum" NOT NULL,
      "sound_enabled" boolean NOT NULL DEFAULT true,
      "text_to_speech" boolean NOT NULL DEFAULT false,
      CONSTRAINT "user_official_alert_level_preferences_installation_id__1bbefd9a" UNIQUE ("installation_id", "alert_level"),
      CONSTRAINT "user_official_alert_level_preferences_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "user_official_alert_level_preferences_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "installations"("id") ON DELETE CASCADE
    )`,
    `CREATE TYPE "user_signal_kind_preferences_signal_kind_enum" AS ENUM (
      'THREAT', 'INFO'
    )`,
    `CREATE TABLE "user_signal_kind_preferences" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "installation_id" uuid NOT NULL,
      "signal_kind" "user_signal_kind_preferences_signal_kind_enum" NOT NULL,
      "display_enabled" boolean NOT NULL DEFAULT true,
      "text_to_speech" boolean NOT NULL DEFAULT false,
      CONSTRAINT "user_signal_kind_preferences_installation_id_signal_kind_key" UNIQUE ("installation_id", "signal_kind"),
      CONSTRAINT "user_signal_kind_preferences_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "user_signal_kind_preferences_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "installations"("id") ON DELETE CASCADE
    )`,
    `CREATE TYPE "user_threat_preferences_threat_type_enum" AS ENUM (
      'UNKNOWN', 'STORM', 'STORM_WIND', 'STORM_TORNADO',
      'STORM_LIGHTNING', 'STORM_HAIL', 'FLOOD', 'FLOOD_FLASH',
      'FLOOD_COASTAL', 'FLOOD_RIVER', 'FLOOD_SURGE', 'WILDFIRE',
      'ROAD_INCIDENT', 'OUTAGE', 'PUBLIC_SAFETY', 'HAZMAT', 'RADIATION',
      'CUSTOM'
    )`,
    `CREATE TABLE "user_threat_preferences" (
      "id" uuid NOT NULL DEFAULT gen_random_uuid(),
      "installation_id" uuid NOT NULL,
      "threat_type" "user_threat_preferences_threat_type_enum" NOT NULL,
      "display_enabled" boolean NOT NULL DEFAULT true,
      "sound_enabled" boolean NOT NULL DEFAULT true,
      "text_to_speech" boolean NOT NULL DEFAULT false,
      CONSTRAINT "user_threat_preferences_installation_id_threat_type_key" UNIQUE ("installation_id", "threat_type"),
      CONSTRAINT "user_threat_preferences_pkey" PRIMARY KEY ("id"),
      CONSTRAINT "user_threat_preferences_installation_id_fkey" FOREIGN KEY ("installation_id") REFERENCES "installations"("id") ON DELETE CASCADE
    )`,
  ],
  down: [
    'DROP TABLE "user_threat_preferences"',
    'DROP TYPE "user_threat_preferences_threat_type_enum"',
    'DROP TABLE "user_signal_kind_preferences"',
    'DROP TYPE "user_signal_kind_preferences_signal_kind_enum"',
    'DROP TABLE "user_official_alert_level_preferences"',
    'DROP TYPE "user_official_alert_level_preferences_alert_level_enum"',
    'DROP TABLE "installations"',
    'DROP TYPE "installations_location_mode_enum"',
    'DROP TYPE "installations_platform_enum"',
  ],
};

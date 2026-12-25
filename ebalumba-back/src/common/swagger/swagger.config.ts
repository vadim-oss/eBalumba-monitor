import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { BACKEND_ROOT } from '../backend-root';

export const SWAGGER_PATH = 'docs';

export const API_TITLE = 'Ebalumba API';

const DEVICE_SCOPED =
  'Anonymous and device-scoped: the client registers an installation on first start and sends its id; there are no accounts and no credentials, so the installation id is the only client identity, and anyone holding it can read and change that installation.';

const API_DESCRIPTION = [
  'Ebalumba monitors civil hazards (storms, floods, wildfires, hazardous materials, outages and more) across the regions of Arcadia.',
  'Source messages enter through ingestion and pass a deterministic-first understanding pipeline: rules and aliases, trusted message contracts, retrieval over verified past decisions (Local RAG), and only then one structured LLM call or a tool-calling agent for a genuine place-name tie.',
  'The resulting signals are aggregated into hazard events (`threats`, `info`) with deterministic confidence and a version that grows with every visible change; official alerts are a separate layer that paints whole regions.',
  'Clients read the current state over REST and follow changes over the server-sent event stream (`stream`).',
  'Every route lives under `/api/v1`; timestamps are ISO 8601 in UTC; region ids are UUIDs, while region codes such as `LAKESHIRE` or `RIVERTON` come from the seed files.',
].join('\n\n');

/**
 * Description of every tag, in the order Swagger UI lists the groups. The
 * completeness spec fails when an endpoint uses a tag that is missing here.
 */
export const SWAGGER_TAG_DESCRIPTIONS: Readonly<Record<string, string>> = {
  threats:
    'Hazard events (THREAT kind) aggregated from signals: current state per region and recent history.',
  info: 'Informational events (INFO kind) such as weather advisories, with a display horizon instead of a lifecycle.',
  'official-alerts':
    'Official alerts: the region fills the map paints, and the signed webhook through which an external alerting system reports changes.',
  stream:
    'Server-sent events with every change of hazard events, informational events and official alerts.',
  catalog:
    'Reference data the client caches: how each hazard type is labelled, coloured, spoken and announced.',
  regions:
    'The administrative catalogue of Arcadia (country, states, districts, communities) with optional GeoJSON geometry.',
  geo: 'Point lookups against the region geometry.',
  installations: `Client installations (platform, home and current community, location mode). ${DEVICE_SCOPED}`,
  location: `The selected communities of an installation. ${DEVICE_SCOPED}`,
  preferences: `Notification preferences of an installation, applied by the client to its own announcements. ${DEVICE_SCOPED}`,
  sources:
    'The message sources the pipeline listens to, with their trust weight and default region.',
  demo: 'Demo ingestion: post, edit and reprocess source messages by hand to exercise the whole pipeline without a live source. The routes are anonymous.',
  insights:
    'Read-only pipeline insights: how messages were resolved, LLM usage and budget, Local RAG shadow evaluation, unknown-term mining and the runtime configuration.',
  health: 'Liveness of the service and its storage dependencies.',
};

interface PackageManifest {
  version: string;
}

/** The backend version from `package.json` (also present in the Docker image). */
export function apiVersion(): string {
  const manifest = JSON.parse(
    readFileSync(join(BACKEND_ROOT, 'package.json'), 'utf8'),
  ) as PackageManifest;
  return manifest.version;
}

export function buildSwaggerConfig(): Omit<OpenAPIObject, 'paths'> {
  const builder = new DocumentBuilder()
    .setTitle(API_TITLE)
    .setDescription(API_DESCRIPTION)
    .setVersion(apiVersion());
  for (const [name, description] of Object.entries(SWAGGER_TAG_DESCRIPTIONS)) {
    builder.addTag(name, description);
  }
  return builder.build();
}

export function createSwaggerDocument(app: INestApplication): OpenAPIObject {
  return SwaggerModule.createDocument(app, buildSwaggerConfig());
}

export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup(SWAGGER_PATH, app, createSwaggerDocument(app), {
    customSiteTitle: API_TITLE,
  });
}

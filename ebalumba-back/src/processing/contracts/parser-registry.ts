import type { StructureParser } from './structure-parse.types';
import { headerBodyEngine } from './engines/header-body.engine';
import { headerItemListEngine } from './engines/header-item-list.engine';
import { routeListEngine } from './engines/route-list.engine';
import { compactTargetEngine } from './engines/compact-target.engine';
import { officialAlertRelayEngine } from './engines/official-alert-relay.engine';

const PARSERS: StructureParser[] = [
  headerBodyEngine,
  headerItemListEngine,
  routeListEngine,
  compactTargetEngine,
  officialAlertRelayEngine,
];

export function getStructureParser(parserKey: string): StructureParser | null {
  return PARSERS.find((parser) => parser.key === parserKey) ?? null;
}

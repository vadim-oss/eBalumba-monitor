import { OfficialAlertRegionHierarchy } from './official-alert-coverage';
import {
  PublicOfficialActiveAlert,
  toPublicOfficialAlert,
} from './official-alert-public';
import { OfficialRegionAlert } from './official-region-alert.interface';

/**
 * One alert of the inspection tree: the public alert fields (opaque `id`, no
 * provider codes) plus the region name, the names of the painted regions and
 * the alerts of the regions directly below.
 */
export interface OfficialAlertTreeNode {
  id: string;
  regionName: string;
  alertType: OfficialRegionAlert['alertType'];
  alertLevel: OfficialRegionAlert['alertLevel'];
  color: string;
  label: string;
  active: boolean;
  updatedAt: string;
  version: number;
  activeAlerts: PublicOfficialActiveAlert[];
  paintTargetRegionNames: string[];
  children: OfficialAlertTreeNode[];
}

/**
 * Nests current alerts by the official region hierarchy (state > district >
 * community). A node is attached only to its direct parent's alert; when the
 * parent has no alert row the node becomes a root instead of skipping a level.
 */
export function buildOfficialAlertCurrentTree(
  alerts: OfficialRegionAlert[],
  hierarchy: OfficialAlertRegionHierarchy,
): OfficialAlertTreeNode[] {
  const nodes = new Map<string, OfficialAlertTreeNode>();
  for (const alert of alerts) {
    nodes.set(alert.regionCode, toTreeNode(alert, hierarchy));
  }

  const roots: OfficialAlertTreeNode[] = [];
  for (const [regionCode, node] of nodes) {
    const parentCode = hierarchy.parentCodeOf(regionCode);
    const parent = parentCode ? nodes.get(parentCode) : undefined;
    if (parent) {
      parent.children.push(node);
      continue;
    }
    roots.push(node);
  }

  sortTree(roots);
  return roots;
}

function toTreeNode(
  alert: OfficialRegionAlert,
  hierarchy: OfficialAlertRegionHierarchy,
): OfficialAlertTreeNode {
  const pub = toPublicOfficialAlert(alert, []);
  return {
    id: pub.id,
    regionName: alert.regionName,
    alertType: pub.alertType,
    alertLevel: pub.alertLevel,
    color: pub.color,
    label: pub.label,
    active: pub.active,
    updatedAt: pub.updatedAt,
    version: pub.version,
    activeAlerts: pub.activeAlerts,
    paintTargetRegionNames: paintTargetRegionNames(alert, hierarchy),
    children: [],
  };
}

/**
 * Names of the painted regions. A code no seeded region answers to is
 * skipped: the public tree names regions and never carries provider codes.
 */
function paintTargetRegionNames(
  alert: OfficialRegionAlert,
  hierarchy: OfficialAlertRegionHierarchy,
): string[] {
  return alert.paintTargetCodes.flatMap((code) => {
    const name = hierarchy.nameOf(code);
    return name === undefined ? [] : [name];
  });
}

function sortTree(nodes: OfficialAlertTreeNode[]): void {
  nodes.sort((left, right) =>
    left.regionName.localeCompare(right.regionName, 'en'),
  );
  for (const node of nodes) {
    sortTree(node.children);
  }
}

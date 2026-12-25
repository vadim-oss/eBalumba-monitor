import type { z } from 'zod';
import { RegionType, ThreatType } from '../../../common/enums';
import type {
  StructureParser,
  StructureParserInput,
} from '../structure-parse.types';
import { HeaderItemListConfigSchema } from '../parser-config.schema';
import type { LocationMentionOccurrence } from '../../claims/location-mentions';
import type { MatchContext, TemplateMatch } from '../template-match';
import {
  firstSlot,
  sectionOf,
  splitItems,
  splitNonEmptyLines,
  stateIdOf,
  unmatchedResult,
  unconsumedOf,
  type TextSpan,
} from '../engine-helpers';
import type { ResolvedClaim } from '../../../ai/schemas/resolved-claim.schema';
import {
  completeTargetClaim,
  firstTemplateMatch,
  mappedThreatOf,
  parseEngineConfig,
  slotSummary,
  slotsOf,
  templateContextOf,
} from './engine-common';

type HeaderItemListConfig = z.output<typeof HeaderItemListConfigSchema>;

interface ItemOutcome {
  match: TemplateMatch | null;
  claim: ResolvedClaim | null;
  diagnostic: string | null;
}

interface ItemsOutcome {
  claims: ResolvedClaim[];
  itemMatches: TemplateMatch[];
  diagnostics: string[];
  allItemsOk: boolean;
}

function parseItem(
  text: string,
  item: TextSpan,
  index: number,
  config: HeaderItemListConfig,
  ctx: MatchContext,
  headerState: LocationMentionOccurrence | undefined,
): ItemOutcome {
  const match = firstTemplateMatch(text, item, config.itemTemplates, ctx);
  if (!match) {
    return { match: null, claim: null, diagnostic: 'item_unparsed' };
  }
  const target = firstSlot(match, 'TARGET')?.mention;
  const mapped = mappedThreatOf(match, config.defaultAction);
  if (
    !target?.resolvedHit ||
    !mapped ||
    mapped.threatType === ThreatType.UNKNOWN
  ) {
    return { match, claim: null, diagnostic: 'item_incomplete' };
  }
  if (
    config.targetMustBelongToHeaderState &&
    headerState &&
    stateIdOf(target) !== stateIdOf(headerState)
  ) {
    return { match, claim: null, diagnostic: 'target_outside_header_state' };
  }
  const claim = completeTargetClaim(target, mapped, {
    index,
    evidenceText: item.text,
    movementDirection: firstSlot(match, 'DIRECTION')?.direction ?? null,
    summary: 'header_item_list',
  });
  return { match, claim, diagnostic: null };
}

function parseItems(
  text: string,
  items: TextSpan[],
  config: HeaderItemListConfig,
  ctx: MatchContext,
  headerState: LocationMentionOccurrence | undefined,
): ItemsOutcome {
  const outcome: ItemsOutcome = {
    claims: [],
    itemMatches: [],
    diagnostics: ['matched_header_item_list', 'header_state_context'],
    allItemsOk: true,
  };
  for (const item of items) {
    const parsed = parseItem(
      text,
      item,
      outcome.claims.length,
      config,
      ctx,
      headerState,
    );
    if (parsed.match) {
      outcome.itemMatches.push(parsed.match);
    }
    if (parsed.diagnostic) {
      outcome.diagnostics.push(parsed.diagnostic);
    }
    if (parsed.claim) {
      outcome.claims.push(parsed.claim);
    } else {
      outcome.allItemsOk = false;
    }
  }
  return outcome;
}

function lacksRequiredHeaderState(
  config: HeaderItemListConfig,
  headerState: LocationMentionOccurrence | undefined,
): boolean {
  return (
    config.requireHeaderState &&
    headerState?.resolvedHit?.region.type !== RegionType.STATE
  );
}

export const headerItemListEngine: StructureParser = {
  key: 'header_item_list',
  version: '1',
  supportedOutputSchemaVersions: ['1'],
  parse(input: StructureParserInput) {
    const setup = parseEngineConfig(this, input, HeaderItemListConfigSchema);
    if (!setup.ok) {
      return setup.result;
    }
    const config = setup.config;
    const lines = splitNonEmptyLines(input.text);
    if (lines.length < 2) {
      return unmatchedResult('header_item_line_count');
    }
    const header = lines[0];
    const ctx = templateContextOf(input, config);
    const headerMatch = firstTemplateMatch(
      input.text,
      header,
      config.headerTemplates,
      ctx,
    );
    if (!headerMatch) {
      return unmatchedResult('header_template_miss');
    }
    const headerState = firstSlot(headerMatch, 'STATE_CONTEXT')?.mention;
    if (lacksRequiredHeaderState(config, headerState)) {
      return unmatchedResult('header_state_required');
    }
    const items = splitItems(lines.slice(1));
    if (items.length < 2) {
      return unmatchedResult('header_item_count');
    }
    const { claims, itemMatches, diagnostics, ...outcome } = parseItems(
      input.text,
      items,
      config,
      ctx,
      headerState,
    );
    const leftover = unconsumedOf(input.text, [headerMatch, ...itemMatches]);
    if (leftover.length > 0) {
      diagnostics.push('unconsumed_text');
    }
    const finalizable =
      outcome.allItemsOk &&
      claims.length === items.length &&
      leftover.length === 0;
    return {
      matched: true,
      deterministicFinalizable: finalizable,
      reason: finalizable
        ? 'header_item_list_complete'
        : diagnostics[diagnostics.length - 1],
      sections: [
        sectionOf('header', header),
        ...items.map((item) => sectionOf('item', item)),
      ],
      ...slotSummary(slotsOf([headerMatch, ...itemMatches])),
      movementDirection: null,
      contextOnlyHeaderLocation: true,
      unconsumedText: leftover.text,
      unconsumedTextLength: leftover.length,
      diagnostics,
      claims: finalizable ? claims : [],
    };
  },
};

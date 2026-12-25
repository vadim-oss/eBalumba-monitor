import type {
  StructureParser,
  StructureParserInput,
} from '../structure-parse.types';
import { HeaderBodyConfigSchema } from '../parser-config.schema';
import type { LocationMentionOccurrence } from '../../claims/location-mentions';
import {
  firstSlot,
  sectionOf,
  splitNonEmptyLines,
  stateIdOf,
  unmatchedResult,
  unconsumedOf,
} from '../engine-helpers';
import {
  completeTargetClaim,
  firstTemplateMatch,
  mappedThreatOf,
  parseEngineConfig,
  slotSummary,
  templateContextOf,
} from './engine-common';

/** The header names a state that does not contain the resolved target. */
function hasStateContextMismatch(
  target: LocationMentionOccurrence | undefined,
  stateContext: LocationMentionOccurrence | undefined,
): boolean {
  if (!stateContext || !target) {
    return false;
  }
  return (
    Boolean(stateIdOf(target)) && stateIdOf(stateContext) !== stateIdOf(target)
  );
}

export const headerBodyEngine: StructureParser = {
  key: 'header_body',
  version: '1',
  supportedOutputSchemaVersions: ['1'],
  parse(input: StructureParserInput) {
    const setup = parseEngineConfig(this, input, HeaderBodyConfigSchema);
    if (!setup.ok) {
      return setup.result;
    }
    const config = setup.config;
    const lines = splitNonEmptyLines(input.text);
    if (lines.length !== 2) {
      return unmatchedResult('header_body_line_count');
    }
    const [header, body] = lines;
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
    const bodyMatch = firstTemplateMatch(
      input.text,
      body,
      config.bodyTemplates,
      ctx,
    );
    if (!bodyMatch) {
      return unmatchedResult('body_template_miss');
    }
    const target = firstSlot(headerMatch, 'TARGET')?.mention;
    const stateContext = firstSlot(headerMatch, 'STATE_CONTEXT')?.mention;
    const leftover = unconsumedOf(input.text, [headerMatch, bodyMatch]);
    const stateMismatch = hasStateContextMismatch(target, stateContext);
    const diagnostics = ['matched_header_body'];
    if (stateContext && target) {
      diagnostics.push('header_state_context');
    }
    if (stateMismatch) {
      diagnostics.push('state_context_mismatch');
    }
    const claim =
      leftover.length === 0 && !stateMismatch
        ? completeTargetClaim(
            target,
            mappedThreatOf(bodyMatch, config.defaultAction),
            {
              index: 0,
              evidenceText: input.text,
              movementDirection: null,
              summary: 'header_body',
            },
          )
        : null;
    return {
      matched: true,
      deterministicFinalizable: Boolean(claim),
      reason: claim
        ? 'header_body_complete'
        : diagnostics[diagnostics.length - 1],
      sections: [sectionOf('header', header), sectionOf('body', body)],
      ...slotSummary([...headerMatch.slots, ...bodyMatch.slots]),
      movementDirection: null,
      contextOnlyHeaderLocation: Boolean(stateContext),
      unconsumedText: leftover.text,
      unconsumedTextLength: leftover.length,
      diagnostics,
      claims: claim ? [claim] : [],
    };
  },
};

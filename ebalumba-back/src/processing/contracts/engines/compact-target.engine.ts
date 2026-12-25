import type {
  StructureParser,
  StructureParserInput,
} from '../structure-parse.types';
import { CompactTargetConfigSchema } from '../parser-config.schema';
import {
  sectionOf,
  splitNonEmptyLines,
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

export const compactTargetEngine: StructureParser = {
  key: 'compact_target',
  version: '1',
  supportedOutputSchemaVersions: ['1'],
  parse(input: StructureParserInput) {
    const setup = parseEngineConfig(this, input, CompactTargetConfigSchema);
    if (!setup.ok) {
      return setup.result;
    }
    const config = setup.config;
    const lines = splitNonEmptyLines(input.text);
    if (lines.length !== 1) {
      return unmatchedResult('compact_line_count');
    }
    const line = lines[0];
    const match = firstTemplateMatch(
      input.text,
      line,
      config.templates,
      templateContextOf(input, config),
    );
    if (!match) {
      return unmatchedResult('compact_template_miss');
    }
    const targets = match.slots.filter((slot) => slot.placeholder === 'TARGET');
    const leftover = unconsumedOf(input.text, [match]);
    const diagnostics = ['matched_compact_target'];
    if (targets.length !== 1) {
      diagnostics.push('compact_target_count');
    }
    const claim =
      targets.length === 1 && leftover.length === 0
        ? completeTargetClaim(
            targets[0]?.mention,
            mappedThreatOf(match, config.defaultAction),
            {
              index: 0,
              evidenceText: input.text,
              movementDirection: null,
              summary: 'compact_target',
            },
          )
        : null;
    return {
      matched: true,
      deterministicFinalizable: Boolean(claim),
      reason: claim
        ? 'compact_target_complete'
        : diagnostics[diagnostics.length - 1],
      sections: [sectionOf('line', line)],
      ...slotSummary(match.slots),
      movementDirection: null,
      contextOnlyHeaderLocation: false,
      unconsumedText: leftover.text,
      unconsumedTextLength: leftover.length,
      diagnostics,
      claims: claim ? [claim] : [],
    };
  },
};

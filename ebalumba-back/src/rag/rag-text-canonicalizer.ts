import { Injectable } from '@nestjs/common';
import {
  contextEnvelope,
  sourceEmojiSignatureFromSegments,
  sourceEmojiTokensFromSegments,
} from './context-envelope';
import {
  embeddedEmojiScope,
  type SymbolMention,
} from '../processing/semantic/source-emoji';
import type { ResolvedClaim } from '../ai/schemas/resolved-claim.schema';
import { ClaimLocationSource } from '../common/enums';
import {
  assignPlaceholder,
  buildClaimSkeleton,
  type ClaimSkeletonItem,
  type LocationPlaceholderMapping,
} from './claim-skeleton';
import type { CanonicalLocationSpan } from './rag-location-spans';

export type { CanonicalLocationSpan } from './rag-location-spans';
export {
  locationSpansFromExtractionSnapshot,
  locationSpansFromReplyItem,
} from './rag-location-spans';
export interface CanonicalRagText {
  canonicalText: string;
  locationPlaceholders: LocationPlaceholderMapping;
  claimSkeleton: ClaimSkeletonItem[];
}

export interface ReplyCanonicalItem {
  rawMessageId: string;
  depth: number;
  canonicalText: string;
}

export interface CanonicalContext {
  currentCanonicalText: string;
  replyItems: ReplyCanonicalItem[];
  locationPlaceholders: LocationPlaceholderMapping;
  claimSkeleton: ClaimSkeletonItem[];
  contextRepresentation: string;
  emojiPresent: boolean;
  sourceEmojiTokens: string[];
  sourceEmojiSignature: string;
}

@Injectable()
export class RagTextCanonicalizer {
  canonicalize(input: {
    text: string;
    mentions: CanonicalLocationSpan[];
    claims?: ResolvedClaim[];
    provenance?: ClaimLocationSource;
    rawMessageId?: string | null;
    replyRawMessageId?: string | null;
    replyDepth?: number | null;
    mapping?: LocationPlaceholderMapping;
    sourceNamespace?: string | null;
    symbolMentions?: SymbolMention[];
  }): CanonicalRagText {
    const locationPlaceholders = input.mapping ?? {};
    const replacements = mentionReplacements(
      input.mentions,
      locationPlaceholders,
      {
        provenance: input.provenance ?? ClaimLocationSource.CURRENT,
        rawMessageId: input.rawMessageId ?? input.replyRawMessageId ?? null,
        replyRawMessageId: input.replyRawMessageId ?? null,
        replyDepth: input.replyDepth ?? null,
      },
    );
    return {
      canonicalText: applyReplacements(
        input.text,
        mergeSymbolReplacements(
          input.symbolMentions ??
            embeddedEmojiScope([input.text], input.sourceNamespace ?? null)
              .mentionsByText[0] ??
            [],
          replacements,
        ),
      ),
      locationPlaceholders,
      claimSkeleton: buildClaimSkeleton(
        input.claims ?? [],
        locationPlaceholders,
      ).claimSkeleton,
    };
  }

  canonicalizeContext(input: {
    currentText: string;
    currentMentions: CanonicalLocationSpan[];
    currentRawMessageId?: string | null;
    replies?: Array<{
      text: string;
      mentions: CanonicalLocationSpan[];
      rawMessageId: string;
      depth: number;
    }>;
    claims?: ResolvedClaim[];
    sourceNamespace?: string | null;
  }): CanonicalContext {
    const mapping: LocationPlaceholderMapping = {};
    const replies = [...(input.replies ?? [])].sort(
      (left, right) => left.depth - right.depth,
    );
    const scope = embeddedEmojiScope(
      [input.currentText, ...replies.map((item) => item.text)],
      input.sourceNamespace ?? null,
    );
    const current = this.canonicalize({
      text: input.currentText,
      mentions: input.currentMentions,
      provenance: ClaimLocationSource.CURRENT,
      rawMessageId: input.currentRawMessageId ?? null,
      mapping,
      sourceNamespace: input.sourceNamespace ?? null,
      symbolMentions: scope.mentionsByText[0] ?? [],
    });
    const replyItems = replies.map((item, index) => {
      const canonical = this.canonicalize({
        text: item.text,
        mentions: item.mentions,
        provenance: ClaimLocationSource.REPLY,
        rawMessageId: item.rawMessageId,
        replyRawMessageId: item.rawMessageId,
        replyDepth: item.depth,
        mapping,
        sourceNamespace: input.sourceNamespace ?? null,
        symbolMentions: scope.mentionsByText[index + 1] ?? [],
      });
      return {
        rawMessageId: item.rawMessageId,
        depth: item.depth,
        canonicalText: canonical.canonicalText,
      };
    });
    const envelope = contextEnvelope({
      current: current.canonicalText,
      replies: replyItems.map((item) => ({
        depth: item.depth,
        text: item.canonicalText,
      })),
    });
    return {
      currentCanonicalText: current.canonicalText,
      replyItems,
      locationPlaceholders: mapping,
      claimSkeleton: buildClaimSkeleton(input.claims ?? [], mapping)
        .claimSkeleton,
      contextRepresentation: envelope.representation,
      emojiPresent: scope.emojiPresent,
      sourceEmojiTokens: sourceEmojiTokensFromSegments(envelope.segments),
      sourceEmojiSignature: sourceEmojiSignatureFromSegments(envelope.segments),
    };
  }
}

function mentionReplacements(
  mentions: CanonicalLocationSpan[],
  mapping: LocationPlaceholderMapping,
  meta: {
    provenance: ClaimLocationSource;
    rawMessageId: string | null;
    replyRawMessageId: string | null;
    replyDepth: number | null;
  },
): Array<{ start: number; end: number; placeholder: string }> {
  const sorted = [...mentions]
    .filter((mention) => mention.end > mention.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const replacements: Array<{
    start: number;
    end: number;
    placeholder: string;
  }> = [];
  let cursor = 0;
  for (const mention of sorted) {
    if (mention.start < cursor) {
      continue;
    }
    // A resolved region may keep a multi-candidate group as history; it is
    // unresolved only without a region, when flagged, or outside its group.
    const unresolved =
      mention.unresolved ||
      !mention.regionId ||
      (mention.candidateGroup != null &&
        mention.candidateGroup.length > 0 &&
        !mention.candidateGroup.some(
          (candidate) => candidate.regionId === mention.regionId,
        ));
    // A resolved region without a proven geo chain cannot be placed in the
    // hierarchy: it is kept as unresolved (fail-closed), never guessed.
    const unplaceable = !unresolved && !mention.geo;
    const placeholder = assignPlaceholder(
      mapping,
      mention.regionId,
      {
        provenance: meta.provenance,
        mentionText: mention.text,
        start: mention.start,
        end: mention.end,
        rawMessageId: meta.rawMessageId,
        replyRawMessageId: meta.replyRawMessageId,
        replyDepth: meta.replyDepth,
        ...(unresolved || unplaceable
          ? {
              unresolved: true,
              candidateGroup: mention.candidateGroup,
            }
          : {}),
      },
      mention.geo ?? null,
    );
    replacements.push({
      start: mention.start,
      end: mention.end,
      placeholder,
    });
    cursor = mention.end;
  }
  return replacements;
}

function mergeSymbolReplacements(
  symbolMentions: SymbolMention[],
  locationReplacements: Array<{
    start: number;
    end: number;
    placeholder: string;
  }>,
): Array<{ start: number; end: number; placeholder: string }> {
  const symbols = symbolMentions.filter(
    (symbol) =>
      !locationReplacements.some(
        (location) =>
          symbol.start < location.end && location.start < symbol.end,
      ),
  );
  return [
    ...locationReplacements,
    ...symbols.map((symbol) => ({
      start: symbol.start,
      end: symbol.end,
      placeholder: symbol.token,
    })),
  ].sort((left, right) => left.start - right.start);
}

function applyReplacements(
  text: string,
  replacements: Array<{ start: number; end: number; placeholder: string }>,
): string {
  let output = '';
  let cursor = 0;
  for (const replacement of replacements) {
    output += text.slice(cursor, replacement.start);
    output += replacement.placeholder;
    cursor = replacement.end;
  }
  output += text.slice(cursor);
  return output;
}

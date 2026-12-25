const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export interface GraphemeSpan {
  grapheme: string;
  start: number;
  end: number;
}

export function graphemeSpans(text: string): GraphemeSpan[] {
  const spans: GraphemeSpan[] = [];
  for (const part of segmenter.segment(text)) {
    spans.push({
      grapheme: part.segment,
      start: part.index,
      end: part.index + part.segment.length,
    });
  }
  return spans;
}

export function firstGrapheme(text: string, index: number): string | null {
  if (index < 0 || index >= text.length) {
    return null;
  }
  const next = segmenter.segment(text.slice(index))[Symbol.iterator]().next();
  return next.done ? null : next.value.segment;
}

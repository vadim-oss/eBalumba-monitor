import { splitStrongTextSegments, splitTextSegments } from './text-segments';

const texts = (segments: Array<{ text: string }>) =>
  segments.map((segment) => segment.text);

describe('splitStrongTextSegments', () => {
  it('splits on a newline even when no extra whitespace follows', () => {
    expect(
      texts(
        splitStrongTextSegments(
          'storm through riverton\nflash flood warning lakeshire.',
        ),
      ),
    ).toEqual(['storm through riverton', 'flash flood warning lakeshire.']);
  });

  it('treats CRLF as one strong separator', () => {
    expect(
      texts(splitStrongTextSegments('storm through riverton\r\nflash flood.')),
    ).toEqual(['storm through riverton', 'flash flood.']);
  });

  it('still splits on sentence punctuation from the dictionary', () => {
    expect(
      texts(
        splitStrongTextSegments(
          'storm through riverton. flash flood lakeshire; hail in oakridge',
        ),
      ),
    ).toEqual([
      'storm through riverton.',
      'flash flood lakeshire;',
      'hail in oakridge',
    ]);
  });
});

describe('splitTextSegments', () => {
  const independent = (slice: string) => /hail|flood|storm/.test(slice);

  it('splits on soft splitter words when both clauses are independent', () => {
    expect(
      texts(
        splitTextSegments(
          'hail in riverton but flood in lakeshire',
          independent,
        ),
      ),
    ).toEqual(['hail in riverton', 'flood in lakeshire']);
  });

  it('keeps a dependent part attached to its clause', () => {
    expect(
      texts(splitTextSegments('hail in riverton and oakridge', independent)),
    ).toEqual(['hail in riverton and oakridge']);
  });
});

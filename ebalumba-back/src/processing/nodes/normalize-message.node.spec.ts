import { normalizeMessageText } from './normalize-message.node';

describe('normalizeMessageText', () => {
  it('collapses whitespace, lowercases and hashes the text', () => {
    const result = normalizeMessageText('  TORNADO   near Riverton!!! ');
    expect(result.normalizedText).toBe('tornado near riverton!!!');
    expect(result.textHash).toHaveLength(64);
  });

  it('strips URLs and keeps hashtags', () => {
    const result = normalizeMessageText(
      'Hail https://example.org/report #StormWatch',
    );
    expect(result.normalizedText).not.toContain('https://');
    expect(result.hashtags).toContain('#stormwatch');
  });

  it('applies NFKC so compatibility forms match their plain spelling', () => {
    expect(
      normalizeMessageText('ＦＬＯＯＤ at Lakeshire…').normalizedText,
    ).toBe('flood at lakeshire...');
  });

  it('keeps LF as a strong separator instead of collapsing it to a space', () => {
    const result = normalizeMessageText(
      'Storm through Riverton\nFlash flood warning Lakeshire.',
    );
    expect(result.normalizedText).toBe(
      'storm through riverton\nflash flood warning lakeshire.',
    );
  });

  it('unifies CRLF to a single LF strong separator', () => {
    const result = normalizeMessageText(
      'Storm through Riverton\r\nFlash flood warning.',
    );
    expect(result.normalizedText).toBe(
      'storm through riverton\nflash flood warning.',
    );
  });

  it('keeps a blank line instead of collapsing it to one newline', () => {
    expect(
      normalizeMessageText('Willowbank\n\nHail reported.').normalizedText,
    ).toBe('willowbank\n\nhail reported.');
    expect(
      normalizeMessageText('Willowbank\r\n\r\nHail reported.').normalizedText,
    ).toBe('willowbank\n\nhail reported.');
  });
});

import { messageHasReplyReference } from './reply-context-reference';

describe('messageHasReplyReference', () => {
  it.each([
    'same place, now hail',
    'Another one over the same spot',
    'storm changed course',
    'Update: wind is stronger',
    'update : gusts weaker',
    'one more cell near the harbour',
    'now heading for Oakridge',
  ])('detects reply phrasing in %s', (text) => {
    expect(messageHasReplyReference(text)).toBe(true);
  });

  it.each([
    'tornado spotted near Riverton heading toward Lakeshire Harbour',
    'Flash flood in Willowbank',
    'updated forecast for Highmoor',
    'someplace near the lakes',
  ])('does not treat a self-contained message as referential: %s', (text) => {
    expect(messageHasReplyReference(text)).toBe(false);
  });
});

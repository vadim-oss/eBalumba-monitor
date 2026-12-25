import { isSignatureOnlyEdit, stripSignatures } from './channel-signature';

const WATCH = ['🌩 Northfield Watch'];
const SPOTTERS = ['🌪 Lakeshire Spotters | Backup\nSupport us | Contact.'];

describe('channel signatures', () => {
  it('treats an appended signature as a signature-only edit', () => {
    expect(
      isSignatureOnlyEdit(
        'Heading to Riverton.',
        'Heading to Riverton.\n\n🌩 Northfield Watch',
        WATCH,
      ),
    ).toBe(true);
    expect(
      isSignatureOnlyEdit(
        'Willowbank. Hail circling over the lake',
        'Willowbank. Hail circling over the lake\n\n🌪 Lakeshire Spotters | Backup\nSupport us | Contact.',
        SPOTTERS,
      ),
    ).toBe(true);
  });

  it('reprocesses when the message text itself changes', () => {
    expect(
      isSignatureOnlyEdit(
        'Heading to Riverton.',
        'Heading to Coldwater.\n\n🌩 Northfield Watch',
        WATCH,
      ),
    ).toBe(false);
    expect(
      isSignatureOnlyEdit(
        'Tornado near Riverton\n\n🌩 Northfield Watch',
        'Tornado near Riverton\n\nAll clear\n\n🌩 Northfield Watch',
        WATCH,
      ),
    ).toBe(false);
  });

  it('finds a signature on the last line without a blank line before it', () => {
    expect(
      isSignatureOnlyEdit(
        'Flood warning for Bayside',
        'Flood warning for Bayside\n➡Subscribe',
        ['➡Subscribe'],
      ),
    ).toBe(true);
  });

  it('ignores the emoji variation selector and line-end spaces', () => {
    expect(
      stripSignatures('Storm over Highcrag \r\n\r\n⚡Highmoor Radar⚡', [
        '⚡️Highmoor Radar⚡️',
      ]),
    ).toBe('Storm over Highcrag');
  });

  it('does not cut a signature in the middle of a line', () => {
    expect(
      stripSignatures('Write to @northfieldwatch', ['@northfieldwatch']),
    ).toBe('Write to @northfieldwatch');
  });

  it('keeps every edit of a channel without signatures', () => {
    expect(
      isSignatureOnlyEdit(
        'Heading to Riverton.',
        'Heading to Riverton.\n\n🌩 Northfield Watch',
        [],
      ),
    ).toBe(false);
  });

  it('does not call an unchanged text an edit', () => {
    expect(
      isSignatureOnlyEdit(
        'Heading to Riverton.',
        'Heading to Riverton.  ',
        WATCH,
      ),
    ).toBe(false);
  });
});

import bigInt from 'big-integer';
import {
  canonicalTelegramChannelId,
  firstCanonicalChannelId,
  isRuntimeUuid,
} from './telegram-channel-id';

describe('canonicalTelegramChannelId', () => {
  it('accepts a number, a bigint, a big-integer and a numeric string', () => {
    expect(canonicalTelegramChannelId(1000000001)).toBe('1000000001');
    expect(canonicalTelegramChannelId(1000000001n)).toBe('1000000001');
    expect(canonicalTelegramChannelId(bigInt('1000000001'))).toBe('1000000001');
    expect(canonicalTelegramChannelId(' 1000000001 ')).toBe('1000000001');
  });

  it('strips the -100 channel marker', () => {
    expect(canonicalTelegramChannelId(-1001000000001)).toBe('1000000001');
    expect(canonicalTelegramChannelId('-1001000000001')).toBe('1000000001');
    expect(canonicalTelegramChannelId(bigInt('-1001000000001'))).toBe(
      '1000000001',
    );
  });

  it('rejects other negative ids and a bare marker', () => {
    expect(canonicalTelegramChannelId(-42)).toBeNull();
    expect(canonicalTelegramChannelId('-100')).toBeNull();
  });

  it('truncates a fractional number', () => {
    expect(canonicalTelegramChannelId(42.9)).toBe('42');
    expect(canonicalTelegramChannelId(Number.NaN)).toBeNull();
  });

  it('reads the telegram:channel prefix with or without a trailing segment', () => {
    expect(canonicalTelegramChannelId('telegram:channel:1000000001')).toBe(
      '1000000001',
    );
    expect(
      canonicalTelegramChannelId('TELEGRAM:CHANNEL:-1001000000001:7'),
    ).toBe('1000000001');
    expect(canonicalTelegramChannelId('telegram:channel:abc')).toBeNull();
  });

  it('never treats a runtime UUID or an empty string as a channel id', () => {
    expect(
      canonicalTelegramChannelId('7d3c2f4e-1b0a-4c8e-9f6d-2a5b8c1e3f70'),
    ).toBeNull();
    expect(canonicalTelegramChannelId('')).toBeNull();
    expect(canonicalTelegramChannelId('   ')).toBeNull();
  });

  it('reads a peer object through channelId and ignores other objects', () => {
    expect(canonicalTelegramChannelId({ channelId: 1000000001 })).toBe(
      '1000000001',
    );
    expect(canonicalTelegramChannelId({ channelId: bigInt('99') })).toBe('99');
    expect(canonicalTelegramChannelId({ userId: 7 })).toBeNull();
    expect(canonicalTelegramChannelId([1000000001])).toBeNull();
    expect(canonicalTelegramChannelId(null)).toBeNull();
    expect(canonicalTelegramChannelId(undefined)).toBeNull();
    expect(canonicalTelegramChannelId(true)).toBeNull();
  });
});

describe('firstCanonicalChannelId', () => {
  it('returns the first value that is a channel id', () => {
    expect(firstCanonicalChannelId(undefined, 'x', { channelId: 5 }, 6)).toBe(
      '5',
    );
    expect(firstCanonicalChannelId()).toBeNull();
  });
});

describe('isRuntimeUuid', () => {
  it('matches canonical UUIDs only', () => {
    expect(isRuntimeUuid('7d3c2f4e-1b0a-4c8e-9f6d-2a5b8c1e3f70')).toBe(true);
    expect(isRuntimeUuid(' 7D3C2F4E-1B0A-4C8E-9F6D-2A5B8C1E3F70 ')).toBe(true);
    expect(isRuntimeUuid('7d3c2f4e1b0a4c8e9f6d2a5b8c1e3f70')).toBe(false);
    expect(isRuntimeUuid('1000000001')).toBe(false);
  });
});

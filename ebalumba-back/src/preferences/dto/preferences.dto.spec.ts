import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SignalKind, ThreatType } from '../../common/enums';
import { UpdatePreferencesDto } from './preferences.dto';

const INSTALLATION = '8a3c5e71-1d9b-4c2f-a6e8-3b7d0f4c2e95';

function threat(threatType: ThreatType) {
  return {
    threatType,
    displayEnabled: true,
    soundEnabled: true,
    textToSpeech: false,
  };
}

describe('UpdatePreferencesDto', () => {
  it('rejects a list that names the same hazard type twice', async () => {
    const errors = await validate(
      plainToInstance(UpdatePreferencesDto, {
        installationId: INSTALLATION,
        threatTypes: [threat(ThreatType.FLOOD), threat(ThreatType.FLOOD)],
      }),
    );

    expect(errors.map((error) => error.property)).toEqual(['threatTypes']);
    expect(errors[0].constraints).toHaveProperty('arrayUnique');
  });

  it('rejects a signal kind other than INFO', async () => {
    const errors = await validate(
      plainToInstance(UpdatePreferencesDto, {
        installationId: INSTALLATION,
        signalKinds: [
          {
            signalKind: SignalKind.THREAT,
            displayEnabled: true,
            textToSpeech: false,
          },
        ],
      }),
    );

    expect(errors.map((error) => error.property)).toEqual(['signalKinds']);
  });

  it('accepts an INFO signal kind', async () => {
    const errors = await validate(
      plainToInstance(UpdatePreferencesDto, {
        installationId: INSTALLATION,
        signalKinds: [
          {
            signalKind: SignalKind.INFO,
            displayEnabled: true,
            textToSpeech: true,
          },
        ],
      }),
    );

    expect(errors).toEqual([]);
  });

  it('accepts one entry per hazard type', async () => {
    const errors = await validate(
      plainToInstance(UpdatePreferencesDto, {
        installationId: INSTALLATION,
        threatTypes: [threat(ThreatType.FLOOD), threat(ThreatType.WILDFIRE)],
      }),
    );

    expect(errors).toEqual([]);
  });
});

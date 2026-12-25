import { NotFoundException } from '@nestjs/common';
import { OfficialAlertLevel, SignalKind, ThreatType } from '../common/enums';
import { Installation } from '../installation/entities/installation.entity';
import { UserThreatPreference } from './entities/user-threat-preference.entity';
import { PreferencesService } from './preferences.service';

const INSTALLATION = '8a3c5e71-1d9b-4c2f-a6e8-3b7d0f4c2e95';

function serviceWith(installation: { id: string } | null) {
  const findOne = jest.fn().mockResolvedValue(installation);
  const repository = {
    findOne,
    find: jest.fn().mockResolvedValue([]),
    delete: jest.fn().mockResolvedValue(undefined),
    save: jest.fn().mockResolvedValue([]),
    create: jest.fn((row: object) => row),
    existsBy: jest.fn().mockResolvedValue(installation !== null),
  };
  const manager = { getRepository: jest.fn(() => repository) };
  const dataSource = {
    getRepository: jest.fn(() => repository),
    transaction: jest.fn(
      (work: (entityManager: typeof manager) => Promise<void>) => work(manager),
    ),
  };
  const service = new PreferencesService(
    repository as never,
    repository as never,
    repository as never,
    dataSource as never,
  );
  return { service, findOne, repository, manager };
}

describe('PreferencesService get', () => {
  it('answers 404 for an unknown installation', async () => {
    const { service } = serviceWith(null);

    await expect(service.get(INSTALLATION)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('fills missing rows with defaults in the response without writing', async () => {
    const { service, repository } = serviceWith({ id: INSTALLATION });
    repository.find.mockResolvedValue([
      {
        installationId: INSTALLATION,
        threatType: ThreatType.STORM_WIND,
        displayEnabled: false,
        soundEnabled: false,
        textToSpeech: false,
        alertLevel: OfficialAlertLevel.RED,
        signalKind: SignalKind.INFO,
      },
    ]);

    const payload = await service.get(INSTALLATION);

    expect(payload.threatTypes.map((item) => item.threatType)).toEqual(
      Object.values(ThreatType),
    );
    expect(
      payload.threatTypes.find(
        (item) => item.threatType === ThreatType.STORM_WIND,
      ),
    ).toEqual({
      threatType: ThreatType.STORM_WIND,
      displayEnabled: false,
      soundEnabled: false,
      textToSpeech: false,
    });
    expect(
      payload.threatTypes.find(
        (item) => item.threatType === ThreatType.STORM_LIGHTNING,
      ),
    ).toEqual({
      threatType: ThreatType.STORM_LIGHTNING,
      displayEnabled: true,
      soundEnabled: false,
      textToSpeech: false,
    });
    expect(repository.save).not.toHaveBeenCalled();
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('returns every default for an installation without stored rows', async () => {
    const { service } = serviceWith({ id: INSTALLATION });

    const payload = await service.get(INSTALLATION);

    expect(payload.officialAlertLevels).toEqual([
      {
        alertLevel: OfficialAlertLevel.RED,
        soundEnabled: true,
        textToSpeech: true,
      },
      {
        alertLevel: OfficialAlertLevel.YELLOW,
        soundEnabled: false,
        textToSpeech: false,
      },
    ]);
    expect(
      payload.threatTypes.find(
        (item) => item.threatType === ThreatType.STORM_HAIL,
      ),
    ).toEqual({
      threatType: ThreatType.STORM_HAIL,
      displayEnabled: true,
      soundEnabled: true,
      textToSpeech: true,
    });
    expect(payload.signalKinds).toEqual([
      {
        signalKind: SignalKind.INFO,
        displayEnabled: true,
        textToSpeech: false,
      },
    ]);
  });
});

describe('PreferencesService replace', () => {
  it('answers 404 for an unknown installation and writes nothing', async () => {
    const { service, repository } = serviceWith(null);

    await expect(
      service.replace(INSTALLATION, { threatTypes: [] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.delete).not.toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('locks the installation row before replacing its preferences', async () => {
    const { service, findOne, repository } = serviceWith({ id: 'inst-1' });

    await service.replace('inst-1', { signalKinds: [] });

    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'inst-1' },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(repository.delete).toHaveBeenCalledTimes(1);
  });

  it('rewrites only the given group and leaves absent groups untouched', async () => {
    const { service, repository, manager } = serviceWith({ id: 'inst-1' });
    const flood = {
      threatType: ThreatType.FLOOD,
      displayEnabled: false,
      soundEnabled: false,
      textToSpeech: false,
    };

    await service.replace('inst-1', { threatTypes: [flood] });

    const touched = manager.getRepository.mock.calls.map(
      (call: unknown[]) => call[0],
    );
    expect(touched).toEqual([Installation, UserThreatPreference]);
    expect(repository.delete).toHaveBeenCalledTimes(1);
    expect(repository.delete).toHaveBeenCalledWith({
      installationId: 'inst-1',
    });
    expect(repository.save).toHaveBeenCalledWith([
      { ...flood, installationId: 'inst-1' },
    ]);
  });
});

describe('PreferencesService seedDefaults', () => {
  it('writes one default row per hazard type, alert level and signal kind through the given manager', async () => {
    const { service, repository, manager } = serviceWith({ id: INSTALLATION });

    await service.seedDefaults(manager as never, INSTALLATION);

    const saved = repository.save.mock.calls.map(
      ([rows]: [object[]]) => rows.length,
    );
    expect(saved).toEqual([Object.values(ThreatType).length, 2, 1]);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        installationId: INSTALLATION,
        threatType: ThreatType.STORM_TORNADO,
        textToSpeech: true,
      }),
    );
  });
});

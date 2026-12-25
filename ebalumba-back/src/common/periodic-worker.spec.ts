import { PeriodicWorker } from './periodic-worker';

function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

describe('PeriodicWorker', () => {
  it('does not overlap a timer run with the pass in flight', async () => {
    const first = gate();
    const pass = jest.fn(() => first.opened);
    const worker = new PeriodicWorker(pass);

    const running = worker.run();
    await worker.run();
    first.open();
    await running;

    expect(pass).toHaveBeenCalledTimes(1);
  });

  it('runs one follow-up pass for requests made while a pass runs', async () => {
    const first = gate();
    const pass = jest
      .fn<Promise<void>, []>()
      .mockImplementationOnce(() => first.opened)
      .mockResolvedValue(undefined);
    const worker = new PeriodicWorker(pass);

    const running = worker.run();
    const requests = [worker.request(), worker.request()];
    expect(pass).toHaveBeenCalledTimes(1);
    first.open();
    await Promise.all([running, ...requests]);

    expect(pass).toHaveBeenCalledTimes(2);
  });

  it('gives a request made as the last pass finishes its own pass', async () => {
    const first = gate();
    const pass = jest
      .fn<Promise<void>, []>()
      .mockImplementationOnce(() => first.opened)
      .mockResolvedValue(undefined);
    const worker = new PeriodicWorker(pass);

    const running = worker.run();
    // Runs after the first pass resolved, once the loop has checked for a
    // follow-up but before the caller of `run` sees it finish.
    const late = first.opened.then(() => worker.request());
    first.open();
    await Promise.all([running, late]);

    expect(pass).toHaveBeenCalledTimes(2);
  });

  it('recovers after a pass that throws synchronously', async () => {
    const pass = jest
      .fn<Promise<void>, []>()
      .mockImplementationOnce(() => {
        throw new Error('boom');
      })
      .mockResolvedValue(undefined);
    const worker = new PeriodicWorker(pass);

    await expect(worker.run()).rejects.toThrow('boom');
    await worker.request();

    expect(pass).toHaveBeenCalledTimes(2);
  });

  it('starts a pass at once for a request while idle', async () => {
    const pass = jest.fn(async () => undefined);
    const worker = new PeriodicWorker(pass);

    await worker.request();

    expect(pass).toHaveBeenCalledTimes(1);
  });

  it('ignores requests after stop', async () => {
    const pass = jest.fn(async () => undefined);
    const worker = new PeriodicWorker(pass);
    worker.stop();

    await worker.request();
    await worker.run();

    expect(pass).not.toHaveBeenCalled();
  });
});

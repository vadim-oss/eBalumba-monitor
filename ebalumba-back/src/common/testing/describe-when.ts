/**
 * `describe` for an opt-in suite that needs something a plain `npm test`
 * must not touch: a provider API key, a PostgreSQL instance, a model
 * download. With the gate open the suite runs as written. With it closed the
 * suite still shows up in the report, as a single `it.skip` whose title is
 * `skipReason`, which names the variables that open the gate, so every skip
 * explains itself and nothing is skipped silently.
 */
export function describeWhen(
  enabled: boolean,
  skipReason: string,
): (title: string, body: () => void) => void {
  return (title, body) => {
    if (enabled) {
      describe(title, body);
      return;
    }
    describe(title, () => {
      it.skip(skipReason, () => undefined);
    });
  };
}

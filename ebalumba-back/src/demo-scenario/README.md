# demo-scenario

The scripted end-to-end scenario behind `npm run demo:scenario` and
`test/demo-scenario.e2e-spec.ts`: an ordered list of steps (`scenario-steps.ts`,
`steps/*.steps.ts`) that post messages to a running backend through its public
HTTP API, follow the SSE stream and check what a client would see (events,
run insights, official alerts). It is not a Nest module and the application
never imports it; only the CLI command and the e2e spec do. Steps run strictly
in order because event grouping depends on it.

/**
 * Seed data, demo data and test accounts (with the shared test passwords) are only ever created
 * when NODE_ENV is development or test (decided 28 Dec 2026). Reads process.env directly so it
 * works in scripts and test helpers before the full config is loaded; unset counts as development,
 * like the API's own default.
 */
export function assertDevOrTest(what: string, nodeEnv = process.env.NODE_ENV ?? 'development') {
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
    throw new Error(
      `Refusing to create ${what}: NODE_ENV is "${nodeEnv}". Test and demo data are only for development and test.`,
    );
  }
}

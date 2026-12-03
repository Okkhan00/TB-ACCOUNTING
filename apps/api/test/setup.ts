import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { beforeAll } from "vitest";

beforeAll(async () => {
  // @ts-expect-error injected by vitest.config
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  // @ts-expect-error second database used by the restore test
  await applyD1Migrations(env.RESTORE_DB, env.TEST_MIGRATIONS);
});

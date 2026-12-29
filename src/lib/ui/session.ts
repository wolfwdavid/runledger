import { parsePolicy } from '#lib/core/policy.ts';
import { RUNS } from '#lib/core/runs.ts';
import { createService } from '#lib/core/service.ts';
import { DEFAULT_POLICY_DATA } from '#lib/data/policy.ts';

const parsed = parsePolicy(DEFAULT_POLICY_DATA);

// A module is evaluated once per page load, so the stages and the log are shared by the pages
// until a reload. Promotion always uses the default policy; with no valid policy there is no
// service, and the registry page shows the policy's error instead.
export const service = parsed.ok ? createService(RUNS, parsed.policy) : undefined;

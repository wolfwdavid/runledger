import { generate } from './generator.ts';
import type { Run } from './schemas.ts';

// The run list. Which runs carry a planted fault is dropped here.
export const RUNS: Run[] = generate().runs;

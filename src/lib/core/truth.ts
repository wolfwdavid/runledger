import { generate, type Truth } from './generator.ts';

// Which candidate carries which planted fault. Only the report code and tests may import this.
export const TRUTH: Truth = generate().truth;

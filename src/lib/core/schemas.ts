import { z } from 'zod';

export const STAGES = ['candidate', 'staging', 'production', 'archived'] as const;

const count = z.int().nonnegative();

export const SliceResultSchema = z.strictObject({
	slice: z.string().min(1),
	samples: count,
	repeatsBp: z.array(z.int()),
	accuracyBp: z.int()
});

// Strict: a run carries nothing but what is listed here.
export const RunSchema = z.strictObject({
	id: z.string(),
	stage: z.enum(STAGES),
	parentId: z.string().nullable(),
	config: z.strictObject({
		learningRateE6: count,
		batchSize: count,
		layers: count,
		trainSeed: count
	}),
	evalSetVersion: z.int().positive(),
	slices: z.array(SliceResultSchema),
	overallBp: z.int(),
	latency: z.strictObject({ p50Ms: count, p95Ms: count }),
	curve: z.array(z.strictObject({ step: z.int(), accuracyBp: z.int(), lossMilli: z.int() }))
});

export const PolicySchema = z.strictObject({
	minOverallBp: z.int().min(0).max(10000),
	sliceBandMultipleTenths: z.int().min(1).max(100),
	p95BudgetMs: z.int().min(1),
	minSamplesPerSlice: z.int().min(1),
	requiredEvalSetVersion: z.int().min(1)
});

export const CHECK_KINDS = ['overall', 'slice', 'latency', 'samples', 'evalSet'] as const;

// band is set on slice rows only; slice on slice and samples rows; reason on rows that could not
// be computed, whose numbers are all null.
export type Check = {
	kind: (typeof CHECK_KINDS)[number];
	slice: string | null;
	measured: number | null;
	threshold: number | null;
	band: number | null;
	outcome: 'pass' | 'fail' | 'not_computable';
	reason: string | null;
};
export type Decision = { outcome: 'pass' | 'block'; checks: Check[] };

export type SliceResult =z.infer<typeof SliceResultSchema>;
export type Run = z.infer<typeof RunSchema>;
export type Policy = z.infer<typeof PolicySchema>;

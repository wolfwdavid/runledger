// The default promotion policy. Fixed before any gate decision was computed; not tuned afterwards.
export const DEFAULT_POLICY_DATA = {
	minOverallBp: 9040,
	sliceBandMultipleTenths: 20,
	p95BudgetMs: 150,
	minSamplesPerSlice: 400,
	requiredEvalSetVersion: 3
};

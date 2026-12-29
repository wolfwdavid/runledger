import { PolicySchema, type Policy } from './schemas.ts';

// A policy is data and may be malformed: the answer names the faulty field and never throws.
export function parsePolicy(
	input: unknown
): { ok: true; policy: Policy } | { ok: false; message: string } {
	const result = PolicySchema.safeParse(input);
	if (result.success) return { ok: true, policy: result.data };
	const issue = result.error.issues[0];
	const field = issue.path.join('.') || 'policy';
	return { ok: false, message: `Invalid policy at ${field}: ${issue.message}` };
}

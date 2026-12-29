import { noiseBandBp } from './gate.ts';
import type { Run } from './schemas.ts';

// Two runs side by side: configuration, curves and slices. A slice's change is judged against one
// noise band, not the policy's multiple: this is a comparison, not the gate.
export function compare(a: Run, b: Run) {
	const settings: [string, number | string | null, number | string | null][] = [
		['learningRateE6', a.config.learningRateE6, b.config.learningRateE6],
		['batchSize', a.config.batchSize, b.config.batchSize],
		['layers', a.config.layers, b.config.layers],
		['trainSeed', a.config.trainSeed, b.config.trainSeed],
		['evalSetVersion', a.evalSetVersion, b.evalSetVersion],
		['parentId', a.parentId, b.parentId]
	];

	return {
		config: settings.map(([field, left, right]) => ({
			field,
			a: left,
			b: right,
			differs: left !== right
		})),
		curve: a.curve.map((point) => {
			const other = b.curve.find((candidate) => candidate.step === point.step);
			return {
				step: point.step,
				aAccuracyBp: point.accuracyBp,
				aLossMilli: point.lossMilli,
				bAccuracyBp: other ? other.accuracyBp : null,
				bLossMilli: other ? other.lossMilli : null
			};
		}),
		slices: a.slices.map((own) => {
			const other = b.slices.find((candidate) => candidate.slice === own.slice);
			const changeBp = other ? own.accuracyBp - other.accuracyBp : null;
			const band = other ? noiseBandBp(own.repeatsBp, other.repeatsBp) : null;
			return {
				slice: own.slice,
				aBp: own.accuracyBp,
				bBp: other ? other.accuracyBp : null,
				changeBp,
				band,
				// Beyond only when strictly larger than the band, in either direction.
				beyond: changeBp === null || band === null ? null : Math.abs(changeBp) > band
			};
		})
	};
}

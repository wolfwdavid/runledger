import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

// Lints a short probe as if it were the named file, with the project's own config.
const eslint = new ESLint({ cwd: fileURLToPath(new URL('../../../', import.meta.url)) });

async function banned(source: string, filePath: string, ruleId: string): Promise<boolean> {
	const [result] = await eslint.lintText(source + '\n', { filePath });
	return result.messages.some((message) => message.ruleId === ruleId && message.severity === 2);
}

const importOf = (specifier: string) => `import { x } from '${specifier}';`;
const inPage = (source: string) => `<script lang="ts">\n\t${source}\n</script>`;
const probe = { timeout: 30000 };

const GATE = 'src/lib/core/gate.ts';
const RUNS = 'src/lib/core/runs.ts';
const POLICY = 'src/lib/core/policy.ts';
const GENERATOR = 'src/lib/core/generator.ts';
const PAGE = 'src/routes/+page.svelte';
const IMPORTS = 'no-restricted-imports';
const SYNTAX = 'no-restricted-syntax';

describe('the gate sees only what it is passed', () => {
	for (const specifier of ['./truth.ts', './generator.ts', './runs.ts']) {
		it(`the gate may not import ${specifier}`, probe, async () => {
			expect(await banned(importOf(specifier), GATE, IMPORTS)).toBe(true);
		});
	}

	it('the gate may import the schemas', probe, async () => {
		expect(await banned(importOf('./schemas.ts'), GATE, IMPORTS)).toBe(false);
	});
});

describe('only the generator, truth.ts and tests read the truth record', () => {
	for (const filePath of [RUNS, 'src/lib/core/schemas.ts', POLICY]) {
		it(`${filePath} may not import ./truth.ts`, probe, async () => {
			expect(await banned(importOf('./truth.ts'), filePath, IMPORTS)).toBe(true);
		});
	}

	it('the run list may import the generator', probe, async () => {
		expect(await banned(importOf('./generator.ts'), RUNS, IMPORTS)).toBe(false);
	});

	for (const source of [
		'const truth = 1;',
		'const x = generate().truth;',
		"import type { FaultKind } from './generator.ts';"
	]) {
		for (const filePath of [GATE, RUNS, POLICY]) {
			it(`${filePath} may not hold: ${source}`, probe, async () => {
				expect(await banned(source, filePath, SYNTAX)).toBe(true);
			});
		}
		for (const filePath of ['src/lib/core/truth.ts', 'src/lib/core/generator.test.ts']) {
			it(`${filePath} may hold: ${source}`, probe, async () => {
				expect(await banned(source, filePath, SYNTAX)).toBe(false);
			});
		}
	}
});

describe('pages, UI, data and browser tests never learn which runs are faulty', () => {
	const OUTSIDE: [string, (source: string) => string, string][] = [
		[PAGE, inPage, '#lib/core/'],
		['src/lib/ui/probe.ts', (source) => source, '#lib/core/'],
		['src/lib/data/policy.ts', (source) => source, '#lib/core/'],
		['e2e/app.spec.ts', (source) => source, '../src/lib/core/']
	];
	for (const [filePath, wrap, core] of OUTSIDE) {
		for (const name of ['truth.ts', 'generator.ts']) {
			it(`${filePath} may not import ${core}${name}`, probe, async () => {
				expect(await banned(wrap(importOf(core + name)), filePath, IMPORTS)).toBe(true);
			});
		}
		it(`${filePath} may not hold: const truth = 1;`, probe, async () => {
			expect(await banned(wrap('const truth = 1;'), filePath, SYNTAX)).toBe(true);
		});
	}

	for (const name of ['runs.ts', 'gate.ts']) {
		it(`the page may import #lib/core/${name}`, probe, async () => {
			expect(await banned(inPage(importOf('#lib/core/' + name)), PAGE, IMPORTS)).toBe(false);
		});
	}
});

// Adding a rule for one file replaces the options of the same rule set earlier.
// These show the earlier bans are still in force where rules were added.
describe('the earlier bans still hold', () => {
	const CORE_ONLY: [string, string][] = [
		['Math.random();', 'no-restricted-properties'],
		['Date.now();', 'no-restricted-properties'],
		['new Date();', SYNTAX],
		['const y = 2 ** 3;', SYNTAX],
		['(1).toLocaleString();', SYNTAX],
		["import { x } from 'svelte';", IMPORTS],
		["import { x } from '../ui/format.ts';", IMPORTS]
	];
	const EVERYWHERE: [string, string][] = [
		["eval('1');", 'no-eval'],
		["new Function('return 1');", 'no-new-func'],
		["localStorage.getItem('a');", 'no-restricted-globals'],
		["sessionStorage.getItem('a');", 'no-restricted-globals'],
		["console.log('a');", 'no-console']
	];

	for (const filePath of [GATE, RUNS, GENERATOR]) {
		for (const [source, ruleId] of [...CORE_ONLY, ...EVERYWHERE]) {
			it(`${filePath}: ${source}`, probe, async () => {
				expect(await banned(source, filePath, ruleId)).toBe(true);
			});
		}
	}

	for (const [source, ruleId] of EVERYWHERE) {
		it(`${PAGE}: ${source}`, probe, async () => {
			expect(await banned(inPage(source), PAGE, ruleId)).toBe(true);
		});
	}
});

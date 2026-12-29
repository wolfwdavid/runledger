import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// A later config object replaces an earlier one's options for the same rule, so the core
// selectors and import group are named here and repeated where a file gets more of them.
const CORE_SYNTAX = [
	{
		selector: "NewExpression[callee.name='Date'][arguments.length=0]",
		message: 'Core has no clock: pass the date in.'
	},
	{
		selector: "BinaryExpression[operator='**']",
		message: 'The ** operator is engine-approximated; multiply instead.'
	},
	{
		selector: 'CallExpression[callee.property.name=/^toLocale/]',
		message: 'Locale functions differ between machines.'
	}
];

const CORE_IMPORTS = {
	group: ['svelte', 'svelte/*', '$app/*', '**/ui/**'],
	message: 'Core is framework-free.'
};

const TRUTH_IMPORTS = {
	group: ['**/truth.ts'],
	message: 'Only the generator, truth.ts, the report code and tests read the truth record.'
};

const GENERATOR_IMPORTS = {
	group: ['**/generator.ts'],
	message: 'Pages read the run list, not the generator.'
};

const REPORT_IMPORTS = {
	group: ['**/report.ts'],
	message: 'Only the report page reads the gate report.'
};

const TRUTH_NAME = {
	selector: 'Identifier[name=/^(truth|Truth|TRUTH|FaultKind|FAULT_KINDS)$/]',
	message: 'Only the generator, truth.ts, the report code and tests name the truth record.'
};

export default tseslint.config(
	{
		ignores: [
			'build/',
			'.svelte-kit/',
			'node_modules/',
			'test-results/',
			'playwright-report/',
			'.planning/'
		]
	},
	js.configs.recommended,
	tseslint.configs.recommended,
	svelte.configs['flat/recommended'],
	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node }
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: {
			parserOptions: { parser: tseslint.parser }
		}
	},
	{
		rules: {
			'no-eval': 'error',
			'no-new-func': 'error'
		}
	},
	{
		// Core must give the same result on every engine and every run.
		files: ['src/lib/core/**/*.ts'],
		rules: {
			'no-restricted-properties': [
				'error',
				{ object: 'Math', property: 'random' },
				{ object: 'Math', property: 'log' },
				{ object: 'Math', property: 'log2' },
				{ object: 'Math', property: 'log10' },
				{ object: 'Math', property: 'exp' },
				{ object: 'Math', property: 'pow' },
				{ object: 'Date', property: 'now' }
			],
			'no-restricted-syntax': ['error', ...CORE_SYNTAX]
		}
	},
	{
		files: ['src/**/*.ts', 'src/**/*.svelte', 'src/**/*.svelte.ts'],
		rules: {
			'no-console': 'error',
			'no-restricted-globals': [
				'error',
				{ name: 'localStorage', message: 'State is held in memory only.' },
				{ name: 'sessionStorage', message: 'State is held in memory only.' }
			]
		}
	},
	{
		// Core is plain TypeScript: no framework and no UI code.
		files: ['src/lib/core/**/*.ts'],
		rules: {
			'no-restricted-imports': ['error', { patterns: [CORE_IMPORTS] }]
		}
	},
	{
		// Nothing in core but the generator, truth.ts, the report code and tests may read or name the
		// truth record, and nothing else in core reads the report.
		files: ['src/lib/core/**/*.ts'],
		ignores: [
			'src/lib/core/generator.ts',
			'src/lib/core/truth.ts',
			'src/lib/core/report.ts',
			'src/lib/core/**/*.test.ts'
		],
		rules: {
			'no-restricted-imports': [
				'error',
				{ patterns: [CORE_IMPORTS, TRUTH_IMPORTS, REPORT_IMPORTS] }
			],
			'no-restricted-syntax': ['error', ...CORE_SYNTAX, TRUTH_NAME]
		}
	},
	{
		files: ['src/lib/core/gate.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					patterns: [
						CORE_IMPORTS,
						TRUTH_IMPORTS,
						REPORT_IMPORTS,
						{
							group: ['**/generator.ts', '**/runs.ts'],
							message: 'The gate sees only the runs and the policy it is passed.'
						}
					]
				}
			]
		}
	},
	{
		// Pages, UI, data and the browser tests never learn which runs are faulty.
		files: ['src/routes/**', 'src/lib/ui/**', 'src/lib/data/**', 'e2e/**'],
		rules: {
			'no-restricted-imports': [
				'error',
				{ patterns: [TRUTH_IMPORTS, GENERATOR_IMPORTS] }
			],
			'no-restricted-syntax': ['error', TRUTH_NAME]
		}
	},
	{
		// Only the report page reads the gate report: no other page, UI or data file does.
		files: ['src/routes/**', 'src/lib/ui/**', 'src/lib/data/**'],
		ignores: ['src/routes/report/**'],
		rules: {
			'no-restricted-imports': [
				'error',
				{ patterns: [TRUTH_IMPORTS, GENERATOR_IMPORTS, REPORT_IMPORTS] }
			]
		}
	}
);

// Basis points as a percentage with two decimals: 9063 gives "90.63%".
export function percent(bp: number): string {
	return `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, '0')}%`;
}

// Millionths as a decimal with six places: 300 gives "0.000300".
export function rate(e6: number): string {
	return `0.${String(e6).padStart(6, '0')}`;
}

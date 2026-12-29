// The points attribute of an SVG polyline: values spread evenly from x 0 to width, with min at
// the bottom (y = height) and max at the top (y = 0). A flat series sits on the middle line.
export function polylinePoints(
	values: number[],
	min: number,
	max: number,
	width: number,
	height: number
): string {
	const round = (value: number) => Math.round(value * 10) / 10;
	const last = values.length - 1;
	return values
		.map((value, index) => {
			const x = last > 0 ? (index * width) / last : 0;
			const y = max === min ? height / 2 : height - ((value - min) * height) / (max - min);
			return `${round(x)},${round(y)}`;
		})
		.join(' ');
}

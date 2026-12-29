// Resolves once the browser has painted a frame. A status region is only announced when its
// text changes, and without this the same message twice in a row would go from the old text to
// the same text with nothing painted in between.
export function painted(): Promise<void> {
	return new Promise((resolve) => {
		requestAnimationFrame(() => setTimeout(resolve, 0));
		// A hidden tab gets no frames; the message must still appear.
		setTimeout(resolve, 100);
	});
}

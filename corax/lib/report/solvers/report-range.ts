// The report queries compare ROUND(column,6) with ROUND(bound,6). Keep the
// original measurement for all subsequent transforms, including at the edges.
export function inReportRange(value: number, lower: number, upper: number) {
  return (
    Math.round(value * 1e6) >= Math.round(lower * 1e6) &&
    Math.round(value * 1e6) <= Math.round(upper * 1e6)
  );
}

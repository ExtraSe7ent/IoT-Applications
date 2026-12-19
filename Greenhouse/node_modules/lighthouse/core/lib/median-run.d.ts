/**
 * We want the run that's closest to the median of the FCP and the median of the TTI.
 * We're using the Euclidean distance for that (https://en.wikipedia.org/wiki/Euclidean_distance).
 * We use FCP and TTI because they represent the earliest and latest moments in the page lifecycle.
 * We avoid the median of single measures like the performance score because they can still exhibit
 * outlier behavior at the beginning or end of load.
 *
 * @template {{audits: Record<string, {numericValue?: number}>}} T
 * @param {Array<T>} runs
 * @return {T}
 */
export function computeMedianRun<T extends {
    audits: Record<string, {
        numericValue?: number;
    }>;
}>(runs: Array<T>): T;
/**
 * @template {{audits: Record<string, {numericValue?: number}>}} T
 * @param {Array<T>} runs
 * @return {Array<T>}
 */
export function filterToValidRuns<T extends {
    audits: Record<string, {
        numericValue?: number;
    }>;
}>(runs: Array<T>): Array<T>;
//# sourceMappingURL=median-run.d.ts.map
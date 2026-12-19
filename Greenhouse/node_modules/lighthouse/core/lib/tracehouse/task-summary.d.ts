/**
 * @param {LH.Artifacts.NetworkRequest[]} records
 */
export function getJavaScriptURLs(records: LH.Artifacts.NetworkRequest[]): Set<string>;
/**
 * @param {{attributableURLs: string[], event?: {name: string}}} task
 * @param {Set<string>} jsURLs
 * @return {string}
 */
export function getAttributableURLForTask(task: {
    attributableURLs: string[];
    event?: {
        name: string;
    };
}, jsURLs: Set<string>): string;
/**
 * @param {Array<{attributableURLs: string[], selfTime: number, group: LH.Artifacts.TaskNode['group'], event?: {name: string}}>} tasks
 * @param {Array<LH.Artifacts.NetworkRequest>} networkRecords
 * @return {Map<string, Record<string, number>>}
 */
export function getExecutionTimingsByURL(tasks: Array<{
    attributableURLs: string[];
    selfTime: number;
    group: LH.Artifacts.TaskNode["group"];
    event?: {
        name: string;
    };
}>, networkRecords: Array<LH.Artifacts.NetworkRequest>): Map<string, Record<string, number>>;
//# sourceMappingURL=task-summary.d.ts.map
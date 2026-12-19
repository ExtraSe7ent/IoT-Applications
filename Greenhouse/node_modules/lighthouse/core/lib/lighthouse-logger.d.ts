export default Log;
export type LoggerFn = {
    (formatter: any, ...args: any[]): void;
    color: string | number;
    enabled: boolean;
};
declare class Log {
    static events: Emitter;
    /**
     * @param {string} title
     * @param {Array<any>} argsArray
     */
    static _logToStdErr(title: string, argsArray: Array<any>): void;
    /**
     * @param {string} title
     * @return {LoggerFn}
     */
    static loggerfn(title: string): LoggerFn;
    /**
     * @param {string} level
     */
    static setLevel(level: string): void;
    /**
     * A simple formatting utility for event logging.
     * @param {string} prefix
     * @param {{method?: string, params?: Record<string, any>}} data A JSON-serializable object of event data to log.
     * @param {string=} level Optional logging level. Defaults to 'log'.
     */
    static formatProtocol(prefix: string, data: {
        method?: string;
        params?: Record<string, any>;
    }, level?: string | undefined): void;
    /**
     * @return {boolean}
     */
    static isVerbose(): boolean;
    /**
     * @param {{msg: string, id: string, args?: any[]}} status
     * @param {'log'|'verbose'|'warn'|'error'} [level]
     */
    static time({ msg, id, args }: {
        msg: string;
        id: string;
        args?: any[];
    }, level?: "log" | "verbose" | "warn" | "error"): void;
    /**
     * @param {{msg: string, id: string, args?: any[]}} status
     * @param {'log'|'verbose'|'warn'|'error'} [level]
     */
    static timeEnd({ msg, id, args }: {
        msg: string;
        id: string;
        args?: any[];
    }, level?: "log" | "verbose" | "warn" | "error"): void;
    /**
     * @param {string} title
     * @param {...any} args
     */
    static log(title: string, ...args: any[]): void;
    /**
     * @param {string} title
     * @param {...any} args
     */
    static warn(title: string, ...args: any[]): void;
    /**
     * @param {string} title
     * @param {...any} args
     */
    static error(title: string, ...args: any[]): void;
    /**
     * @param {string} title
     * @param {...any} args
     */
    static verbose(title: string, ...args: any[]): void;
    /**
     * Add surrounding escape sequences to turn a string green when logged.
     * @param {string} str
     * @return {string}
     */
    static greenify(str: string): string;
    /**
     * Add surrounding escape sequences to turn a string red when logged.
     * @param {string} str
     * @return {string}
     */
    static redify(str: string): string;
    static get green(): string;
    static get red(): string;
    static get purple(): string;
    static get reset(): string;
    static get bold(): string;
    static get dim(): string;
    static get tick(): "√" | "✓";
    static get cross(): "×" | "✘";
    /**
     * @return {PerformanceEntry[]}
     */
    static takeTimeEntries(): PerformanceEntry[];
    /**
     * @return {PerformanceEntry[]}
     */
    static getTimeEntries(): PerformanceEntry[];
}
/** @typedef {{(formatter: any, ...args: any[]): void, color: string|number, enabled: boolean}} LoggerFn */
/** @extends {EventEmitter<Record<string, any[]>>} */
declare class Emitter extends EventEmitter<Record<string, any[]>> {
    /**
     * @param {ConstructorParameters<typeof EventEmitter>[0]} [options]
     */
    constructor(options?: ConstructorParameters<typeof EventEmitter>[0]);
    /**
     * Fires off all status updates. Listen with
     * `log.events.addListener('status', callback)`
     * @param {string} title
     * @param {Array<any>} argsArray
     */
    issueStatus(title: string, argsArray: Array<any>): void;
    /**
     * Fires off all warnings. Listen with
     * `log.events.addListener('warning', callback)`
     * @param {string} title
     * @param {Array<any>} argsArray
     */
    issueWarning(title: string, argsArray: Array<any>): void;
}
import { EventEmitter } from 'events';
//# sourceMappingURL=lighthouse-logger.d.ts.map
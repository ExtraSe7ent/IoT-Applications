export namespace Sentry {
    export { init };
    export let captureMessage: (message: string, levelOrOpts?: SeverityLevel | CaptureOptions) => Promise<void>;
    export { noop as captureBreadcrumb };
    export { noop as getContext };
    export { noop as setContext };
    export let captureException: (error: Error, options: {
        level?: string;
        tags?: {
            [key: string]: any;
        };
        extra?: {
            [key: string]: any;
        };
    }) => Promise<void>;
    export function _shouldSample(): boolean;
}
export type Breadcrumb = import("./sentry-reporter.js").Breadcrumb;
export type EnvironmentData = import("./sentry-reporter.js").EnvironmentData;
export type SeverityLevel = import("./sentry-reporter.js").SeverityLevel;
export type CaptureOptions = import("./sentry-reporter.js").CaptureOptions;
/**
 * When called, replaces noops with actual Sentry implementation.
 * @param {{url: string, flags: LH.CliFlags, config?: LH.Config, environmentData: EnvironmentData}} opts
 */
declare function init(opts: {
    url: string;
    flags: LH.CliFlags;
    config?: LH.Config;
    environmentData: EnvironmentData;
}): Promise<void>;
declare function noop(): void;
export {};
//# sourceMappingURL=sentry.d.ts.map
export type SeverityLevel = "fatal" | "error" | "warning" | "log" | "info" | "debug";
export type Breadcrumb = {
    message?: string;
    category?: string;
    level?: SeverityLevel;
    data?: Record<string, any>;
    timestamp?: number;
};
export type EnvironmentData = {
    release?: string;
    environment?: string;
    serverName?: string;
};
export type CaptureOptions = {
    level?: SeverityLevel;
    tags?: Record<string, any>;
    extra?: Record<string, any>;
    fingerprint?: string[];
};
/**
 * @param {string} dsn
 * @param {EnvironmentData=} environmentData
 */
export function createSentryReporter(dsn: string, environmentData?: EnvironmentData | undefined): {
    /** @param {Record<string, any>} newTags */
    setTags(newTags: Record<string, any>): void;
    /** @param {Record<string, any>} newExtras */
    setExtras(newExtras: Record<string, any>): void;
    /**
     * @param {string} name
     * @param {Record<string, any>|null} context
     */
    setContext(name: string, context: Record<string, any> | null): void;
    /** @param {Breadcrumb} breadcrumb */
    addBreadcrumb(breadcrumb: Breadcrumb): void;
    /**
     * @param {string} message
     * @param {SeverityLevel|CaptureOptions=} levelOrOpts
     */
    captureMessage(message: string, levelOrOpts?: (SeverityLevel | CaptureOptions) | undefined): Promise<void>;
    /**
     * @param {unknown} err
     * @param {CaptureOptions=} opts
     */
    captureException(err: unknown, opts?: CaptureOptions | undefined): Promise<void>;
};
/**
 * Parses a V8 stack into Sentry frames, oldest call first.
 * @param {unknown} stack
 */
export function parseStack(stack: unknown): {
    filename: string;
    module: string;
    function: string;
    lineno: number | undefined;
    colno: number | undefined;
    in_app: boolean;
}[];
//# sourceMappingURL=sentry-reporter.d.ts.map
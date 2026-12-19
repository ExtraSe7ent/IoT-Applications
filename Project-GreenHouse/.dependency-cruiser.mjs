// Module seams from Plan/CONSTRAINTS.md.
export default {
  forbidden: [
    { name: "pure-modules-do-no-io", severity: "error", from: { path: "^BE/src/(quality|automation)\\.ts$" }, to: { path: "^(BE/src/(store|seams|http|app|main|runner|ingest|commands|node-link|auth)|.*node_modules/(mqtt|fastify))", dependencyTypesNot: ["type-only"] } },
    { name: "pure-modules-use-no-node-builtins", severity: "error", from: { path: "^BE/src/(quality|automation)\\.ts$" }, to: { dependencyTypes: ["core"] } },
    { name: "web-never-imports-server", severity: "error", from: { path: "^FE_web/src" }, to: { path: "^(BE|DB)/" } },
    { name: "web-takes-only-constants-at-run-time", comment: "The zod schemas would add their whole library to the page.", severity: "error", from: { path: "^FE_web/src" }, to: { path: "^contract/src/(index|api|mqtt)", dependencyTypesNot: ["type-only"] } },
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } } },
    { name: "no-unresolved", severity: "error", from: {}, to: { couldNotResolve: true } },
  ],
  options: { doNotFollow: { path: "node_modules" }, tsPreCompilationDeps: "specify", parser: "swc", enhancedResolveOptions: { extensions: [".ts", ".tsx", ".js", ".json", ".css"], exportsFields: ["exports"], conditionNames: ["import", "node", "default", "types"] }, builtInModules: { add: ["node:sqlite"] } },
};

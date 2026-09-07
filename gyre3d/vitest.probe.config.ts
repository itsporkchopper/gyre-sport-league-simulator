import { defineConfig } from "vitest/config";
/** The probes are instruments, not assertions: they print measurements and pass
 * whatever they find, so they must not run with the suite. One config each. */
export default defineConfig({ test: { include: ["tests/**/*.probe.ts"], testTimeout: 600000 } });

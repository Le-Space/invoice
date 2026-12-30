import { defineConfig } from 'vitest/config';

// The specs of the core and of the command-line tool under agent/; the app
// under app/ runs its own.
export default defineConfig({
	test: { include: ['src/**/*.spec.js', 'agent/src/**/*.spec.js'] }
});

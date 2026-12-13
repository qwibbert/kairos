import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import path from 'node:path';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	// Consult https://svelte.dev/docs/kit/integrations
	// for more information about preprocessors
	preprocess: vitePreprocess(),
	kit: {
		adapter: adapter({
			fallback: 'index.html',
		}),
		alias: {
			$lib: 'src/lib',
			$components: 'src/components',
			$db: 'src/db',
			src: path.resolve('./src'),
		},
		version: {
			// Poll `_app/version.json` so a deployed update surfaces without a reload.
			// The app also forces a check when the tab regains focus or the network returns.
			pollInterval: 300_000,
		},
		serviceWorker: {
			// Registration happens in `src/lib/updates.svelte.ts`, which skips dev builds.
			// SvelteKit would otherwise register it everywhere, including on the dev server.
			register: false,
		},
		files: {
			hooks: {
				client: 'src/hooks/hooks.client',
				server: 'src/hooks/hooks.server',
				universal: 'src/hooks/hooks/universal',
			},
		},
	},
	compilerOptions: {
		experimental: {
			async: true,
		},
	},
};

export default config;

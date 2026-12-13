import { browser } from '$app/environment';

/**
 * `online` mirrors the browser's own connectivity. `server_reachable` tracks whether the
 * backend answers, which is the case that matters for a self-hosted deployment: the
 * network can be fine while the Kairos server is stopped.
 */
export const network_state = $state<{ online: boolean; server_reachable: boolean }>({
	online: true,
	server_reachable: true,
});

export function offline(): boolean {
	return !network_state.online || !network_state.server_reachable;
}

if (browser) {
	const sync = () => (network_state.online = navigator.onLine);

	sync();

	window.addEventListener('online', sync);
	window.addEventListener('offline', sync);
}

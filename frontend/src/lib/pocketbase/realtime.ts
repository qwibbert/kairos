import { browser } from '$app/environment';

import { client } from './index';

interface RealtimeTopic {
	callback: (data: any) => void;
	headers: Record<string, string>;
	on_resync?: () => void;
}

const topics = new Map<string, RealtimeTopic>();
const connected = new Set<string>();

let installed = false;

/**
 * Subscribes to a realtime topic and keeps it alive across connection loss. Subscribing
 * while offline does not throw: the connection is re-established once the browser
 * reports the network back.
 */
export function subscribe_realtime(
	topic: string,
	callback: (data: any) => void,
	{ headers = {}, on_resync }: { headers?: Record<string, string>; on_resync?: () => void } = {},
) {
	topics.set(topic, { callback, headers, on_resync });

	install_handlers();

	void connect(topic);
}

async function connect(topic: string) {
	const entry = topics.get(topic);

	if (!client || !entry || connected.has(topic)) return;

	try {
		await client.realtime.subscribe(topic, entry.callback, { headers: entry.headers });
		connected.add(topic);
	} catch {
		// Offline or backend unreachable; retried when the network returns.
	}
}

function install_handlers() {
	if (installed || !client || !browser) return;

	installed = true;

	// The SDK exposes a single onDisconnect slot, so fan the event out to every
	// collection that has to re-pull after a dropped connection.
	client.realtime.onDisconnect = () => {
		connected.clear();

		for (const entry of topics.values()) {
			entry.on_resync?.();
		}
	};

	window.addEventListener('online', async () => {
		for (const topic of topics.keys()) {
			connected.delete(topic);

			await client?.realtime.unsubscribe(topic).catch(() => {});
			await connect(topic);
		}
	});
}

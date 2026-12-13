<script lang="ts">
	import i18next from 'i18next';
	import { CloudDownload } from 'lucide-svelte';
	import CloudCheck from 'lucide-svelte/icons/cloud-check';
	import CloudOff from 'lucide-svelte/icons/cloud-off';
	import { DateTime } from 'luxon';
	import { onMount } from 'svelte';

	import { offline } from '$lib/network.svelte';

	import { sessions_sync_state } from '../../db/sessions/client';
	import { settings_sync_state } from '../../db/settings/client';
	import { vines_sync_state } from '../../db/vines/client';

	let settings_active = $state(false);
	let vines_active = $state(false);
	let sessions_active = $state(false);

	onMount(() => {
		const subs = [
			settings_sync_state?.active$.subscribe((bool) => {
				if (bool) {
					last_sync = DateTime.now();
				}

				settings_active = bool;
			}),

			vines_sync_state?.active$.subscribe((bool) => {
				if (bool) {
					last_sync = DateTime.now();
				}

				vines_active = bool;
			}),

			sessions_sync_state?.active$.subscribe((bool) => {
				if (bool) {
					last_sync = DateTime.now();
				}

				sessions_active = bool;
			}),
		].filter((s) => s !== undefined);

		return () => subs.forEach((s) => s.unsubscribe());
	});

	let last_sync: DateTime | undefined = $state(undefined);
</script>

{#if offline()}
	<div class="tooltip tooltip-bottom" data-tip={i18next.t('common:offline')}>
		<CloudOff class="size-[1.5em]" />
	</div>
{:else if sessions_active || vines_active || settings_active}
	<CloudDownload color="var(--color-primary)" class="size-[1.5em]" />
	<!-- {#if status == 'ERROR'}
		<CloudAlert color="var(--color-error)" class="size-[1.5em]" />
	{:else if status == 'OFFLINE'}
		<CloudOff class="size-[1.5em]" />
	{:else if status == 'CONNECTING'}
		<CloudCog class="size-[1.5em]" />
	{:else if status == 'ONLINE'}
		<div
			aria-haspopup="dialog"
			class="tooltip"
			data-tip={`Laatste syncronisatie: ${last_sync_str}`}
			onmouseenter={() => (last_sync_str = last_sync?.toRelative())}
		>
			<CloudCheck color="var(--color-primary)" class="size-[1.5em] " />
		</div>
	{:else if status == 'SYNCING'}
		
	{:else if status == 'ERROR_WILL_RETRY'}
		<CloudAlert color="var(--color-error)" class="size-[1.5em]" />
	{/if} -->
{:else}
	<CloudCheck color="var(--color-primary)" class="size-[1.5em] " />
{/if}

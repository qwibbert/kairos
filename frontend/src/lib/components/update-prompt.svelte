<script lang="ts">
	import { updated } from '$app/state';
	import i18next from 'i18next';
	import RotateCw from 'lucide-svelte/icons/rotate-cw';
	import X from 'lucide-svelte/icons/x';

	import { apply_update, update_state } from '$lib/updates.svelte';

	// A dismissed deployment notice reappears if the backend then reports a version
	// mismatch, because that one means saving has stopped working.
	let dismissed: string | null = $state(null);

	const available = $derived(update_state.required || updated.current);
	const reason = $derived(update_state.required ? update_state.reason : 'deployment');
	const visible = $derived(available && dismissed !== reason);

	// Once reloading has failed to resolve a version mismatch the notice is a dead end
	// and the user has to be able to put it away.
	const dismissable = $derived(reason === 'deployment' || update_state.reload_attempted);
</script>

{#if visible}
	<div
		class="fixed md:bottom-6 bottom-[11dvh] left-1/2 -translate-x-1/2 z-50 flex flex-row gap-3 items-center w-[min(32rem,90dvw)] p-3 rounded-box bg-warning text-warning-content shadow-lg"
	>
		<RotateCw class="size-[1.4em] shrink-0" />
		<div class="flex flex-col grow-1 basis-0">
			<span class="text-sm font-semibold">{i18next.t('common:update_available')}</span>
			<span class="text-xs">
				{i18next.t(
					reason == 'server' ? 'common:update_outdated_text' : 'common:update_available_text',
				)}
			</span>
			{#if reason == 'server' && update_state.server_version}
				<span class="text-xs opacity-80">
					{i18next.t('common:update_versions', {
						page: update_state.page_version,
						server: update_state.server_version,
					})}
				</span>
			{/if}
			{#if reason == 'server' && update_state.reload_attempted}
				<span class="text-xs font-semibold">{i18next.t('common:update_reload_failed')}</span>
			{/if}
		</div>
		<button class="btn btn-sm" onclick={() => apply_update()}>
			{i18next.t('common:reload')}
		</button>
		{#if dismissable}
			<button
				class="btn btn-ghost btn-sm btn-square"
				aria-label={i18next.t('common:dismiss')}
				onclick={() => (dismissed = reason)}
			>
				<X class="size-[1em]" />
			</button>
		{/if}
	</div>
{/if}

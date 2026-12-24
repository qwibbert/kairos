<script lang="ts">
	// === IMPORTS ===
	import { dev } from '$app/environment';
	import { shortcut } from '@svelte-put/shortcut';
	import i18next from 'i18next';
	import { Target } from 'lucide-svelte';
	import BookText from 'lucide-svelte/icons/book-text';
	import ChartLine from 'lucide-svelte/icons/chart-line';
	import Pause from 'lucide-svelte/icons/pause';
	import Play from 'lucide-svelte/icons/play';
	import { default as SettingsIcon } from 'lucide-svelte/icons/settings';
	import SkipForward from 'lucide-svelte/icons/skip-forward';
	import Square from 'lucide-svelte/icons/square';
	import SquareCheck from 'lucide-svelte/icons/square-check';
	import { SettingsError } from 'src/settings/errors';
	import { Settings } from 'src/settings/settings.svelte';
	import VineModal from 'src/vines/components/vine-modal.svelte';
	import { VineError } from 'src/vines/errors';
	import { Vine } from 'src/vines/vine';
	import { VineTreeNode } from 'src/vines/vine-tree.svelte';
	import { onMount } from 'svelte';
	import { modals } from 'svelte-modals';

	import AccountButton from '$lib/components/account-button.svelte';
	import ChangelogModal from '$lib/components/changelog-modal.svelte';
	import TimerTravel from '$lib/components/timer-travel.svelte';
	import KairosLogo from '$lib/components/ui/kairos-logo.svelte';
	import { get_app_state } from '$lib/context';
	import { play_button_sound } from '$lib/sounds';
	import { tick_guarded } from '$lib/timer';
	import { release_wake_lock, request_wake_lock } from '$lib/wake_lock';
	import { push_toast } from '$lib/toasts';

	import { db } from '../db/db';
	import { suspend_sessions_sync } from '../db/sessions/client';
	import type { SessionDocument } from '../db/sessions/define.svelte';
	import { PomoType, SessionStatus, session_time_defaults } from '../db/sessions/define.svelte';
	import SettingsModal from '../settings/components/settings-modal.svelte';
	import Statsmodal from '../stats/components/stats-modal.svelte';

	// === STATE VARIABLES ===
	const app_state = get_app_state();
	/**
	 * The clock the countdown counts down from, moved on once per interval. Reading the
	 * session document instead would tie the display to how often the timer writes it.
	 */
	let now_ms = $state(Date.now());
	const remaining_time = $derived(app_state.session?.get_remaining_seconds(now_ms) ?? 0);
	const minutes = $derived(Math.floor(remaining_time / 60));
	const seconds = $derived(remaining_time % 60);
	let start_button = $state<HTMLButtonElement>();
	let block_keyboard_shortcuts = $state(false);

	onMount(async () => {
		const resumeable_session = await db.sessions.get_last_resumable();

		if (resumeable_session) {
			app_state.session = resumeable_session;

			// Incase the session was interrupted, we can just resume it
			// TODO: session locking
			if (app_state.session?.status == SessionStatus.Active && !app_state.timer_interval) {
				await suspend_sessions_sync();
				await start_timer();
			}

			let vine = null;
			if (resumeable_session.vine_id) {
				const db_vine = await Vine.getVine(resumeable_session.vine_id);

				if (db_vine instanceof VineError) {
					// TODO: error handling
					return;
				}

				const db_vine_node = new VineTreeNode(db_vine);

				if (db_vine instanceof VineError) {
					// TODO: error handling
					return;
				} else {
					vine = db_vine_node;
				}
			}

			if (vine) {
				app_state.active_vine = vine;
				app_state.selected_vine = vine;
			}
		} else {
			const time_target = await Settings.readSetting('pomo_time');

			if (time_target instanceof SettingsError) {
				// TODO: error handling
				return;
			}

			app_state.session = await db.sessions.new({
				pomo_type: PomoType.Pomo,
				time_target: time_target ?? session_time_defaults[PomoType.Pomo],
				cycle: 1,
			});
		}
	});

	async function start_timer() {
		if (!app_state.session) return;

		now_ms = Date.now();

		if (app_state.timer_interval) {
			clearInterval(app_state.timer_interval);
			app_state.timer_interval = null;
		}

		if ((await request_wake_lock(app_state)) === 'failed') {
			push_toast('error', {
				type: 'headed',
				header: i18next.t('session:wakelock'),
				text: i18next.t('session:err_wakelock'),
			});
		}

		app_state.timer_interval = setInterval(async () => {
			now_ms = Date.now();

			if (!app_state.session || app_state.session.status !== SessionStatus.Active) {
				await stop_timer();
				return;
			} else if (!app_state.timer_interval) {
				return;
			}

			await tick_guarded(app_state);
		}, 1000);
	}

	async function start_session() {
		if (app_state.session) {
			app_state.session = await app_state.session.start();
			now_ms = Date.now();
			await start_timer();
		}
	}

	async function pause_session() {
		if (app_state.session) {
			app_state.session = await app_state.session.pause();
			now_ms = Date.now();

			await stop_timer();
		}
	}

	async function skip_session(override_type?: PomoType) {
		if (app_state.session) {
			app_state.session = await app_state.session.skip(
				override_type,
				app_state.active_vine ?? undefined,
			);
			now_ms = Date.now();

			if (app_state.settings?.auto_start) {
				await start_session();
			} else {
				await stop_timer();
			}
		}
	}

	async function stop_timer() {
		if (app_state.timer_interval) {
			clearInterval(app_state.timer_interval);
			app_state.timer_interval = null;
		}
		await release_wake_lock(app_state);
	}
</script>

<svelte:head>
	<title>Kairos</title>
</svelte:head>

<svelte:window
	use:shortcut={{
		trigger: {
			key: ' ',
			modifier: false,
			callback: () =>
				modals.stack.length != 0 || block_keyboard_shortcuts ? null : start_button?.click(),
		},
	}}
/>

{#snippet type_control(type: PomoType)}
	<button
		disabled={app_state.session?.status == SessionStatus.Active}
		class={[
			'btn btn-sm md:btn-md',
			{
				'btn-primary disabled:bg-primary': app_state.session?.pomo_type == type,
			},
			{ 'btn-neutral': app_state.session?.pomo_type != type },
			{
				'disabled:bg-primary! disabled:text-neutral': app_state.session?.pomo_type == type,
			},
		]}
		onclick={async () => {
			// Check if there is already an active session with a non-zero time_real
			// If so, skip this session
			if (app_state.session && app_state.session.get_time_elapsed() != 0) {
				app_state.session = await app_state.session.skip(type, app_state.active_vine ?? undefined);
			} else if (app_state.session) {
				// Fresh session with no elapsed time: replace it with one of the
				// selected type. next() applies the same cycle rules as skipping:
				// breaks keep the current cycle, a pomodoro advances it.
				app_state.session = await app_state.session.next(type, app_state.active_vine ?? undefined);
			} else {
				const time_target = await Settings.readSetting(
					type == PomoType.Pomo
						? 'pomo_time'
						: type == PomoType.ShortBreak
							? 'short_break_time'
							: 'long_break_time',
				);

				if (time_target instanceof SettingsError) {
					return;
				}
				app_state.session = await db.sessions.new({
					pomo_type: type,
					time_target: time_target ?? session_time_defaults[type],
					cycle: 1,
					vine: app_state.active_vine ?? undefined,
				});
			}
		}}
	>
		{#if type == PomoType.Pomo}
			{i18next.t('session:pomodoro')}
		{:else if type == PomoType.ShortBreak}
			{i18next.t('session:break')}
		{:else}
			{i18next.t('session:long_break')}
		{/if}</button
	>
{/snippet}

<header class="h-[10dvh] flex justify-between items-center">
	<div class="grow basis-0 flex items-center gap-2 justify-center">
		<KairosLogo /><span class="text-[2em] md:text-3xl xl:text-4xl text-primary font-bold"
			>Kairos</span
		>
	</div>
	{#if app_state.session?.status != SessionStatus.Active}
		<div class="join hidden md:block">
			<button
				class="btn btn-soft md:btn-md join-item w-20 m md:w-36"
				onclick={() => modals.open(VineModal)}
				id="tour-4"
			>
				<Target class="size-[1.2em]" />
				<span class="hidden md:block">{i18next.t('vines:vines')}</span>
			</button>
			<button
				class="btn btn-soft md:btn-md join-item w-20 md:w-36"
				id="tour-3"
				onclick={() => modals.open(Statsmodal)}
			>
				<ChartLine class="size-[1.2em]" />
				<span class="hidden md:block">{i18next.t('statistics:statistics')}</span>
			</button>
			<button
				id="tour-2"
				class="btn btn-soft join-item w-20 md:w-36"
				onclick={() => modals.open(SettingsModal)}
			>
				<SettingsIcon class="size-[1.2em]" />
				<span class="hidden md:block">{i18next.t('settings:settings')}</span>
			</button>
		</div>
		<div class="hidden md:flex grow basis-0 justify-center">
			<AccountButton />
		</div>
	{/if}
</header>
<main id="tour-1" class="flex flex-col justify-around items-center h-[70dvh] md:h-[80dvh]">
	<section class="flex flex-col gap-5 items-center">
		<div class="flex flex-row justify-center gap-2">
			{@render type_control(PomoType.Pomo)}
			{@render type_control(PomoType.ShortBreak)}
			{@render type_control(PomoType.LongBreak)}
		</div>
		{#if app_state.session?.vine_title}
			<button
				class="btn btn-primary btn-sm tooltip tooltip-right"
				data-tip={i18next.t('vines:vine_statistics')}
				onclick={() => modals.open(Statsmodal, { mode: 'VINE' })}
			>
				{#if app_state.active_vine?.getDocProp('course_id')}
					<BookText class="size-[1.2em]" />{:else}<SquareCheck class="size-[1.2em]" />
				{/if}{app_state.active_vine?.getDocProp('title')}
			</button>
		{:else}
			<span class="btn btn-primary btn-sm"> <Square class="size-[1.2em]" />Geen taak</span>
		{/if}
	</section>
	<section class="flex flex-col gap-2 items-center">
		<span class="countdown font-mono text-6xl md:text-7xl xl:text-8xl rounded w-full">
			<span style={`--value:${minutes}; --digits:2`} aria-live="polite" aria-label={`${minutes}`}
				>{minutes}</span
			>:<span style={`--value:${seconds}; --digits:2`} aria-live="polite" aria-label={`${seconds}`}
				>{seconds}</span
			>
		</span>
		<span class="tooltip badge badge-neutral" data-tip={i18next.t('session:cycle_count')}
			><b>#</b>{app_state?.session?.cycle ?? 1}</span
		>
	</section>

	{#if app_state.settings?.session_goals && app_state.session?.status != SessionStatus.Active}
		<textarea
			value={app_state.session?.goal}
			onchange={async (e) => {
				await app_state.session?.incrementalUpdate({
					$set: {
						goal: e.target?.value ?? '',
						updated_at: new Date().toISOString().replace('T', ' '),
					},
				});
			}}
			onfocus={() => {
				block_keyboard_shortcuts = true;
			}}
			onfocusout={() => {
				block_keyboard_shortcuts = false;
			}}
			class="textarea resize-none field-sizing-content min-h-1 max-h-[20%]"
			placeholder={i18next.t('session:goal_placeholder')}
		></textarea>
	{/if}

	<section class="flex flex-row gap-2 justify-center">
		{#if app_state.session}
			{#if app_state.session.status == SessionStatus.Active}
				<button
					bind:this={start_button}
					class="btn btn-primary btn-wide btn-sm md:btn-md"
					onclick={async () => {
						await pause_session();
						await play_button_sound();
					}}
				>
					<Pause class="size-[1.2em]" />
					{i18next.t('session:pause')}
				</button>
				<button
					class="btn btn-secondary btn-sm md:btn-md"
					onclick={async () => {
						await skip_session();
						await play_button_sound();
					}}><SkipForward class="size-[1.2em]" />{i18next.t('common:skip')}</button
				>
			{:else if app_state.session.status == SessionStatus.Paused}
				<button
					bind:this={start_button}
					class="btn btn-primary btn-wide btn-sm md:btn-md"
					onclick={async () => {
						await start_session();
						await play_button_sound();
					}}
				>
					<Play class="size-[1.2em]" />
					{i18next.t('session:resume')}</button
				>
				<button
					class="btn btn-secondary btn-sm md:btn-md"
					onclick={async () => {
						await skip_session();
						await play_button_sound();
					}}><SkipForward class="size-[1.2em]" /> {i18next.t('common:skip')}</button
				>
			{:else}
				<button
					bind:this={start_button}
					class="btn btn-primary btn-wide btn-sm md:btn-md"
					onclick={async () => {
						await start_session();
						await play_button_sound();
					}}><Play class="size-[1.2em]" />{i18next.t('session:start')}</button
				>
			{/if}
		{/if}
	</section>
	{#if dev}
		<TimerTravel session={app_state.session} />
	{/if}
</main>

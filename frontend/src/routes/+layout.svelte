<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { SvelteToast } from '@zerodevx/svelte-toast';
	import i18next from 'i18next';
	import ChartLine from 'lucide-svelte/icons/chart-line';
	import Home from 'lucide-svelte/icons/home';
	import { default as SettingsIcon } from 'lucide-svelte/icons/settings';
	import { mode } from 'mode-watcher';
	import { VineError } from 'src/vines/errors';
	import { VineTree } from 'src/vines/vine-tree.svelte';
	import { setContext } from 'svelte';
	import { Modals, modals } from 'svelte-modals';

	import Alert from '$lib/components/alert.svelte';
	import ChangelogModal from '$lib/components/changelog-modal.svelte';
	import VinesIcon from '$lib/components/ui/vines-icon.svelte';
	import UpdatePrompt from '$lib/components/update-prompt.svelte';
	import type { AppState } from '$lib/context';
	import { client } from '$lib/pocketbase';
	import { fetch_latest_courses } from '$lib/pocketbase/courses';
	import type { UsersRecord } from '$lib/pocketbase/types';
	import '$lib/style.css';
	import { init_updates } from '$lib/updates.svelte';
	import { watch_wake_lock } from '$lib/wake_lock';

	import { db } from '../db/db';
	import { VineType, type VinesDocument } from '../db/vines/define';
	import { Settings } from '../settings/settings.svelte';
	import '../tour/index';

	let { children } = $props();

	const app_state: AppState = $state({
		session: null,
		timer_interval: null,
		is_ticking: false,
		last_persist_at: 0,
		settings: null,
		vine_tree: null,
		wake_lock: null,
		user: null,
		active_vine: null,
		selected_vine: null,
		special_period: Settings.is_festive_period(),
		course_latest: {},
	});

	setContext('app_state', app_state);

	let course_latest_timer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * Fetches the newest catalogue record of every course the user imported, so
	 * course vines that are based on an older record can be flagged as outdated.
	 */
	async function refresh_course_latest() {
		const course_vines = await db.vines.find({ selector: { type: VineType.Course } }).exec();
		const codes = [...new Set(course_vines.map((vine) => vine.get('course_code')))].filter(
			(code): code is string => !!code,
		);

		if (codes.length === 0) {
			app_state.course_latest = {};
			return;
		}

		const latest = await fetch_latest_courses(codes).catch(() => null);

		if (latest) {
			app_state.course_latest = latest;
		}
	}

	function schedule_course_latest_refresh() {
		if (course_latest_timer) {
			clearTimeout(course_latest_timer);
		}

		course_latest_timer = setTimeout(refresh_course_latest, 500);
	}

	client?.authStore.onChange((token, model) => {
		if (!client?.authStore.isValid) {
			app_state.user = null;
		}

		app_state.user = model as unknown as UsersRecord;
	}, true);

	db.settings.findOne('1').$.subscribe((s) => {
		app_state.settings = s;
	});

	const vine_tree = await VineTree.buildTree();

	if (vine_tree instanceof VineError) {
		// TODO: error handling
		console.log(vine_tree.context);
	} else {
		app_state.vine_tree = vine_tree;
	}

	schedule_course_latest_refresh();

	init_updates();
	watch_wake_lock(app_state);

	db.vines.$.subscribe(async () => {
		const vine_tree = await VineTree.buildTree();

		if (vine_tree instanceof VineError) {
			// TODO: error handling
			console.log(vine_tree.context);
		} else {
			if (app_state.vine_tree && app_state.vine_tree.getParentNode()) {
				vine_tree.setParentNode(app_state.vine_tree.getParentNode());
			}

			app_state.vine_tree = vine_tree;
		}

		schedule_course_latest_refresh();
	});

	let dock_active: 'HOME' | 'VINES' | 'STATISTICS' | 'SETTINGS' = $state(
		page.url.pathname == '/' ? 'HOME' : page.url.pathname.replace('/', ''),
	);

	$effect(() => {
		if (app_state.settings?.special_periods && app_state.special_period) {
			if (app_state.special_period == 'CHRISTMAS') {
				document.documentElement.setAttribute('data-theme', 'christmas');
			} else if (app_state.special_period == 'HALLOWEEN') {
				document.documentElement.setAttribute('data-theme', 'halloween');
			}
		} else {
			if (app_state.settings?.theme) {
				document.documentElement.setAttribute('data-theme', app_state.settings?.theme);
			}
		}
	});

	$effect(() => {
		if (app_state.settings?.special_periods && app_state.special_period) {
			if (app_state.special_period == 'CHRISTMAS') {
				document.documentElement.setAttribute('data-theme', 'christmas');
			} else if (app_state.special_period == 'HALLOWEEN') {
				document.documentElement.setAttribute('data-theme', 'halloween');
			}
		} else {
			if (mode.current == 'dark' && app_state.settings?.adapt_system) {
				document.documentElement.setAttribute('data-theme', app_state.settings?.last_dark_theme!);
			} else {
				document.documentElement.setAttribute('data-theme', app_state.settings?.theme!);
			}
		}
	});
</script>

<Modals>
	{#snippet backdrop({ close })}
		<div class="backdrop" onclick={() => close()} />
	{/snippet}
</Modals>
<SvelteToast />
<UpdatePrompt />

<div class="h-[80dvh] md:h-[90dvh] my-[5dvh] overflow-auto">
	{@render children()}
</div>

<footer class="dock md:hidden h-[10dvh]">
	<button
		id="home-button"
		class:dock-active={dock_active == 'HOME'}
		onclick={() => {
			dock_active = 'HOME';
			goto('/');
		}}
	>
		<Home class="size-[1.2em]" />
		<span class="dock-label">{i18next.t('common:home')}</span>
	</button>
	<button
		id="tour-4-mobile"
		class:dock-active={dock_active == 'VINES'}
		onclick={() => {
			dock_active = 'VINES';
			goto('/vines');
		}}
	>
		<VinesIcon styles={['size-[1.2em]']} />
		<span class="dock-label">{i18next.t('vines:vines')}</span>
	</button>

	<button
		id="tour-3-mobile"
		class:dock-active={dock_active == 'STATISTICS'}
		onclick={() => {
			dock_active = 'STATISTICS';
			goto('/statistics');
		}}
	>
		<ChartLine class="size-[1.2em]" />
		<span class="dock-label">{i18next.t('statistics:statistics')}</span>
	</button>

	<button
		id="tour-2-mobile"
		class:dock-active={dock_active == 'SETTINGS'}
		onclick={() => {
			dock_active = 'SETTINGS';
			goto('settings');
		}}
	>
		<SettingsIcon class="size-[1.2em]" />
		<span class="dock-label">{i18next.t('settings:settings')}</span>
	</button>
</footer>

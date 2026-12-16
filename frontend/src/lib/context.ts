import type { Vine } from 'src/vines/vine';
import type { VineTree, VineTreeNode } from 'src/vines/vine-tree.svelte';
import { getContext } from 'svelte';

import type { SessionDocument } from '../db/sessions/define.svelte';
import type { SettingsDocument } from '../db/settings/define';
import type { VinesDocument } from '../db/vines/define';
import type { CourseLatest } from './pocketbase/courses';
import type { UsersRecord } from './pocketbase/types';

export const APP_STATE = 'app_state';

export interface AlertDialog {
	id: string;
	type: 'INFO' | 'WARNING' | 'ERROR';
	header: string;
	text: string;
	dismissable: boolean;
	actions: Map<string, () => Promise<void>>;
}

export interface AppState {
	vine_tree: VineTree;
	session: SessionDocument | null;
	settings: SettingsDocument | null;
	timer_interval: ReturnType<typeof setTimeout> | null;
	/** True while a tick is running, so the interval cannot start a second one. */
	is_ticking: boolean;
	/**
	 * When the running session last wrote its `time_elapsed`. The countdown comes from
	 * `time_end`, so the timer only needs to flush the recorded time now and then instead
	 * of writing once per second.
	 */
	last_persist_at: number;
	wake_lock: WakeLockSentinel | null;
	user: UsersRecord | null;
	active_vine: VineTreeNode | null;
	selected_vine: VineTreeNode | null;
	special_period: 'HALLOWEEN' | 'CHRISTMAS' | null;
	/**
	 * Most recent catalogue record per course code, used to flag course vines that
	 * are outdated or no longer offered.
	 */
	course_latest: { [course_code: string]: CourseLatest };
}

export function get_app_state() {
	return getContext(APP_STATE) as AppState;
}

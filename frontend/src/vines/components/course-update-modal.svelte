<script lang="ts">
	import i18next from 'i18next';
	import RefreshCw from 'lucide-svelte/icons/refresh-cw';

	import {
		type CourseMetadata,
		course_metadata_changes,
		fetch_course_record,
	} from '$lib/pocketbase/courses';
	import { push_toast } from '$lib/toasts';

	import { VineError } from '../errors';
	import type { VineTreeNode } from '../vine-tree.svelte';

	interface Props {
		// provided by <Modals />
		isOpen: boolean;
		close: (updated?: boolean) => void;

		// provided by the caller
		vine: VineTreeNode;
		latest: CourseMetadata;
	}

	const { isOpen, close, vine, latest }: Props = $props();

	let dialog_el: HTMLDialogElement | null = $state(null);

	$effect(() => {
		if (dialog_el && isOpen && !dialog_el.open) {
			dialog_el.showModal();
		} else if (dialog_el && !isOpen && dialog_el.open) {
			dialog_el.requestClose();
		}
	});

	/** Academic year of the catalogue record the vine was imported from. */
	let source_year: number | undefined = $state(undefined);
	let source_loaded_for: string | undefined = undefined;

	$effect(() => {
		const course_id = vine.getDocProp('course_id');

		if (!isOpen || !course_id || course_id === source_loaded_for) {
			return;
		}

		source_loaded_for = course_id;
		fetch_course_record(course_id).then((record) => {
			source_year = record?.academic_year;
		});
	});

	const changes = $derived(
		course_metadata_changes(
			{
				title: vine.getDocProp('course_title') ?? '',
				instructor: vine.getDocProp('course_instructor') ?? '',
				weight: vine.getDocProp('course_weight') ?? 0,
			},
			latest,
		),
	);

	const field_labels: { [field: string]: string } = {
		title: i18next.t('vines:course_field_title'),
		instructor: i18next.t('vines:course_field_instructor'),
		weight: i18next.t('vines:course_field_weight'),
	};

	async function apply_update() {
		const updated = await vine.apply_course_update(latest);

		if (updated instanceof VineError) {
			push_toast('error', {
				type: 'headed',
				header: i18next.t('vines:err_course_update'),
				text: i18next.t('vines:err_course_update_text'),
			});
			return;
		}

		close(true);
	}
</script>

<dialog
	bind:this={dialog_el}
	class="modal"
	id="course-update"
	onclose={(e) => {
		e.preventDefault();
		close();
	}}
>
	<div class="modal-box flex flex-col gap-4">
		<div class="flex flex-row justify-between items-center w-full">
			<h3 class="text-lg font-bold flex flex-row items-center gap-2">
				<RefreshCw class="size-[1em]" />
				{i18next.t('vines:course_update_header')}
			</h3>
			<form method="dialog">
				<button class="btn btn-sm btn-circle btn-ghost">✕</button>
			</form>
		</div>
		{#if changes.length > 0}
			<p class="text-sm text-center">
				{i18next.t('vines:course_update_text', { code: latest.course_code })}
			</p>
		{:else}
			<p class="text-sm text-center">
				{i18next.t('vines:course_update_year_only')}
			</p>
		{/if}
		<div class="flex flex-col items-center gap-1 p-2 bg-base-200 rounded-box">
			<span class="text-xs uppercase font-semibold opacity-60">
				{i18next.t('vines:course_update_academic_year')}
			</span>
			<div class="flex flex-row flex-wrap items-center justify-center gap-4 text-sm">
				{#if source_year}
					<span>{source_year}</span>
					<span class="opacity-60">→</span>
				{/if}
				<span class="font-semibold">{latest.academic_year}</span>
			</div>
		</div>
		{#each changes as change (change.field)}
			<div class="flex flex-col items-center gap-1 p-2 bg-base-200 rounded-box">
				<span class="text-xs uppercase font-semibold">
					{field_labels[change.field]}
				</span>
				<div class="flex flex-row flex-wrap items-center justify-center gap-2 text-sm">
					<span class="line-through">{change.previous}</span>
					<span>→</span>
					<span class="font-semibold">{change.current}</span>
				</div>
			</div>
		{/each}
		<div class="modal-action">
			<button class="btn" onclick={() => close(false)}>
				{i18next.t('vines:course_update_keep')}
			</button>
			<button class="btn btn-success" onclick={apply_update}>
				{i18next.t('vines:course_update_apply')}
			</button>
		</div>
	</div>
</dialog>

<script lang="ts">
	import { db } from '$db/db';
	import { VineType, type VinesDocument } from '$db/vines/define';
	import i18next from 'i18next';
	import BookText from 'lucide-svelte/icons/book-text';
	import Check from 'lucide-svelte/icons/check';
	import CloudOff from 'lucide-svelte/icons/cloud-off';
	import Import from 'lucide-svelte/icons/import';
	import RefreshCw from 'lucide-svelte/icons/refresh-cw';
	import { modals } from 'svelte-modals';

	import { get_app_state } from '$lib/context';
	import { network_state, offline } from '$lib/network.svelte';
	import CourseSearch from '$lib/pocketbase/course-search.svelte';
	import {
		type CourseLatest,
		type CourseSearchItem,
		type CourseSearchResult,
		course_discontinued,
		course_update_available,
	} from '$lib/pocketbase/courses';
	import InstitutionSelector from '$lib/pocketbase/institution-selector.svelte';
	import { push_toast } from '$lib/toasts';

	import { VineError } from '../errors';
	import { Vine } from '../vine';
	import type { VineTreeNode } from '../vine-tree.svelte';
	import CourseUpdateModal from './course-update-modal.svelte';

	const app_state = get_app_state();

	interface Props {
		isOpen: boolean;
		close: () => {};
		parent: VineTreeNode | undefined;
	}
	const {
		// provided by <Modals />
		isOpen,
		close,
		parent,
	}: Props = $props();

	let dialog_el: HTMLDialogElement | null = $state(null);

	$effect(() => {
		if (dialog_el && isOpen && !dialog_el.open) {
			dialog_el.showModal();
		} else if (dialog_el && !isOpen && dialog_el.open) {
			dialog_el.requestClose();
		}
	});

	let courses_result: CourseSearchResult | 'ERROR' | undefined = $state(undefined);
	let loading_results = $state(false);
	let page: number = $state(1);
	let page_count: number = $state(1);
	let item_count: number = $state(0);

	let selected_institution: string | undefined = $state(undefined);

	function imported_course_vine(course: CourseSearchItem): VineTreeNode | null {
		return app_state.vine_tree.findVineWithPropValue('course_code', course.course_code);
	}

	/** Newest catalogue record of the course, as tracked by the app state. */
	function course_latest(course: CourseSearchItem): CourseLatest | undefined {
		return app_state.course_latest[course.course_code];
	}

	function course_has_update(course: CourseSearchItem): boolean {
		const vine = imported_course_vine(course);

		return !!vine && course_update_available(vine.getDocProp('course_id'), course_latest(course));
	}

	function course_is_discontinued(course: CourseSearchItem): boolean {
		return course_discontinued(course);
	}

	async function review_course_update(course: CourseSearchItem) {
		const vine = imported_course_vine(course);
		const latest = course_latest(course);

		if (!vine || !latest) {
			return;
		}

		await modals.open(CourseUpdateModal as any, { vine, latest });
	}

	function push_import_error() {
		push_toast('error', {
			type: 'headed',
			header: i18next.t('vines:err_course_import'),
			text: i18next.t('vines:err_course_import_text'),
		});
	}

	async function import_course(course: CourseSearchItem) {
		const parents = parent ? await parent.getParents() : [];

		if (parents instanceof VineError) {
			push_import_error();
			return;
		}

		if (
			parent?.getDocProp('type') == VineType.Course ||
			parents?.find((p) => p.getDocProp('type') == VineType.Course)
		) {
			push_toast('error', {
				type: 'headed',
				header: i18next.t('vines:err_invalid_move'),
				text: i18next.t('vines:err_course_in_course'),
			});
		} else {
			const vine = await Vine.createVine({
				type: VineType.Course,
				title: course.title,
				parent_id: parent?.getDocProp('id') ?? '',
				public: true,
				course_id: course.id,
				course_title: course.title,
				course_code: course.course_code,
				course_weight: course.weight,
				course_instructor: course.instructor,
				session_aim: 0,
			});

			if (vine instanceof VineError) {
				// Keep the modal open, the user can retry from here.
				push_import_error();
				return;
			}
		}

		close();
	}
</script>

<dialog
	bind:this={dialog_el}
	class="modal"
	id="import-course"
	onclose={(e) => {
		e.preventDefault();
		close();
	}}
>
	<div class="modal-box h-[70dvh] flex flex-col">
		<div class="flex flex-row justify-between items-center w-full">
			<h3 class="text-lg font-bold self-baseline">{i18next.t('vines:import_course')}</h3>
			<form method="dialog">
				<button class="btn btn-sm btn-circle btn-ghost">✕</button>
			</form>
		</div>
		{#if offline()}
			<div class="alert alert-warning mt-3 text-sm">
				<CloudOff class="size-[1.2em]" />
				<span
					>{i18next.t(
						network_state.online
							? 'vines:course_search_unreachable'
							: 'vines:course_search_offline',
					)}</span
				>
			</div>
		{/if}
		<div class="flex flex-col items-center gap-2 w-full flex-1 min-h-0">
			<div class="flex flex-row gap-2">
				<fieldset class="fieldset">
					<legend class="fieldset-legend">{i18next.t('vines:institution')}</legend>
					<InstitutionSelector bind:selected_institution />
				</fieldset>
				<fieldset class="fieldset">
					<legend class="fieldset-legend">{i18next.t('common:search')}</legend>
					<CourseSearch
						bind:courses_result
						bind:loading_results
						institution={selected_institution}
						bind:page
						bind:item_count
						bind:page_count
					/>
				</fieldset>
			</div>
			<div
				class="bg-base-100 rounded-box shadow-md flex flex-col w-[90%] h-full gap-2 items-center overflow-auto"
			>
				{#if courses_result && courses_result != 'ERROR'}
					<ul class="list w-full">
						{#each courses_result?.items as course (course.id)}
							<li
								class="list-row text-center"
								id={course.title == 'Inleiding tot het programmeren' ? 'tour-course' : ''}
							>
								<BookText class="size-[1.2em] self-center" />
								<div>
									<div>{course.title}</div>
									<div
										class="text-xs uppercase font-semibold flex flex-wrap items-center justify-center gap-x-2"
									>
										<span class="opacity-60">{course.course_code}</span>
										<span class="opacity-60">{course.instructor}</span>
										{#if course_is_discontinued(course)}
											<span
												class="badge badge-soft text-xs"
												title={i18next.t('vines:course_discontinued_text', {
													year: course.latest_academic_year,
												})}
											>
												{i18next.t('vines:course_discontinued')}
											</span>
										{/if}
									</div>
								</div>
								{#if imported_course_vine(course)}
									{#if course_has_update(course)}
										<button
											class="btn btn-square btn-warning btn-ghost"
											title={i18next.t('vines:course_update_available')}
											onclick={() => review_course_update(course)}
										>
											<RefreshCw class="size-[1.2em]" />
										</button>
									{:else}
										<button class="btn btn-square btn-success">
											<Check class="size-[1.2em]" />
										</button>
									{/if}
								{:else}
									<button
										class="btn btn-square btn-ghost"
										onclick={async () => await import_course(course)}
										><Import class="size-[1.2em]" /></button
									>
								{/if}
							</li>
						{:else}
							No results
						{/each}
					</ul>
					{#if item_count > 0}
						<p class="text-xs opacity-60">
							{i18next.t('vines:courses_shown', {
								shown: courses_result?.items.length,
								total: item_count,
							})}
						</p>
					{/if}
					{#if page_count > 1}
						<div class="join mb-[5%]">
							<button class="join-item btn" disabled={page == 1} onclick={() => page--}>«</button>
							<button class="join-item btn">{i18next.t('common:page')} {page}</button>
							<button class="join-item btn" disabled={page == page_count} onclick={() => page++}
								>»</button
							>
						</div>
					{/if}
				{:else if courses_result == 'ERROR'}
					{i18next.t('vines:error_course_fetch')}
				{:else}
					<div class="flex flex-col gap-2 my-auto items-center">
						{#if offline()}
							<CloudOff class="size-[5em] stroke-base-content" />
							<span class="text-xl text-base-content"
								>{i18next.t('vines:course_search_offline_title')}</span
							>
						{:else}
							<BookText class="size-[5em] stroke-base-content" />
							<span class="text-xl text-base-content">{i18next.t('common:type_for_results')}</span>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	</div>
</dialog>

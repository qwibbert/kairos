<script lang="ts">
	import i18next from 'i18next';

	import { offline } from '$lib/network.svelte';

	import { type CourseSearchResult, search_courses } from './courses';

	interface Props {
		courses_result: CourseSearchResult | 'ERROR' | undefined;
		loading_results: boolean;
		institution: string | undefined;
		page?: number;
		page_count?: number;
		item_count?: number;
	}

	let {
		courses_result = $bindable(),
		loading_results = $bindable(),
		institution,
		page = $bindable(),
		page_count = $bindable(),
		item_count = $bindable(),
	}: Props = $props();

	let search_string: string = $state('');

	$effect(() => {
		if (institution) {
			run_search();
		}
	});

	async function run_search() {
		// Searching the catalogue needs the backend; the effect re-runs once it is back.
		if (offline()) {
			loading_results = false;
			return;
		}

		loading_results = true;

		courses_result = await search_courses({
			q: search_string,
			institution,
			page,
			per_page: 5,
		}).catch(() => 'ERROR');

		if (courses_result != 'ERROR') {
			page_count = courses_result.totalPages;
			item_count = courses_result.totalItems;
		}

		loading_results = false;
	}
</script>

<input
	type="text"
	id="course-input"
	disabled={!institution || offline()}
	class="input"
	placeholder={i18next.t('vines:search_course')}
	onchange={(e) => {
		search_string = e.currentTarget.value;
		page = 1;
	}}
/>

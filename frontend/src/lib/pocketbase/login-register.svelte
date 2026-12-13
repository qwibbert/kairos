<script lang="ts">
	import i18next from 'i18next';
	import CloudOff from 'lucide-svelte/icons/cloud-off';

	import { network_state, offline } from '$lib/network.svelte';
	import { push_toast } from '$lib/toasts';

	import { login } from './';

	interface Props {
		isOpen: boolean;
		close: () => {};
	}
	const { isOpen, close }: Props = $props();

	let dialog_el: HTMLDialogElement | null = $state(null);

	$effect(() => {
		if (dialog_el && isOpen && !dialog_el.open) {
			dialog_el.showModal();
		} else if (dialog_el && !isOpen && dialog_el.open) {
			dialog_el.requestClose();
		}
	});

	let active_tab: 'LOGIN' | 'REGISTER' = $state('LOGIN');
	let email = $state('');
	let password = $state('');
	let password_confirm = $state('');
	let surname = $state('');
	let name = $state('');
	let invalid_credentials = $state(false);
	let email_in_use = $state(false);
	let other_error = $state(false);

	const password_pattern = '(?=.*\d)(?=.*[a-z])(?=.*[A-Z]).{8,}';

	async function handle_register(email: string, password: string, surname: string, name: string) {
		// Creating an account needs the backend, so do not pretend to try while it is away.
		if (offline()) return;

		const result = await login(email, password, true, { surname, name });

		if (result == 'SERVER_UNREACHABLE') {
			push_toast('error', {
				type: 'headed',
				header: i18next.t('common:err_server_header'),
				text: i18next.t('account:err_unreachable'),
			});
		} else if (result == 'EMAIL_IN_USE') {
			email_in_use = true;
		} else if (result == 'OTHER_ERROR') {
			other_error = true;
			push_toast('error', {
				type: 'headed',
				header: i18next.t('common:err_server_header'),
				text: i18next.t('account:err_failed_create'),
			});
		} else if (result == 'SUCCESS') {
			email_in_use = false;
			other_error = false;
			invalid_credentials = false;
			close();
		}
	}

	async function handle_login(email: string, password: string) {
		if (offline()) return;

		const result = await login(email, password);

		if (result == 'SERVER_UNREACHABLE') {
			push_toast('error', {
				type: 'headed',
				header: i18next.t('account:err_failed_login_header'),
				text: i18next.t('account:err_unreachable'),
			});
		} else if (result == 'INVALID_CREDENTIALS') {
			invalid_credentials = true;
		} else if (result == 'OTHER_ERROR') {
			push_toast('error', {
				type: 'headed',
				header: i18next.t('account:err_failed_login_header'),
				text: i18next.t('common:err_failed'),
			});
		}

		if (result == 'SUCCESS') {
			invalid_credentials = false;
			close();
		}
	}
</script>

<dialog
	bind:this={dialog_el}
	class="modal"
	onclose={(e) => {
		e.preventDefault();
		close();
	}}
>
	<div class="modal-box flex flex-col items-center">
		<form method="dialog">
			<button class="btn btn-sm btn-circle btn-ghost absolute right-2 top-2">✕</button>
		</form>
		<h3 class="text-lg font-bold self-baseline">{i18next.t('account:login_register')}</h3>
		{#if !network_state.online}
			<div class="alert alert-warning mt-3 text-sm">
				<CloudOff class="size-[1.2em]" />
				<span>{i18next.t('account:offline_notice')}</span>
			</div>
		{/if}
		<div class="flex flex-col mt-5 items-center gap-3 w-full">
			<div role="tablist" class="tabs tabs-box">
				<a
					role="tab"
					onclick={() => (active_tab = 'LOGIN')}
					class={['tab', active_tab == 'LOGIN' ? 'tab-active' : '']}>{i18next.t('account:login')}</a
				>
				<a
					role="tab"
					onclick={() => (active_tab = 'REGISTER')}
					class={['tab', active_tab == 'REGISTER' ? 'tab-active' : '']}
					>{i18next.t('account:register')}</a
				>
			</div>
		</div>
		<form
			class="flex flex-col items-center gap-3 w-full mt-5"
			onsubmit={async () =>
				active_tab == 'LOGIN'
					? await handle_login(email, password)
					: await handle_register(email, password, surname, name)}
		>
			{#if active_tab == 'REGISTER'}
				<div class="flex flex-row gap-2">
					<fieldset class="fieldset">
						<legend class="fieldset-legend">{i18next.t('account:surname')}</legend>
						<input
							bind:value={surname}
							type="text"
							class="input"
							placeholder={i18next.t('account:surname_placeholder')}
						/>
					</fieldset>
					<fieldset class="fieldset">
						<legend class="fieldset-legend">{i18next.t('account:name')}</legend>
						<input
							bind:value={name}
							type="text"
							class="input"
							placeholder={i18next.t('account:name_placeholder')}
						/>
					</fieldset>
				</div>
			{/if}
			<fieldset class="fieldset">
				<legend class="fieldset-legend">{i18next.t('account:e_mail')}</legend>
				<input
					bind:value={email}
					type="email"
					class={[
						'input',
						invalid_credentials || email_in_use || other_error
							? 'input-error'
							: active_tab == 'REGISTER'
								? 'validator'
								: '',
					]}
					placeholder={i18next.t('account:e_mail_placeholder')}
				/>
				<div class="validator-hint hidden">{i18next.t('account:e_mail_hint')}</div>
				{#if active_tab == 'REGISTER' && email_in_use}
					<div class="text-error">{i18next.t('account:e_mail_in_use')}</div>
				{/if}
			</fieldset>
			<fieldset class="fieldset">
				<legend class="fieldset-legend">{i18next.t('account:password')}</legend>
				<input
					bind:value={password}
					type="password"
					class={[
						'input',
						invalid_credentials ? 'input-error' : active_tab == 'REGISTER' ? 'validator' : '',
					]}
					title={active_tab == 'REGISTER' ? i18next.t('account:password_hint') : ''}
					placeholder={i18next.t('account:password_placeholder')}
					minlength={active_tab == 'REGISTER' ? 8 : undefined}
				/>
				<p class="validator-hint hidden">i18next.t("account:password_hint")</p>
			</fieldset>
			{#if active_tab == 'REGISTER'}
				<fieldset class="fieldset">
					<legend class="fieldset-legend">{i18next.t('account:password_confirm')}</legend>
					<input
						bind:value={password_confirm}
						type="password"
						required
						pattern={password}
						class={[
							'input',
							invalid_credentials ? 'input-error' : active_tab == 'REGISTER' ? 'validator' : '',
						]}
						placeholder={i18next.t('account:password_confirm_placeholder')}
					/>
					<p class="validator-hint hidden">{i18next.t('account:password_confirm_hint')}</p>
				</fieldset>
				<p>
					{i18next.t('account:privacy_declaration_text')}
					<a href="privacy.pdf" class="link">{i18next.t('account:privacy_declaration_link_text')}</a
					>.
				</p>
			{/if}
			<button
				disabled={!network_state.online ||
					(active_tab == 'LOGIN'
						? email == '' || password == ''
						: email == '' ||
							password == '' ||
							password_confirm == '' ||
							name == '' ||
							surname == '' ||
							password != password_confirm)}
				class="btn mt-5"
				type="submit"
				>{active_tab == 'LOGIN'
					? i18next.t('account:login')
					: i18next.t('account:register')}</button
			>
		</form>
	</div>
</dialog>

<script lang="ts">
	import i18next from "i18next";
	import { SessionStatus, type SessionDocument } from "../../db/sessions/define.svelte";

    const { session }: {session: SessionDocument  | null} = $props();

    async function travel(seconds: number) {
        // Count from the newest revision: the page only refreshes its handle once per tick,
        // so two presses in a row would otherwise both start from the same `time_end`.
        const current = session?.getLatest();

        await current?.incrementalUpdate({
            $set: {
                time_end: current.time_end - (seconds * 1000),
                updated_at: new Date().toISOString().replace('T', ' ')
            }
        })
    }
</script>

{#if session && session.status == SessionStatus.Active}
    <div class="flex flex-row gap-2">
        <button class="btn" onclick={async () => await travel(session.time_target * 0.20)}>{i18next.t("session:advance_20%")}</button>
        <button class="btn" onclick={async () => await travel(session.time_target - 5)}>{i18next.t("session:travel_5_seconds_until_end")}</button>
    </div>
{/if}


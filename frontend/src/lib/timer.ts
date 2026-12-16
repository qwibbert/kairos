import { resume_sessions_sync } from "../db/sessions/client";
import { attribute_elapsed, SessionStatus, type SessionDocument } from "../db/sessions/define.svelte";
import type { AppState } from "./context";
import { Logger } from "./logger";
import { play_timer_finish_sound } from "./sounds";
import { release_wake_lock } from "./wake_lock";

/**
 * How often a running session writes its `time_elapsed`.
 *
 * The countdown counts down from `time_end`, so the document does not have to carry the
 * elapsed time for the display to stay correct. Flushing every 15 s takes about a hundred
 * writes out of a 25 minute session, and a reload loses at most this much of the recorded
 * time — the next tick recomputes it from `time_end` anyway.
 */
const PERSIST_INTERVAL_MS = 15_000;

export async function tick(app_state: AppState): Promise<SessionDocument | null> {
    if (app_state.session) {
        // The page holds the revision it was handed last, and between flushes that is not
        // the newest one: the travel buttons move `time_end` from outside the timer.
        const session = app_state.session.getLatest();
        const now = Date.now();
        const remaining_ms = Math.max(0, (session.time_end ?? 0) - now);
        const remaining_seconds_total = Math.ceil(remaining_ms / 1000);
        const remaining_minutes = Math.floor(remaining_seconds_total / 60);
        const remaining_seconds = remaining_seconds_total % 60;

        const time_elapsed = attribute_elapsed(
            session.time_elapsed as Record<string, number>,
            session.time_target - remaining_seconds_total
        );

        const formatted_seconds = remaining_seconds < 10 ? `0${remaining_seconds}` : remaining_seconds;
        document.title = `${remaining_minutes}:${formatted_seconds} | Kairos`;

        // Check completion
        if (remaining_ms <= 0) {
            return await handle_session_complete(app_state, session, time_elapsed);
        }

        // Nothing to write this second, but the newest revision still goes back to the page
        // so a move made from outside the timer shows up without waiting for the next flush.
        if (now - app_state.last_persist_at < PERSIST_INTERVAL_MS) return session;

        app_state.last_persist_at = now;

        return await session.incrementalUpdate({
            $set: {
                time_elapsed,
                updated_at: new Date().toISOString().replace('T', ' '),
            },
        });
    } else {
        return null;
    }
}

/**
 * Runs a single tick, unless the previous one is still running.
 *
 * `setInterval` does not await its callback, so a tick that takes longer than the
 * interval — a completion, which plays a sound and creates the next session — would
 * overlap with the next firing and complete the same session twice.
 */
export async function tick_guarded(app_state: AppState): Promise<void> {
    if (app_state.is_ticking) return;

    app_state.is_ticking = true;

    const ticked = app_state.session;

    try {
        const updated = await tick(app_state);

        // Pausing or skipping replaces the session while the tick was in flight,
        // in which case the user action wins over this tick's stale result
        if (app_state.session === ticked) app_state.session = updated;
    } catch (err) {
        Logger.error(`Ticking the timer failed: ${err}`);
    } finally {
        app_state.is_ticking = false;
    }
}

async function handle_session_complete(
    app_state: AppState,
    session: SessionDocument,
    time_elapsed: Record<string, number>,
): Promise<SessionDocument | null> {
    if (!app_state.settings?.auto_start) {
        clearInterval(app_state.timer_interval);
        app_state.timer_interval = null;

        await release_wake_lock(app_state);
    }

    document.title = 'Kairos';

    await play_timer_finish_sound();

    await session.incrementalUpdate({
        $set: {
            status: SessionStatus.Ready,
            time_elapsed,
            date_finished: Date.now(),
            updated_at: new Date().toISOString().replace('T', ' '),
        },
    });

    app_state.last_persist_at = Date.now();

    const new_session = await session.next(undefined, app_state.active_vine ?? undefined);

    // The finished session and the one that follows it leave in a single request. With
    // auto_start the next session suspends replication right after this, but a push that
    // has started is not cancelled by it, so a boundary still costs exactly one request.
    await resume_sessions_sync();

    if (app_state.settings?.auto_start) {
        return await new_session?.start() ?? app_state.session;
    } else return new_session;
}
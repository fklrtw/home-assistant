import type {Logger} from 'pino';
import type {ActionTarget, API} from './classes/api.js';

/**
 * Send a voice announcement by invoking the configured Home Assistant `notification_script`.
 *
 * When `notificationScriptEntityId` is `null` or does not start with `'script.'`,
 * voice announcements are disabled and this function returns without calling any service.
 *
 * The target script is invoked with the following service data fields:
 * - `send_push`: always `false`
 * - `send_voice_announcement`: always `true`
 * - `voice_announcement_message`: announcement text
 * - `voice_announcement_target`: optional Home Assistant action target
 *
 * @param api - Connected Home Assistant {@link API} client.
 * @param notificationScriptEntityId - Configured script entity ID (e.g. `'script.notify'`), or `null`.
 * @param message - Announcement text to speak.
 * @param target - Optional Home Assistant target (such as `{entity_id: 'media_player.…'}`).
 * @param logger - Logger instance for debug output when disabled.
 */
export async function sendVoiceAnnouncement(
  api: API,
  notificationScriptEntityId: string | null,
  message: string,
  target: ActionTarget | undefined,
  logger: Logger,
): Promise<void> {
  if (
    typeof notificationScriptEntityId !== 'string' ||
    !notificationScriptEntityId.startsWith('script.') ||
    notificationScriptEntityId.length <= 'script.'.length
  ) {
    logger.debug('Skipping voice announcement because no notification_script is configured.');
    return;
  }

  const scriptServiceName = notificationScriptEntityId.slice('script.'.length);

  await api.callService('script', scriptServiceName, {
    send_push: false,
    send_voice_announcement: true,
    voice_announcement_message: message,
    voice_announcement_target: target,
  });
}

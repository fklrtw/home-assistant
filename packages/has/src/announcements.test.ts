import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import pino from 'pino';
import {sendVoiceAnnouncement} from './announcements.js';
import {API, type ActionTarget} from './classes/api.js';

describe('sendVoiceAnnouncement', () => {
  it('invokes the configured notification script with the expected service parameters', async () => {
    const recordedServiceCalls: Array<{
      domain: string;
      service: string;
      data: object | undefined;
      target: ActionTarget | undefined;
    }> = [];

    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, pino({level: 'silent'}));
    api.callService = async (domain, service, data, target) => {
      recordedServiceCalls.push({domain, service, data, target});
    };

    await sendVoiceAnnouncement(
      api,
      'script.custom_notifier',
      'Bitte lüften.',
      {entity_id: 'media_player.living_room'},
      pino({level: 'silent'}),
    );

    assert.equal(recordedServiceCalls.length, 1);
    assert.deepEqual(recordedServiceCalls[0], {
      domain: 'script',
      service: 'custom_notifier',
      data: {
        send_push: false,
        send_voice_announcement: true,
        voice_announcement_message: 'Bitte lüften.',
        voice_announcement_target: {entity_id: 'media_player.living_room'},
      },
      target: undefined,
    });
  });

  it('skips calling any service when notificationScriptEntityId is null', async () => {
    const recordedServiceCalls: unknown[] = [];
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, pino({level: 'silent'}));
    api.callService = async (...callArguments) => {
      recordedServiceCalls.push(callArguments);
    };

    await sendVoiceAnnouncement(
      api,
      null,
      'Bitte lüften.',
      {entity_id: 'media_player.living_room'},
      pino({level: 'silent'}),
    );

    assert.equal(recordedServiceCalls.length, 0);
  });

  it('respects updated notificationScriptEntityId on subsequent calls', async () => {
    const recordedServiceCalls: Array<{domain: string; service: string}> = [];
    const api = new API('http://localhost:8123', 'test-token', {minimumQueueDelayMs: 0}, pino({level: 'silent'}));
    api.callService = async (domain, service) => {
      recordedServiceCalls.push({domain, service});
    };

    await sendVoiceAnnouncement(api, null, 'First message', undefined, pino({level: 'silent'}));
    assert.equal(recordedServiceCalls.length, 0);

    await sendVoiceAnnouncement(api, 'script.updated_notifier', 'Second message', undefined, pino({level: 'silent'}));
    assert.equal(recordedServiceCalls.length, 1);
    assert.deepEqual(recordedServiceCalls[0], {
      domain: 'script',
      service: 'updated_notifier',
    });
  });
});

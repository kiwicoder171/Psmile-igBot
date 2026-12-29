import {
  createAlertDispatcher,
  type AlertDispatcher,
  type AlertDispatcherDeps,
  type AlertDispatchResult,
  type AlertPayload,
} from '@psmile/core';
import type { PsmileDatabase } from '../db/database.js';
import type { SseHub } from '../sse/hub.js';

export interface AlertService {
  notify(payload: AlertPayload): Promise<AlertDispatchResult>;
}

export class ServerAlertService implements AlertService {
  private readonly dispatcher: AlertDispatcher;

  constructor(
    private readonly db: PsmileDatabase,
    private readonly sseHub?: SseHub,
    dispatcherDeps?: AlertDispatcherDeps,
  ) {
    this.dispatcher = createAlertDispatcher(dispatcherDeps);
  }

  public async notify(payload: AlertPayload): Promise<AlertDispatchResult> {
    this.sseHub?.broadcastAlert(payload);

    try {
      const settings = this.db.getPublicSettings();
      const secrets = this.db.getSecretAlertConfig();

      return await this.dispatcher.dispatch(payload, {
        desktopChimeEnabled:
          settings.osAlertEnabled && settings.audioChimeEnabled,
        discordWebhookUrl: secrets.discordWebhookUrl,
        lineWebhookUrl: secrets.lineWebhookUrl,
        lineChannelToken: secrets.lineChannelToken,
        lineTargetId: secrets.lineTargetId,
      });
    } catch {
      // Never allow alert dispatch errors to crash or stall drop execution
      return {
        chimeOk: false,
        errors: ['Alert dispatch failed unexpectedly'],
      };
    }
  }
}

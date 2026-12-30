import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export interface HostAlertLike {
  id: string;
  kind: 'done' | 'needs_help';
  title: string;
  body: string;
}

const CHANNEL_ID = 'vsc-mobile-alerts';
let channelReady = false;
let nextNotifId = 100;

async function ensureNativeChannel(): Promise<void> {
  if (channelReady || !Capacitor.isNativePlatform()) return;
  try {
    await LocalNotifications.createChannel({
      id: CHANNEL_ID,
      name: 'Alertas del agente',
      description: 'Solo avisa cuando una tarea termina o necesita tu ayuda/aprobación.',
      importance: 4,
      visibility: 1
    });
    channelReady = true;
  } catch {
    // Ignore channel creation failures on older platforms.
  }
}

export async function requestAlertPermissions(): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) {
      const status = await LocalNotifications.checkPermissions();
      if (status.display === 'granted') {
        await ensureNativeChannel();
        return true;
      }
      const requested = await LocalNotifications.requestPermissions();
      if (requested.display === 'granted') {
        await ensureNativeChannel();
        return true;
      }
      return false;
    }
    if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') return true;
      const res = await Notification.requestPermission();
      return res === 'granted';
    }
  } catch {
    return false;
  }
  return false;
}

export async function showLocalAlert(alert: HostAlertLike): Promise<boolean> {
  try {
    if (Capacitor.isNativePlatform()) {
      const status = await LocalNotifications.checkPermissions();
      if (status.display !== 'granted') return false;
      await ensureNativeChannel();
      nextNotifId += 1;
      await LocalNotifications.schedule({
        notifications: [
          {
            id: nextNotifId,
            title: alert.title,
            body: alert.body,
            channelId: CHANNEL_ID,
            extra: { alertId: alert.id, kind: alert.kind }
          }
        ]
      });
      return true;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(alert.title, { body: alert.body, tag: alert.id });
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

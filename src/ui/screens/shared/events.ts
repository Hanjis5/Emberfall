// Client cache of the server's event list. Online builds only: with no cloud service nothing is ever fetched or shown.
import type { CloudService, EventsView } from '../../../services/remote/cloud';
import type { EventInstance, EventType } from '../../../engine/events';

let view: EventsView | null = null;
let offset = 0;                              // server time minus device time at the last fetch

export async function refreshEvents(cloud: CloudService | null | undefined, deviceNow: number): Promise<EventsView | null> {
  if (!cloud?.session) return null;
  try { view = await cloud.events(); offset = view.now - deviceNow; } catch { /* keep the last view */ }
  return view;
}
export const eventsView = (): EventsView | null => view;
export const serverNow = (deviceNow: number): number => deviceNow + offset;
export const clockSkewMs = (): number => offset;
export const activeEvent = (type: EventType, deviceNow: number): EventInstance | null =>
  view?.events.find((e) => e.type === type && e.live && deviceNow + offset >= e.start && deviceNow + offset < e.end) ?? null;
export function resetEvents(): void { view = null; offset = 0; }

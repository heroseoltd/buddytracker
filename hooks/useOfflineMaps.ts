import { useEffect, useSyncExternalStore } from 'react';

import {
  deleteOfflineRegion,
  downloadOfflineRegion,
  getOfflineMapsStatus,
  refreshOfflinePack,
  subscribeOfflineMaps,
  type OfflineMapsStatus,
} from '@/lib/offlineMaps';

export function useOfflineMaps(partyId: string) {
  const status = useSyncExternalStore(
    subscribeOfflineMaps,
    getOfflineMapsStatus,
    getOfflineMapsStatus
  );

  useEffect(() => {
    void refreshOfflinePack(partyId);
  }, [partyId]);

  return {
    status: status as OfflineMapsStatus,
    download: (points: Array<{ lat: number; lng: number }>) =>
      downloadOfflineRegion(partyId, points),
    remove: () => deleteOfflineRegion(partyId),
    refresh: () => refreshOfflinePack(partyId),
  };
}

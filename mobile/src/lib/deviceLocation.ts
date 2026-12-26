import type { GpsFix } from '../types/driver';

/** Give up on a fix after this long so a weak signal never blocks a submission. */
export const LOCATION_TIMEOUT_MS = 8000;

async function readPosition(): Promise<GpsFix | null> {
  // Loaded on demand: a missing native module must only cost us the fix.
  const Location = await import('expo-location');
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return null;

  const { coords } = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    ...(coords.accuracy != null ? { accuracy: coords.accuracy } : {}),
  };
}

/**
 * Best-effort GPS fix for proof-of-delivery evidence. Resolves to null (never
 * rejects) when permission is denied, location is off, or no fix arrives in time.
 */
export async function getGpsFix(): Promise<GpsFix | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LOCATION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([readPosition().catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

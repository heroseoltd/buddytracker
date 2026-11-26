import { Redirect } from 'expo-router';

/** Alerts moved under Profile — keep this route for deep links. */
export default function AlertsRedirect() {
  return <Redirect href="/(tabs)/profile" />;
}

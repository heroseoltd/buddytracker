import { Redirect } from 'expo-router';

/**
 * Entry point. Once auth exists this becomes the branch between "already in a
 * party" and "needs to start or join one"; for now it always opens onboarding.
 */
export default function Index() {
  return <Redirect href="/onboarding" />;
}

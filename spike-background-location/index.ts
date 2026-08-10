import { registerRootComponent } from 'expo';

// MUST be imported before the root component is registered. This is what puts
// TaskManager.defineTask in the global scope of the bundle, so the task exists
// when the OS starts the JS runtime headlessly to deliver a background location.
// Importing it from inside App.tsx would be too late in exactly the scenario the
// spike is built to measure.
import './src/tracking';

import App from './App';

registerRootComponent(App);

import '@fontsource-variable/urbanist';
import '../tokens.css';
import '../styles.css';
import { mount } from 'svelte';
import App from './App.svelte';

async function start() {
  // Dev server only: worst-case data toggle (?data=worst|empty|one|huge). Tree-shaken from the build.
  if (import.meta.env.DEV) {
    const { install, currentMode } = await import('./dev/worst-case.js');
    install(currentMode());
    const { default: DataToggle } = await import('./dev/DataToggle.svelte');
    mount(DataToggle, { target: document.body });
  }
  mount(App, { target: document.body });
}

start();

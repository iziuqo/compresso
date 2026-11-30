/**
 * The framework examples (repository `examples/`) as apps test/examples can
 * build: each one's file, the Vite plugin that compiles it, and the few lines
 * an app needs to mount it. The example file is copied in unchanged, so what
 * is tested is what people copy.
 */

/** `name` → { file in examples/, the copy's name, plugin package and export, mount code }. */
export const APPS = {
  react: {
    example: 'react/App.jsx',
    plugin: ['@vitejs/plugin-react', 'default'],
    main: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
createRoot(document.getElementById('app')).render(createElement(App));`,
  },
  vue: {
    example: 'vue/App.vue',
    plugin: ['@vitejs/plugin-vue', 'default'],
    main: `import { createApp } from 'vue';
import App from './App.vue';
createApp(App).mount('#app');`,
  },
  svelte: {
    example: 'svelte/App.svelte',
    plugin: ['@sveltejs/vite-plugin-svelte', 'svelte'],
    main: `import { mount } from 'svelte';
import App from './App.svelte';
mount(App, { target: document.getElementById('app') });`,
  },
  solid: {
    example: 'solid/App.jsx',
    plugin: ['vite-plugin-solid', 'default'],
    main: `import { render } from 'solid-js/web';
import App from './App.jsx';
render(App, document.getElementById('app'));`,
  },
};
